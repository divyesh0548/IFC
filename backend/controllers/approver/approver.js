const { resetReminderDatetimeForForms } = require('../../utils/controls_reminder');
const { pool } = require('../../utils/db');
const { devLog } = require('../../utils/logger');
const { logAuditEvent } = require('../../utils/auditLog');
const { sendEmail } = require('../../utils/send_email');
const { getCcEmailsForRacm } = require('../../utils/racm_cc_recipients');
const {
  attachControlFormDocuments,
} = require('../../utils/racm_documents');
const { getDeficiencyResponseByFormId } = require('../../utils/deficiency_response');
const {
  getCoordinatorEmailForUnit,
  notifyDeficiencyResponseReviewed,
} = require('../../utils/deficiency_response_notifications');
const { getProcessOwnerDeclarationByFormId } = require('../../utils/process_owner_declaration');
const {
  seedIneffectiveReminderDatetime,
  isNotEffectiveConclusion,
  resetIneffectiveReminderDatetime,
  resetDeficiencyReviewReminderDatetime,
} = require('../../utils/controls_reminder');
const { buildRacmDetailsSection } = require('../../utils/racm_email_details');
const { buildScopedApproverJoinSql } = require('../../utils/approver_assignment_resolver');
const { getRacmExportData } = require('../../utils/racm_export');
const { getInactiveRacmApproverAccessError } = require('../../utils/racm_delete');
const { isCoordinatorAssignedRacm, buildCoordinatorFormDetailUrl } = require('../../utils/racm_coordinator_assignment');
const { buildUserFormDetailUrl } = require('../../utils/racm_status_user_email');
const {
  getTemplateWithFieldsById,
  loadDynamicFieldValuesForForm,
  applyApprovedDynamicFieldChanges,
  isRacmTemplateSchemaReady,
  RACM_TEMPLATE_SECTIONS,
} = require('../../utils/racm_templates');
const {
  controlFormsUtcOverridesSql,
  controlFormsUtcReturningOverridesSql,
  timestampUtcSql,
  rejectionTimestampUtcSql,
} = require('../../utils/sqlUtcTimestamps');

/** Stored in audit_logs_racm.ref_data when approver flips Approved/Rejected within the allowed window. */
const DECISION_CHANGE_AUDIT_REF = 'Change of decision by approver';

const APPROVAL_DECISION_CHANGE_WINDOW_MS = 15 * 24 * 60 * 60 * 1000;

function denyApproverIfRacmInactive(res, active) {
  const message = getInactiveRacmApproverAccessError(active);
  if (!message) {
    return false;
  }
  res.status(403).json({
    success: false,
    message,
  });
  return true;
}

async function getApproverMappedUnits(approverEmail) {
  const result = await pool.query(
    `
      SELECT
        cum.company_identifier,
        c.company_name,
        c.registered_email,
        c.registered_address,
        c.unique_identification_number,
        c.gst,
        c.pan,
        c.number_of_corporate_offices,
        c.number_of_factory_units,
        cum.unit_id,
        cum.unit_name,
        cum.unit_address
      FROM control_forms cf
      ${buildScopedApproverJoinSql('cf', '$1', 'resolved_approver')}
      INNER JOIN company_unit_master cum
        ON cum.company_identifier = cf.company_identifier
       AND cum.unit_id = cf.unit_id
      LEFT JOIN companies c
        ON c.company_identifier = cum.company_identifier
      GROUP BY
        cum.company_identifier,
        c.company_name,
        c.registered_email,
        c.registered_address,
        c.unique_identification_number,
        c.gst,
        c.pan,
        c.number_of_corporate_offices,
        c.number_of_factory_units,
        cum.unit_id,
        cum.unit_name,
        cum.unit_address
      ORDER BY c.company_name NULLS LAST, cum.unit_name NULLS LAST, cum.unit_id
    `,
    [approverEmail]
  );

  return result.rows;
}

function normalizeConclusion(conclusion) {
  return String(conclusion || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

function buildRacmApprovedAuditAction(designConclusion) {
  const normalized = normalizeConclusion(designConclusion);
  if (normalized === 'effective') {
    return 'RACM Approved - Effective';
  }
  if (normalized === 'not effective') {
    return 'RACM Approved - Not Effective';
  }
  if (normalized === 'accepted under deviation') {
    return 'RACM Approved - Accepted Under Deviation';
  }
  if (normalized === 'not applicable') {
    return 'RACM Approved - Not Applicable';
  }
  const label = String(designConclusion || '').trim();
  return label ? `RACM Approved - ${label}` : 'RACM Approved';
}

function scopedApproverRacmJoin(alias = 'cf', emailParam = '$1') {
  return buildScopedApproverJoinSql(alias, emailParam, 'resolved_approver');
}

/**
 * Notify process owner of RACM Approved/Rejected (same content as initial approve/reject flow).
 */
function resolveRacmDecisionRecipientEmail(processOwnerEmail, updatedForm) {
  const ownerEmail = String(processOwnerEmail ?? updatedForm?.control_owner ?? '').trim();
  if (isCoordinatorAssignedRacm(updatedForm)) {
    const coordinatorEmail = String(
    updatedForm?.coordinator_assigned_by ?? updatedForm?.coordinatorAssignedBy ?? ''
    ).trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(coordinatorEmail)) return coordinatorEmail;
  }

  return ownerEmail;
}

async function notifyProcessOwnerRacmDecision(processOwnerEmail, form_id, status, reason_by_approver, updatedForm, declarationClosesCycle = false) {
  const ownerTrim = resolveRacmDecisionRecipientEmail(processOwnerEmail, updatedForm);
  if (!ownerTrim) {
    console.warn(`⚠️  No process owner or coordinator recipient found for form ${form_id}, email not sent`);
    return;
  }

  const statusText = status === 'Approved' ? 'approved' : 'rejected';
  const controlNumberText = String(updatedForm?.control_number || '').trim() || String(form_id || '').trim() || 'N/A';
  const businessProcessText = String(updatedForm?.business_process || '').trim() || 'Business Process';
  const emailSubject = `Control ${controlNumberText} - ${businessProcessText} is ${status}`;
  const racmUrl = isCoordinatorAssignedRacm(updatedForm)
    ? buildCoordinatorFormDetailUrl(form_id)
    : buildUserFormDetailUrl(form_id);

  let processOwnerName = 'Process Owner';
  try {
    const ownerQuery = `
      SELECT emp_name
      FROM ifc_users
      WHERE LOWER(TRIM(email_id)) = LOWER(TRIM($1))
      LIMIT 1
    `;
    const ownerResult = await pool.query(ownerQuery, [ownerTrim]);
    const rawName = ownerResult.rows[0]?.emp_name;
    if (rawName && String(rawName).trim() !== '') {
      processOwnerName = String(rawName).trim();
    }
  } catch (nameError) {
    console.error('Error fetching control owner name for email notification:', nameError);
  }

  let companyName = '';
  try {
    const companyQuery = `
      SELECT c.company_name
      FROM ifc_users u
      INNER JOIN companies c ON u.company_identifier = c.company_identifier
      WHERE LOWER(TRIM(u.email_id)) = LOWER(TRIM($1))
      LIMIT 1
    `;
    const companyResult = await pool.query(companyQuery, [ownerTrim]);
    const rawCompanyName = companyResult.rows[0]?.company_name;
    if (rawCompanyName && String(rawCompanyName).trim() !== '') {
      companyName = String(rawCompanyName).trim();
    }
  } catch (companyError) {
    console.error('Error fetching company name for email notification:', companyError);
  }

  let emailBody = `Dear ${processOwnerName},\n\n`;
  emailBody += `Your RACM has been ${statusText}.\n\n`;

  const normalizedConclusion = normalizeConclusion(updatedForm.control_design_conclusion);

  emailBody += buildRacmDetailsSection(updatedForm, [], 'RACM Details:');
  emailBody += '\n\n';

  if (status === 'Rejected') {
    if (reason_by_approver) {
      emailBody += `Reason: ${reason_by_approver}\n\n`;
    }
    emailBody += 'You can review the feedback above, upload the necessary documents for it, and resubmit the RACM for approval.\n\n';
  } else if (status === 'Approved') {
    if (normalizedConclusion === 'effective') {
      emailBody += 'Your RACM has been deemed Effective by the approver.\n\n';
      emailBody += 'No further action is required for this RACM.\n\n';
    } else if (normalizedConclusion === 'accepted under deviation') {
      emailBody += 'Your RACM has been Accepted Under Deviation by the approver.\n\n';
      emailBody += 'No further action is required for this RACM.\n\n';
    } else if (normalizedConclusion === 'not effective') {
      emailBody += 'Your RACM has been deemed ineffective by the approver.\n\n';
      emailBody += declarationClosesCycle
        ? 'No further action is required for this RACM. The control cycle is closed.\n\n'
        : 'Action required: Process Owner or Company Coordinator must submit a Mitigation Plan or Compensatory RACM.\n\n';
    } else if (normalizedConclusion === 'not applicable') {
      emailBody += 'Your RACM has been marked Not Applicable by the approver.\n\n';
      emailBody += 'No further action is required for this RACM. The control cycle is closed.\n\n';
    }
  }

  if (racmUrl) {
    emailBody += `RACM Link: ${racmUrl}\n\n`;
  }
  emailBody += 'Thank you for using Strata.\n\n';
  emailBody += `Best regards,\n${companyName}`;

  try {
    const [ccEmails, coordinatorEmail] = await Promise.all([
      getCcEmailsForRacm({
        companyIdentifier: updatedForm.company_identifier,
        businessProcess: updatedForm.business_process,
        unitId: updatedForm.unit_id,
        formId: updatedForm.form_id,
        excludeEmail: ownerTrim,
      }),
      getCoordinatorEmailForUnit(updatedForm.company_identifier, updatedForm.unit_id),
    ]);

    const mergedCcEmails = Array.from(
      new Set([
        ...ccEmails,
        coordinatorEmail,
      ].map((email) => String(email || '').trim().toLowerCase()).filter((email) => email && email !== ownerTrim.toLowerCase()))
    );
    const emailSent = await sendEmail(ownerTrim, emailSubject, emailBody, {
      cc: mergedCcEmails,
      idempotencyKey: [
        'racm-decision',
        form_id,
        status,
        updatedForm?.approval_status_change_timestamp || '',
      ].join(':'),
    });
    if (emailSent) {
      devLog(`Email sent successfully to ${ownerTrim} for form ${form_id}`);
    } else {
      console.error('RACM decision email failed');
      devLog(`Failed to send email to ${ownerTrim} for form ${form_id}`);
    }
  } catch (emailError) {
    console.error('RACM decision email error');
    devLog(`Error sending email to ${ownerTrim}:`, emailError);
  }
}

async function getHomeStats(req, res) {
  try {
    const approverEmail = req.user.email_id;
    const requestedUnitId = req.query.unit_id ? String(req.query.unit_id).trim() : '';
    const unitFilterSql = requestedUnitId ? ' AND cf.unit_id = $2' : '';
    const racmUnitFilterSql = requestedUnitId ? ' AND cf.unit_id = $2' : '';
    const scopedParams = requestedUnitId ? [approverEmail, requestedUnitId] : [approverEmail];

    const [
      approverResult,
      companyResult,
      mappedUnits,
      usersResult,
      racmStatsResult,
    ] = await Promise.all([
      pool.query(
        `
          SELECT NULLIF(TRIM(emp_name), '') AS emp_name
          FROM ifc_users
          WHERE email_id = $1
          LIMIT 1
        `,
        [approverEmail]
      ),
      pool.query(
        `
          SELECT
            c.company_identifier,
            c.company_name,
            c.registered_email,
            c.registered_address,
            c.unique_identification_number,
            c.gst,
            c.pan,
            c.number_of_corporate_offices,
            c.number_of_factory_units
          FROM ifc_users u
          LEFT JOIN companies c ON c.company_identifier = u.company_identifier
          WHERE u.email_id = $1
          LIMIT 1
        `,
        [approverEmail]
      ),
      getApproverMappedUnits(approverEmail),
      pool.query(
        `
          SELECT COUNT(DISTINCT u.id)::int AS count
          FROM control_forms cf
          ${scopedApproverRacmJoin('cf')}
          INNER JOIN ifc_users u
            ON u.company_identifier = cf.company_identifier
           AND LOWER(TRIM(u.email_id)) = LOWER(TRIM(cf.control_owner))
           AND u.role = 'user'
          WHERE 1=1
          ${unitFilterSql}
        `,
        scopedParams
      ),
      pool.query(
        `
        SELECT
          COUNT(DISTINCT cf.id) FILTER (
            WHERE cf.active = TRUE
          )::int AS active_racms,
          COUNT(DISTINCT cf.id) FILTER (
            WHERE cf.active = TRUE
              AND cf.status = 'Approved'
          )::int AS approved_racms,
          COUNT(DISTINCT cf.id) FILTER (
            WHERE cf.active = TRUE
              AND cf.status = 'Rejected'
          )::int AS rejected_racms,
          COUNT(DISTINCT cf.id) FILTER (
            WHERE cf.active = TRUE
              AND cf.status = 'sent for approval'
          )::int AS pending_racms,
          COUNT(DISTINCT cf.id) FILTER (
            WHERE cf.active = TRUE
              AND cf.status IN ('Approved', 'Rejected', 'sent for approval')
          )::int AS total_racms
        FROM control_forms cf
        ${scopedApproverRacmJoin('cf')}
        WHERE 1=1
        ${racmUnitFilterSql}
      `,
        scopedParams
      ),
    ]);

    const companyRow = companyResult.rows[0] || {};
    const firstMappedUnit = mappedUnits[0] || {};
    const companyDetails = {
      company_name: companyRow.company_name || firstMappedUnit.company_name || null,
      registered_email: companyRow.registered_email || firstMappedUnit.registered_email || null,
      registered_address: companyRow.registered_address || firstMappedUnit.registered_address || null,
      unique_identification_number:
        companyRow.unique_identification_number || firstMappedUnit.unique_identification_number || null,
      gst: companyRow.gst || firstMappedUnit.gst || null,
      pan: companyRow.pan || firstMappedUnit.pan || null,
      number_of_corporate_offices:
        companyRow.number_of_corporate_offices || firstMappedUnit.number_of_corporate_offices || null,
      number_of_factory_units:
        companyRow.number_of_factory_units || firstMappedUnit.number_of_factory_units || null,
    };

    res.status(200).json({
      success: true,
      data: {
        approver_name: approverResult.rows[0]?.emp_name || approverEmail || '',
        company_name: companyDetails.company_name || '',
        company_identifier: companyRow.company_identifier || firstMappedUnit.company_identifier || '',
        company_details: companyDetails,
        mapped_units: mappedUnits,
        total_units: mappedUnits.length,
        total_users: usersResult.rows[0]?.count || 0,
        total_active_racms: racmStatsResult.rows[0]?.active_racms || 0,
        total_approved_racms: racmStatsResult.rows[0]?.approved_racms || 0,
        total_rejected_racms: racmStatsResult.rows[0]?.rejected_racms || 0,
        total_pending_racms: racmStatsResult.rows[0]?.pending_racms || 0,
        total_racms: racmStatsResult.rows[0]?.total_racms || 0,
      },
    });
  } catch (error) {
    console.error('Approver home stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch approver home stats',
    });
  }
}

async function getDashboard(req, res) {
  try {
    const approver = req.approver;

    res.status(200).json({
      success: true,
      message: 'Dashboard data retrieved successfully',
      approver: {
        id: approver.id,
        email_id: approver.email_id,
      },
      data: {},
    });
  } catch (error) {
    console.error('Dashboard error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function getPendingApprovals(req, res) {
  try {
    const approverEmail = req.approver.email_id;
    const requestedUnitId = req.query.unit_id ? String(req.query.unit_id).trim() : '';
    const query = `
      SELECT cf.*,
        ${controlFormsUtcOverridesSql('cf')}
      FROM control_forms cf
      ${scopedApproverRacmJoin('cf')}
      WHERE cf.status = 'sent for approval'
      ${requestedUnitId ? 'AND cf.unit_id = $2' : ''}
      ORDER BY cf.created_at DESC
    `;

    const result = await pool.query(query, requestedUnitId ? [approverEmail, requestedUnitId] : [approverEmail]);
    await attachControlFormDocuments(pool, result.rows);

    res.status(200).json({
      success: true,
      message: 'Pending approvals retrieved successfully',
      data: result.rows,
    });
  } catch (error) {
    console.error('Pending approvals error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function approveForm(req, res) {
  try {
    const { form_id } = req.params;
    const {
      status,
      reason_by_approver,
      control_design_procs,
      control_design_conclusion,
      design_deficiency_desc,
      dynamic_values,
    } = req.body;
    const approver = req.approver;

    if (!status || !['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'status must be either "Approved" or "Rejected"',
      });
    }

    const approverReason = reason_by_approver != null ? String(reason_by_approver).trim() : '';
    const designProcedures = control_design_procs != null ? String(control_design_procs).trim() : '';
    const designConclusion = control_design_conclusion != null ? String(control_design_conclusion).trim() : '';
    const deficiencyDescription = design_deficiency_desc != null ? String(design_deficiency_desc).trim() : '';
    if (status === 'Rejected' && !approverReason) {
      return res.status(400).json({
        success: false,
        message: 'Reason is required when rejecting.',
      });
    }

    const declaration = await getProcessOwnerDeclarationByFormId(pool, form_id);
    const isDeclarationReview = Boolean(declaration?.no_furthure_submission);
    const declarationConclusion = {
      effective: 'Effective',
      'not effective': 'Not Effective',
      'accepted under deviation': 'Accepted under deviation',
      'not applicable': 'Not Applicable',
    }[normalizeConclusion(designConclusion)] || '';

    if (isDeclarationReview && status === 'Rejected') {
      return res.status(400).json({
        success: false,
        message: 'A no-submission declaration is closed by a conclusion. Reject is not available.',
      });
    }

    if (isDeclarationReview && status === 'Approved' && !declarationConclusion) {
      return res.status(400).json({
        success: false,
        message: 'Conclusion must be Effective, Not Effective, Accepted under deviation, or Not Applicable.',
      });
    }

    if (!isDeclarationReview && normalizeConclusion(designConclusion) === 'not applicable') {
      return res.status(400).json({
        success: false,
        message: 'Not Applicable can only be recorded for a no-submission declaration.',
      });
    }

    const storedConclusion = isDeclarationReview && status === 'Approved'
      ? declarationConclusion
      : designConclusion;

    if (status === 'Approved' && !isDeclarationReview && !designProcedures) {
      return res.status(400).json({
        success: false,
        message: 'Procedures to Evaluate Design and Implementation is required for approval.',
      });
    }

    if (status === 'Approved' && !storedConclusion) {
      return res.status(400).json({
        success: false,
        message: 'Conclusion on Design of Control is required for approval.',
      });
    }

    if (status === 'Approved' && isNotEffectiveConclusion(storedConclusion) && !isDeclarationReview && !deficiencyDescription) {
      return res.status(400).json({
        success: false,
        message: 'Description of Deficiency in Control Design is required when conclusion is Not Effective.',
      });
    }

    const client = await pool.connect();
    let updatedForm;
    try {
      await client.query('BEGIN');

      if (status === 'Rejected') {
        await resetReminderDatetimeForForms([form_id], client);
        await client.query(
          `
            INSERT INTO control_form_history (form_id, reason_by_approver, rejection_timestamp)
            VALUES ($1, $2, CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
          `,
          [form_id, approverReason || null]
        );
      }

      const updateFields = ['status = $1', 'reason_by_approver = $2'];
      const updateValues = [status, approverReason || null];
      let paramIndex = 3;

      updateFields.push(`control_design_procs = $${paramIndex}`);
      updateValues.push(control_design_procs !== undefined ? designProcedures || null : null);
      paramIndex++;

      updateFields.push(`control_design_conclusion = $${paramIndex}`);
      updateValues.push(control_design_conclusion !== undefined ? storedConclusion || null : null);
      paramIndex++;

      updateFields.push(`design_deficiency_desc = $${paramIndex}`);
      updateValues.push(design_deficiency_desc !== undefined ? deficiencyDescription || null : null);
      paramIndex++;

      if (status === 'Approved' && isNotEffectiveConclusion(storedConclusion) && !isDeclarationReview) {
        updateFields.push(`deficiency_action_status = $${paramIndex}`);
        updateValues.push(true);
        paramIndex++;
        updateFields.push(`deficiency_response_status = $${paramIndex}`);
        updateValues.push('awaiting_owner_action');
        paramIndex++;
      } else {
        updateFields.push(`deficiency_action_status = $${paramIndex}`);
        updateValues.push(false);
        paramIndex++;
        updateFields.push(`deficiency_response_status = $${paramIndex}`);
        updateValues.push(null);
        paramIndex++;
      }

      updateFields.push(
        'approval_status_change_timestamp = (CURRENT_TIMESTAMP AT TIME ZONE \'UTC\')',
        "updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'"
      );

      if (status === 'Rejected') {
        updateFields.push('last_rejected_at = (CURRENT_TIMESTAMP AT TIME ZONE \'UTC\')');
      }

      if (status === 'Approved' && isNotEffectiveConclusion(storedConclusion) && !isDeclarationReview) {
        await seedIneffectiveReminderDatetime(client, form_id);
      } else {
        await resetIneffectiveReminderDatetime(client, form_id);
      }

      updateValues.push(form_id);

      const lockedFormResult = await client.query(
        `
          SELECT cf.form_id, cf.active, cf.template_id
          FROM control_forms cf
          ${scopedApproverRacmJoin('cf')}
          WHERE cf.form_id = $2
          LIMIT 1
          FOR UPDATE
        `,
        [approver.email_id, form_id]
      );

      if (lockedFormResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({
          success: false,
          message: 'RACM not found or not assigned to this approver',
        });
      }

      if (denyApproverIfRacmInactive(res, lockedFormResult.rows[0].active)) {
        await client.query('ROLLBACK');
        return;
      }

      const updateQuery = `
        UPDATE control_forms
        SET ${updateFields.join(', ')}
        WHERE form_id = $${paramIndex}
        RETURNING *, ${controlFormsUtcReturningOverridesSql()}
      `;

      const result = await client.query(updateQuery, updateValues);

      if (result.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({
          success: false,
          message: 'RACM not found or not assigned to this approver',
        });
      }

      const templateId = lockedFormResult.rows[0]?.template_id;
      if (
        dynamic_values !== undefined
        && templateId
        && await isRacmTemplateSchemaReady(client)
      ) {
        const templatePayload = await getTemplateWithFieldsById(client, templateId);
        if (!templatePayload.ok) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            message: templatePayload.message || 'Template not found for this RACM',
          });
        }

        const designExtraKeys = new Set(
          (templatePayload.extra_fields || [])
            .filter((field) => String(field.section_key || '').trim() === RACM_TEMPLATE_SECTIONS.DESIGN_IMPLEMENTATION)
            .map((field) => field.field_key)
        );
        const fieldChanges = {};
        for (const fieldKey of designExtraKeys) {
          fieldChanges[fieldKey] = dynamic_values?.[fieldKey] ?? '';
        }

        if (Object.keys(fieldChanges).length > 0) {
          const saveResult = await applyApprovedDynamicFieldChanges(
            client,
            form_id,
            templateId,
            fieldChanges
          );
          if (!saveResult.ok) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              success: false,
              message: saveResult.message || 'Failed to save custom Design and Implementation fields',
            });
          }
        }
      }

      await client.query('COMMIT');
      updatedForm = result.rows[0];
    } catch (dbErr) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Approve form rollback error:', rollbackErr);
      }
      console.error('Approve form DB error:', dbErr);
      return res.status(500).json({
        success: false,
        message: 'Internal server error',
      });
    } finally {
      client.release();
    }

    await attachControlFormDocuments(pool, [updatedForm]);
    if (updatedForm?.template_id && await isRacmTemplateSchemaReady(pool)) {
      const templatePayload = await getTemplateWithFieldsById(pool, updatedForm.template_id);
      if (templatePayload.ok) {
        updatedForm.field_definitions = templatePayload.field_definitions || [];
        updatedForm.extra_fields = templatePayload.extra_fields || [];
      }
      const dynamicPayload = await loadDynamicFieldValuesForForm(pool, form_id);
      updatedForm.dynamic_values = dynamicPayload.dynamic_values || {};
    }
    const processOwnerEmail = updatedForm.control_owner;

    await notifyProcessOwnerRacmDecision(
      processOwnerEmail,
      form_id,
      status,
      approverReason,
      updatedForm,
      isDeclarationReview
    );

    const action = status === 'Approved'
      ? buildRacmApprovedAuditAction(designConclusion)
      : 'RACM Rejected';
    await logAuditEvent(action, approver.email_id, form_id);

    res.status(200).json({
      success: true,
      message: `RACM ${status.toLowerCase()} successfully`,
      data: updatedForm,
    });
  } catch (error) {
    console.error('Approve form error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function changeApprovalDecision(req, res) {
  try {
    const { form_id } = req.params;
    const { status, reason_by_approver } = req.body;
    const approver = req.approver;

    if (!status || !['Approved', 'Rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'status must be either "Approved" or "Rejected"',
      });
    }

    const currentResult = await pool.query(
      `
        SELECT cf.*,
          ${controlFormsUtcOverridesSql('cf')}
        FROM control_forms cf
        ${scopedApproverRacmJoin('cf')}
        WHERE cf.form_id = $2
      `,
      [approver.email_id, form_id]
    );
    if (currentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'RACM not found or not assigned to this approver' });
    }

    const row = currentResult.rows[0];
    if (denyApproverIfRacmInactive(res, row.active)) {
      return;
    }

    const existingDeclaration = await getProcessOwnerDeclarationByFormId(pool, form_id);
    if (existingDeclaration?.no_furthure_submission) {
      return res.status(400).json({
        success: false,
        message: 'This control cycle is closed by a no-submission declaration and the decision cannot be changed.',
      });
    }

    const curStatus = row.status;

    if (curStatus !== 'Approved' && curStatus !== 'Rejected') {
      return res.status(400).json({
        success: false,
        message: 'Decision can only be changed for forms that are already approved or rejected.',
      });
    }

    if (curStatus === status) {
      return res.status(400).json({
        success: false,
        message: 'The new status must differ from the current status.',
      });
    }

    const tsRaw = row.approval_status_change_timestamp;
    if (!tsRaw) {
      return res.status(400).json({
        success: false,
        message: 'Cannot change decision: approval timestamp is missing.',
      });
    }

    const changedAt = tsRaw instanceof Date ? tsRaw.getTime() : new Date(tsRaw).getTime();
    if (Number.isNaN(changedAt)) {
      return res.status(400).json({
        success: false,
        message: 'Cannot change decision: invalid approval timestamp.',
      });
    }

    if (Date.now() - changedAt > APPROVAL_DECISION_CHANGE_WINDOW_MS) {
      return res.status(403).json({
        success: false,
        message: 'Decision can only be changed within 15 days of the last approval action.',
      });
    }

    if (status === 'Rejected') {
      const r = reason_by_approver != null ? String(reason_by_approver).trim() : '';
      if (!r) {
        return res.status(400).json({
          success: false,
          message: 'Reason is required when rejecting.',
        });
      }
    }

    const reasonFinal =
      status === 'Rejected'
        ? String(reason_by_approver).trim()
        : reason_by_approver != null && String(reason_by_approver).trim() !== ''
          ? String(reason_by_approver).trim()
          : null;

    const client = await pool.connect();
    let updatedForm;
    try {
      await client.query('BEGIN');

      if (status === 'Rejected') {
        await resetReminderDatetimeForForms([form_id], client);
        await client.query(
          `
            INSERT INTO control_form_history (form_id, reason_by_approver, rejection_timestamp)
            VALUES ($1, $2, CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
          `,
          [form_id, reasonFinal || null]
        );
      }

      const updateResult = await client.query(
        `
          SELECT cf.form_id, cf.active
          FROM control_forms cf
          ${scopedApproverRacmJoin('cf')}
          WHERE cf.form_id = $2
          LIMIT 1
          FOR UPDATE
        `,
        [approver.email_id, form_id]
      );

      if (updateResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'RACM not found or not assigned to this approver' });
      }

      if (denyApproverIfRacmInactive(res, updateResult.rows[0].active)) {
        await client.query('ROLLBACK');
        return;
      }

      const updatedResult = await client.query(
        `UPDATE control_forms
         SET status = $1,
             reason_by_approver = $2,
             approval_status_change_timestamp = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
             last_rejected_at = CASE
               WHEN $1 = 'Rejected' THEN (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
               ELSE last_rejected_at
             END,
             updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
         WHERE form_id = $3
         RETURNING *, ${controlFormsUtcReturningOverridesSql()}`,
        [status, reasonFinal, form_id]
      );

      if (updatedResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({ success: false, message: 'RACM not found or not assigned to this approver' });
      }

      await client.query('COMMIT');
      updatedForm = updatedResult.rows[0];
      await attachControlFormDocuments(client, [updatedForm]);
    } catch (dbErr) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackErr) {
        console.error('Change approval decision rollback error:', rollbackErr);
      }
      console.error('Change approval decision DB error:', dbErr);
      return res.status(500).json({ success: false, message: 'Internal server error' });
    } finally {
      client.release();
    }

    await notifyProcessOwnerRacmDecision(
      updatedForm.control_owner,
      form_id,
      status,
      reasonFinal || '',
      updatedForm
    );

    const action = status === 'Approved'
      ? buildRacmApprovedAuditAction(updatedForm.control_design_conclusion)
      : 'RACM Rejected';
    await logAuditEvent(action, approver.email_id, form_id, DECISION_CHANGE_AUDIT_REF);

    res.status(200).json({
      success: true,
      message: `RACM ${status.toLowerCase()} successfully`,
      data: updatedForm,
    });
  } catch (error) {
    console.error('Change approval decision error:', error);
    res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

async function getControlForms(req, res) {
  try {
    const { status, active } = req.query;
    const requestedUnitId = req.query.unit_id ? String(req.query.unit_id).trim() : '';
    const approverEmail = req.approver.email_id;

    let query = `
      SELECT 
        cf.*,
        ${controlFormsUtcOverridesSql('cf')},
        c.company_name,
        CASE
          WHEN COALESCE(cf.assigned_to_coordinator, FALSE) = TRUE THEN
            COALESCE(NULLIF(TRIM(coord_u.emp_name), ''), NULLIF(TRIM(cf.coordinator_assigned_by), ''))
          ELSE
            COALESCE(NULLIF(TRIM(u.emp_name), ''), NULLIF(TRIM(cf.control_owner), ''))
        END AS control_owner_name,
        NULLIF(TRIM(cum.unit_name), '') AS unit_name
      FROM control_forms cf
      ${scopedApproverRacmJoin('cf')}
      LEFT JOIN companies c ON cf.company_identifier = c.company_identifier
      LEFT JOIN company_unit_master cum
        ON cum.company_identifier = cf.company_identifier
       AND cum.unit_id = cf.unit_id
      LEFT JOIN ifc_users u ON LOWER(TRIM(u.email_id)) = LOWER(TRIM(cf.control_owner))
      LEFT JOIN ifc_users coord_u
        ON coord_u.company_identifier = cf.company_identifier
       AND LOWER(TRIM(coord_u.email_id)) = LOWER(TRIM(COALESCE(cf.coordinator_assigned_by, '')))
      WHERE 1=1
    `;
    const queryParams = [approverEmail];
    let paramIndex = 2;

    const allowedStatuses = ['sent for approval', 'Approved', 'Rejected'];

    if (status) {
      if (allowedStatuses.includes(status)) {
        query += ` AND cf.status = $${paramIndex}`;
        queryParams.push(status);
        paramIndex++;
      } else {
        query += ' AND 1=0';
      }
    } else {
      query += ` AND cf.status IN ('sent for approval', 'Approved', 'Rejected')`;
    }

    if (active !== undefined) {
      if (active === 'true' || active === '1') {
        query += ` AND cf.active = TRUE`;
      } else if (active === 'false' || active === '0') {
        query += ` AND COALESCE(cf.active, FALSE) = FALSE`;
      }
    }

    if (requestedUnitId) {
      query += ` AND cf.unit_id = $${paramIndex}`;
      queryParams.push(requestedUnitId);
      paramIndex++;
    }

    query += ' ORDER BY cf.created_at DESC';

    const result = await pool.query(query, queryParams);
    await attachControlFormDocuments(pool, result.rows);

    res.status(200).json({
      success: true,
      message: 'RACMs retrieved successfully',
      data: result.rows,
    });
  } catch (error) {
    console.error('Get RACMs error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function getControlFormById(req, res) {
  try {
    const { form_id } = req.params;
    const approverEmail = req.approver.email_id;

    const query = `
      SELECT
        cf.*,
        ${controlFormsUtcOverridesSql('cf')},
        c.company_name,
        NULLIF(TRIM(u.emp_name), '') AS control_owner_name,
        NULLIF(TRIM(cum.unit_name), '') AS unit_name
      FROM control_forms cf
      ${scopedApproverRacmJoin('cf')}
      LEFT JOIN companies c ON cf.company_identifier = c.company_identifier
      LEFT JOIN company_unit_master cum
        ON cum.company_identifier = cf.company_identifier
       AND cum.unit_id = cf.unit_id
      LEFT JOIN ifc_users u
        ON LOWER(TRIM(u.email_id)) = LOWER(TRIM(cf.control_owner))
      WHERE cf.form_id = $2
    `;
    const result = await pool.query(query, [approverEmail, form_id]);

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'RACM not found or not assigned to this approver',
      });
    }

    if (denyApproverIfRacmInactive(res, result.rows[0].active)) {
      return;
    }

    await attachControlFormDocuments(pool, [result.rows[0]]);
    const dataForClient = result.rows[0];
    dataForClient.deficiency_response = await getDeficiencyResponseByFormId(pool, form_id);
    dataForClient.process_owner_declaration = await getProcessOwnerDeclarationByFormId(pool, form_id);
    if (dataForClient.process_owner_declaration?.no_furthure_submission) {
      dataForClient.deficiency_action_status = false;
    }

    if (await isRacmTemplateSchemaReady(pool)) {
      const templateId = dataForClient.template_id;
      if (templateId) {
        const templatePayload = await getTemplateWithFieldsById(pool, templateId);
        if (templatePayload.ok) {
          dataForClient.template = templatePayload.template;
          dataForClient.field_definitions = templatePayload.fields;
        }
      }
      const dynamicPayload = await loadDynamicFieldValuesForForm(pool, form_id);
      dataForClient.dynamic_values = dynamicPayload.dynamic_values;
      dataForClient.dynamic_value_rows = dynamicPayload.dynamic_value_rows;
    }

    res.status(200).json({
      success: true,
      message: 'RACM retrieved successfully',
      data: dataForClient,
    });
  } catch (error) {
    console.error('Get RACM error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function checkControlFormAccess(req, res) {
  try {
    const { form_id } = req.params;
    const approverEmail = req.approver.email_id;

    const existsResult = await pool.query(
      `
        SELECT 1
        FROM control_forms
        WHERE form_id = $1
        LIMIT 1
      `,
      [form_id]
    );

    if (existsResult.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'RACM doesn\'t exist',
        data: {
          allowed: false,
        },
      });
    }

    const result = await pool.query(
      `
        SELECT
          cf.form_id,
          cf.active,
          cf.unit_id AS racm_unit_id,
          cf.unit_id AS approver_unit_id,
          NULLIF(TRIM(cum.unit_name), '') AS approver_unit_name
        FROM control_forms cf
        ${scopedApproverRacmJoin('cf')}
        LEFT JOIN company_unit_master cum
          ON cum.company_identifier = cf.company_identifier
         AND cum.unit_id = cf.unit_id
        WHERE cf.form_id = $2
        LIMIT 1
      `,
      [approverEmail, form_id]
    );

    if (result.rows.length === 0) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to access this RACM',
        data: {
          allowed: false,
        },
      });
    }

    const row = result.rows[0];
    const inactiveMessage = getInactiveRacmApproverAccessError(row.active);
    if (inactiveMessage) {
      return res.status(403).json({
        success: false,
        message: inactiveMessage,
        data: {
          allowed: false,
        },
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Approver access verified',
      data: {
        allowed: true,
        form_id: row.form_id,
        racm_unit_id: row.racm_unit_id || null,
        approver_unit_id: row.approver_unit_id || null,
        approver_unit_name: row.approver_unit_name || null,
      },
    });
  } catch (error) {
    console.error('Check approver RACM access error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function getControlFormHistory(req, res) {
  try {
    const { form_id } = req.params;
    const approverEmail = req.approver.email_id;

    const exists = await pool.query(
      `
        SELECT cf.active
        FROM control_forms cf
        ${scopedApproverRacmJoin('cf')}
        WHERE cf.form_id = $2
        LIMIT 1
      `,
      [approverEmail, form_id]
    );
    if (exists.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'RACM not found or not assigned to this approver',
      });
    }

    if (denyApproverIfRacmInactive(res, exists.rows[0].active)) {
      return;
    }

    const result = await pool.query(
      `
        SELECT id, reason_by_approver, ${rejectionTimestampUtcSql('rejection_timestamp')}
        FROM control_form_history
        WHERE form_id = $1
        ORDER BY rejection_timestamp ASC NULLS LAST, id ASC
      `,
      [form_id]
    );

    res.status(200).json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error('Get control_form_history error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function reviewDeficiencyResponse(req, res) {
  try {
    const { form_id } = req.params;
    const approverEmail = req.approver.email_id;
    const reviewDecision = String(req.body?.review_decision || '').trim();
    const reviewComment = req.body?.review_comment != null ? String(req.body.review_comment).trim() : '';
    const normalizedReviewDecision = reviewDecision.toLowerCase();

    if (!['effective', 'accepted under deviation', 'reject'].includes(normalizedReviewDecision)) {
      return res.status(400).json({
        success: false,
        message: 'Please select Effective, Accepted under deviation, or Reject',
      });
    }

    if (normalizedReviewDecision === 'reject' && !reviewComment) {
      return res.status(400).json({
        success: false,
        message: 'Review comment is required when rejecting deficiency response',
      });
    }

    const client = await pool.connect();
    const reviewDecisionValue = normalizedReviewDecision === 'reject' ? 'rejected' : reviewDecision;
    try {
      await client.query('BEGIN');

      const scopedFormResult = await client.query(
        `
          SELECT cf.*,
            ${controlFormsUtcOverridesSql('cf')}
          FROM control_forms cf
          ${scopedApproverRacmJoin('cf')}
          WHERE cf.form_id = $2
          LIMIT 1
          FOR UPDATE
        `,
        [approverEmail, form_id]
      );

      if (scopedFormResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return res.status(404).json({
          success: false,
          message: 'RACM not found or not assigned to this approver',
        });
      }

      if (denyApproverIfRacmInactive(res, scopedFormResult.rows[0].active)) {
        await client.query('ROLLBACK');
        return;
      }

      const currentDeficiencyResponse = await getDeficiencyResponseByFormId(client, form_id);
      if (!currentDeficiencyResponse) {
        await client.query('ROLLBACK');
        return res.status(404).json({
          success: false,
          message: 'No deficiency response found for this RACM',
        });
      }

      if (currentDeficiencyResponse.status !== 'submitted') {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          message: 'Only submitted deficiency responses can be reviewed',
        });
      }

      const isApprovalDecision = normalizedReviewDecision === 'effective' || normalizedReviewDecision === 'accepted under deviation';
      const responseStatus = isApprovalDecision ? 'approved' : 'rejected';

      await client.query(
        `
          UPDATE deficiency_response
          SET status = $2,
              reviewed_by_email = $3,
              reviewed_at = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
              review_decision = $4,
              review_comment = $5,
              updated_at = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC')
          WHERE id = $1
        `,
        [
          currentDeficiencyResponse.id,
          responseStatus,
          approverEmail,
          reviewDecisionValue,
          reviewComment || null,
        ]
      );

      if (currentDeficiencyResponse.current_submission?.id) {
        await client.query(
          `
            UPDATE deficiency_response_submission
            SET status = $2,
                reviewed_by_email = $3,
                reviewed_at = (CURRENT_TIMESTAMP AT TIME ZONE 'UTC'),
                review_decision = $4,
                review_comment = $5
            WHERE id = $1
          `,
          [
            currentDeficiencyResponse.current_submission.id,
            responseStatus,
            approverEmail,
            reviewDecisionValue,
            reviewComment || null,
          ]
        );
      }

      if (isApprovalDecision) {
        await client.query(
          `
            UPDATE control_forms
            SET control_design_conclusion = $2,
                deficiency_action_status = FALSE,
                deficiency_response_status = 'not_required',
                updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
            WHERE form_id = $1
          `,
          [form_id, reviewDecision]
        );
        await resetIneffectiveReminderDatetime(client, form_id);
      } else {
        await seedIneffectiveReminderDatetime(client, form_id);
        await client.query(
          `
            UPDATE control_forms
            SET deficiency_action_status = TRUE,
                deficiency_response_status = 'resubmission_required',
                updated_at = CURRENT_TIMESTAMP AT TIME ZONE 'UTC'
            WHERE form_id = $1
          `,
          [form_id]
        );
      }

      await resetDeficiencyReviewReminderDatetime(client, form_id);

      await client.query('COMMIT');
    } catch (dbError) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Deficiency response review rollback error:', rollbackError);
      }
      throw dbError;
    } finally {
      client.release();
    }

    const updatedResult = await pool.query(
      `
        SELECT
          cf.*,
          ${controlFormsUtcOverridesSql('cf')},
          c.company_name,
          NULLIF(TRIM(u.emp_name), '') AS control_owner_name,
          NULLIF(TRIM(cum.unit_name), '') AS unit_name
        FROM control_forms cf
        ${scopedApproverRacmJoin('cf')}
        LEFT JOIN companies c ON cf.company_identifier = c.company_identifier
        LEFT JOIN company_unit_master cum
          ON cum.company_identifier = cf.company_identifier
         AND cum.unit_id = cf.unit_id
        LEFT JOIN ifc_users u
          ON LOWER(TRIM(u.email_id)) = LOWER(TRIM(cf.control_owner))
        WHERE cf.form_id = $2
      `,
      [approverEmail, form_id]
    );

    const updatedForm = updatedResult.rows[0];
    await attachControlFormDocuments(pool, [updatedForm]);
    updatedForm.deficiency_response = await getDeficiencyResponseByFormId(pool, form_id);

    try {
      await notifyDeficiencyResponseReviewed({
        form: updatedForm,
        deficiencyResponse: updatedForm.deficiency_response,
        reviewDecision: updatedForm?.deficiency_response?.current_submission?.review_decision || reviewDecisionValue,
        reviewComment: updatedForm?.deficiency_response?.current_submission?.review_comment || reviewComment,
      });
    } catch (notifyError) {
      console.error('Error sending deficiency response reviewed email:', notifyError);
    }

    const auditResponseType = String(
      updatedForm?.deficiency_response?.current_submission?.submission_type
        || updatedForm?.deficiency_response?.response_type
        || ''
    ).trim().toLowerCase();
    const auditResponseTypeLabel = auditResponseType === 'compensatory_racm' ? 'Compensatory RACM' : 'Mitigation Plan';
    await logAuditEvent(
      `${auditResponseTypeLabel} ${normalizedReviewDecision === 'reject' ? 'Rejected' : 'Approved'}`,
      approverEmail,
      form_id,
      updatedForm?.deficiency_response?.current_submission?.version_no != null
        ? `Version ${updatedForm.deficiency_response.current_submission.version_no}`
        : null
    );

    return res.status(200).json({
      success: true,
      message: normalizedReviewDecision === 'reject'
        ? 'Deficiency response rejected successfully'
        : 'Deficiency response approved successfully',
      data: updatedForm,
    });
  } catch (error) {
    console.error('Review deficiency response error:', error);
    return res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function getRacmAuditLogs(req, res) {
  try {
    const { form_id } = req.params;
    const approverEmail = req.approver.email_id;
    const exists = await pool.query(
      `
        SELECT cf.active
        FROM control_forms cf
        ${scopedApproverRacmJoin('cf')}
        WHERE cf.form_id = $2
        LIMIT 1
      `,
      [approverEmail, form_id]
    );
    if (exists.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'RACM not found or not assigned to this approver',
      });
    }

    if (denyApproverIfRacmInactive(res, exists.rows[0].active)) {
      return;
    }

    const query = `
      SELECT
        id,
        ${timestampUtcSql('timestamp')},
        action,
        user_email_id,
        form_id,
        ref_data
      FROM audit_logs_racm
      WHERE form_id = $1
      ORDER BY timestamp ASC NULLS LAST, id ASC
    `;
    const result = await pool.query(query, [form_id]);
    res.status(200).json({
      success: true,
      data: result.rows,
    });
  } catch (error) {
    console.error('Get RACM audit logs error:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error',
    });
  }
}

async function exportIfcReportRacms(req, res) {
  try {
    const companyIdentifier = String(req.user?.company_identifier || '').trim();
    const includeAll = String(req.query.include_all || '').trim().toLowerCase() === 'true';
    const unitIds = [...new Set((Array.isArray(req.query.unit_id) ? req.query.unit_id : [req.query.unit_id])
      .map((value) => String(value || '').trim()).filter(Boolean))];
    const financialYear = String(req.query.financial_year || '').trim();
    const businessProcess = String(req.query.business_process || '').trim();
    if (!companyIdentifier) {
      return res.status(403).json({ success: false, message: 'Company context is required' });
    }
    if (!unitIds.length || !financialYear || !businessProcess) {
      return res.status(400).json({ success: false, message: 'Unit, financial year, and business process are required' });
    }

    const companyUnits = await pool.query(
      'SELECT unit_id FROM company_unit_master WHERE company_identifier = $1 AND unit_id = ANY($2::text[])',
      [companyIdentifier, unitIds]
    );
    const validUnitIds = new Set(companyUnits.rows.map((unit) => String(unit.unit_id || '').trim()));
    if (unitIds.some((unitId) => !validUnitIds.has(unitId))) {
      return res.status(403).json({ success: false, message: 'One or more units are outside your company' });
    }

    const data = await getRacmExportData(pool, {
      whereSql: `cf.company_identifier = $1
        AND TRIM(COALESCE(cf.unit_id, '')) = ANY($2::text[])
        AND TRIM(COALESCE(cf.financial_year, '')) = $3
        AND TRIM(COALESCE(cf.business_process, '')) = $4`,
      queryParams: [companyIdentifier, unitIds, financialYear, businessProcess],
      includeAll,
    });

    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Approver RACM export error:', error);
    return res.status(500).json({ success: false, message: 'Failed to export RACMs' });
  }
}

async function getIfcReportExportUnits(req, res) {
  try {
    const companyIdentifier = String(req.user?.company_identifier || '').trim();
    if (!companyIdentifier) {
      return res.status(403).json({ success: false, message: 'Company context is required' });
    }

    const unitsResult = await pool.query(
      `
        SELECT
          c.company_name,
          cum.company_identifier,
          cum.unit_id,
          cum.unit_name
        FROM company_unit_master cum
        LEFT JOIN companies c
          ON c.company_identifier = cum.company_identifier
        WHERE cum.company_identifier = $1
        ORDER BY cum.unit_name NULLS LAST, cum.unit_id
      `,
      [companyIdentifier]
    );
    const units = unitsResult.rows;
    const unitIds = [...new Set((Array.isArray(req.query.unit_id) ? req.query.unit_id : [req.query.unit_id])
      .map((value) => String(value || '').trim()).filter(Boolean))];
    let financialYears = [];
    let businessProcesses = [];

    if (unitIds.length) {
      const companyUnitIds = new Set(units.map((unit) => String(unit.unit_id || '').trim()));
      if (unitIds.some((unitId) => !companyUnitIds.has(unitId))) {
        return res.status(403).json({ success: false, message: 'One or more units are outside your company' });
      }

      const financialYear = String(req.query.financial_year || '').trim();
      const filtersResult = await pool.query(
        `
          SELECT DISTINCT
            TRIM(financial_year) AS financial_year,
            TRIM(business_process) AS business_process
          FROM control_forms
          WHERE company_identifier = $1
            AND TRIM(COALESCE(unit_id, '')) = ANY($2::text[])
            AND NULLIF(TRIM(financial_year), '') IS NOT NULL
            AND NULLIF(TRIM(business_process), '') IS NOT NULL
            AND ($3 = '' OR TRIM(financial_year) = $3)
          ORDER BY 1, 2
        `,
        [companyIdentifier, unitIds, financialYear]
      );
      financialYears = [...new Set(filtersResult.rows.map((row) => row.financial_year).filter(Boolean))];
      businessProcesses = [...new Set(filtersResult.rows.map((row) => row.business_process).filter(Boolean))];
    }

    return res.status(200).json({
      success: true,
      data: {
        units,
        financialYears,
        businessProcesses,
      },
    });
  } catch (error) {
    console.error('Approver RACM export units error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load export units' });
  }
}

module.exports = {
  getHomeStats,
  getDashboard,
  getPendingApprovals,
  approveForm,
  changeApprovalDecision,
  getControlForms,
  checkControlFormAccess,
  getControlFormById,
  getControlFormHistory,
  reviewDeficiencyResponse,
  getRacmAuditLogs,
  exportIfcReportRacms,
  getIfcReportExportUnits,
};
