const { devLog } = require('./logger');
const { pool } = require('./db');
const { sendEmail } = require('./send_email');
const { getCcEmailsForRacm } = require('./racm_cc_recipients');

function formatDueDateDisplay(dueDate) {
  if (!dueDate) return 'Not specified';
  const date = new Date(dueDate);
  if (Number.isNaN(date.getTime())) return String(dueDate);
  const day = date.getUTCDate();
  const monthName = date.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' });
  const year = date.getUTCFullYear();
  const getOrdinal = (n) => {
    const lastTwo = n % 100;
    if (lastTwo >= 11 && lastTwo <= 13) return `${n}th`;
    switch (n % 10) {
      case 1: return `${n}st`;
      case 2: return `${n}nd`;
      case 3: return `${n}rd`;
      default: return `${n}th`;
    }
  };
  return `${getOrdinal(day)} ${monthName}, ${year}`;
}

function getPortalBaseUrl() {
  return String(process.env.FRONTEND_URL || '').trim().replace(/\/$/, '');
}

function buildUserFormDetailUrl(formId) {
  const base = getPortalBaseUrl();
  const normalizedFormId = String(formId || '').trim();
  if (!base || !normalizedFormId) return '';
  return `${base}/user/form/${encodeURIComponent(normalizedFormId)}`;
}

function buildApproverFormDetailUrl(formId) {
  const base = getPortalBaseUrl();
  const normalizedFormId = String(formId || '').trim();
  if (!base || !normalizedFormId) return '';
  return `${base}/approver/form/${encodeURIComponent(normalizedFormId)}`;
}

function resolveCoordinatorDisplayName(coordinatorName) {
  const name = String(coordinatorName || '').trim();
  if (name && !name.includes('@')) return name;
  return 'Company Coordinator';
}

function replaceTemplateVariables(template, variables) {
  return String(template || '').replace(/\{\{(\w+)\}\}/g, (match, key) => {
    if (Object.prototype.hasOwnProperty.call(variables, key)) return variables[key] ?? '';
    return match;
  });
}

async function fetchCustomTemplate(companyIdentifier, unitId) {
  if (!companyIdentifier || !unitId) return null;
  try {
    const result = await pool.query(
      `SELECT email_subject, email_body FROM company_email_templates
       WHERE company_identifier = $1 AND unit_id = $2 LIMIT 1`,
      [companyIdentifier, unitId]
    );
    if (result.rows.length === 0) return null;
    const row = result.rows[0];
    if (!row.email_subject && !row.email_body) return null;
    return row;
  } catch (err) {
    console.error('[email-templates] fetchCustomTemplate error:', err);
    return null;
  }
}

function buildRacmActiveUserEmail({
  businessProcess,
  processOwnerName,
  coordinatorName,
  coordinatorCompanyName,
  dueDate,
  formId,
  controlNumber,
  financialYear,
  unitName,
  customTemplate,
}) {
  const recipientName = processOwnerName || 'Process Owner';
  const coordinatorCompanyDisplayName = coordinatorCompanyName || 'Company';
  const formattedDueDate = formatDueDateDisplay(dueDate);
  const formUrl = buildUserFormDetailUrl(formId);
  const portalUrl = getPortalBaseUrl();
  const racmLink = formUrl || portalUrl || '';

  if (customTemplate && (customTemplate.email_subject || customTemplate.email_body)) {
    const vars = {
      recipientName,
      businessProcess: businessProcess || 'your business process',
      formattedDueDate,
      racmLink,
      coordinatorCompanyName: coordinatorCompanyDisplayName,
      controlNumber: controlNumber || '',
      financialYear: financialYear || '',
      unitName: unitName || '',
    };
    return {
      shouldSend: true,
      subject: customTemplate.email_subject
        ? replaceTemplateVariables(customTemplate.email_subject, vars)
        : `Your IFC testing for ${businessProcess || 'your assignment'} is ready`,
      text: insertOwnershipChangeNote(
        customTemplate.email_body
          ? replaceTemplateVariables(customTemplate.email_body, vars)
          : buildDefaultActiveEmailBody({ recipientName, businessProcess, formattedDueDate, formUrl, portalUrl, coordinatorCompanyDisplayName })
      ),
    };
  }

  return {
    shouldSend: true,
    subject: `Your IFC testing for ${businessProcess || 'your assignment'} is ready`,
    text: insertOwnershipChangeNote(buildDefaultActiveEmailBody({ recipientName, businessProcess, formattedDueDate, formUrl, portalUrl, coordinatorCompanyDisplayName })),
  };
}

function buildDefaultActiveEmailBody({ recipientName, businessProcess, formattedDueDate, formUrl, portalUrl, coordinatorCompanyDisplayName }) {
  return `Hi ${recipientName},

Hope you're having a good week!

I'm reaching out because your Internal Financial Controls assignment for ${businessProcess || 'your business process'} is now ready in the system. Nothing complicated; we just need your help to keep things moving.

Here's what we need from you:

1. You'll see the risk and control matrix from last year. Take a quick look through from here (View of the Risk & Control key issues) especially the risks we identified and the controls we put in place. You'll also spot the evidence that was submitted last year, which should give you a good sense of what we're looking for. (You will be able to download the evidence that was submitted last year.)

2. Upload the evidence for this year's testing against each control. The period and the amount of samples can be viewed in the RACM detail page.

What happens next?

Once you submit your evidence, our Auditor will review it to check if the control is operating effectively. They'll either pass or fail the control based on what they see. So the clearer your evidence, the smoother that review goes!

Deadline: ${formattedDueDate}

Reply to this email if you notice any change in user responsibilities, department, or designation. In that case, control ownership will be reassigned to the appropriate user.

Just shout if you hit any snags or have questions or you have any feedback on the performance of the controls or have noted any significant breaches; I'm happy to help.
${formUrl ? `\nRACM: ${formUrl}` : (portalUrl ? `\nRACM: ${portalUrl}` : '')}

Thanks for cooperating.

Regards,
${coordinatorCompanyDisplayName}
`;
}

const OWNERSHIP_CHANGE_NOTE = 'Reply to this email if you notice any change in user responsibilities, department, or designation. In that case, control ownership will be reassigned to the appropriate user.';

function insertOwnershipChangeNote(text) {
  const body = String(text || '');
  if (body.includes(OWNERSHIP_CHANGE_NOTE)) return body;
  const deadlineLine = body.match(/^Deadline:.*$/m);
  if (!deadlineLine) return body;
  return body.replace(deadlineLine[0], `${deadlineLine[0]}\n\n${OWNERSHIP_CHANGE_NOTE}`);
}

function buildRacmInactiveUserEmail({
  businessProcess,
  processOwnerName,
  coordinatorName,
  coordinatorCompanyName,
  controlNumber,
  controlDescription,
  subProcess,
  financialYear,
  unitName,
}) {
  const recipientName = processOwnerName || 'Process Owner';
  const coordinatorDisplayName = resolveCoordinatorDisplayName(coordinatorName);
  const coordinatorCompanyDisplayName = coordinatorCompanyName || 'Company';
  const processLabel = businessProcess || 'your business process';

  return {
    shouldSend: true,
    subject: `Strata: Control ${controlNumber || '(not numbered)'} is now inactive`,
    text: `Hi ${recipientName},

Your control assignment has been set to Inactive.

Control number: ${controlNumber || 'Not assigned'}
Business process: ${processLabel}
${subProcess ? `Sub-process: ${subProcess}\n` : ''}${unitName ? `Unit: ${unitName}\n` : ''}${financialYear ? `Financial year: ${financialYear}\n` : ''}${controlDescription ? `Control description: ${controlDescription}\n` : ''}

This RACM will no longer appear on your dashboard until it is set to Active again by your company coordinator.

If you have any questions, please contact your coordinator.

Regards,
${coordinatorDisplayName}
${coordinatorCompanyDisplayName}
`,
  };
}

const RACM_STATUS_EMAIL_SELECT = `
  SELECT
    cf.form_id,
    cf.control_number,
    cf.standard_control_description,
    cf.sub_process,
    cf.financial_year,
    cum.unit_name,
    cf.business_process,
    cf.due_date,
    cf.company_identifier,
    cf.unit_id,
    cf.active,
    cf.updated_at AS control_updated_at,
    cf.status_email_version::text AS status_email_version,
    cf.inactive_mail_pending,
    cf.assigned_to_coordinator,
    LOWER(TRIM(cf.control_owner)) AS control_owner_email,
    NULLIF(TRIM(owner.emp_name), '') AS control_owner_name,
    NULLIF(TRIM(coordinator_map.coordinator_email_id), '') AS coordinator_email_id,
    NULLIF(TRIM(coordinator.emp_name), '') AS coordinator_name,
    NULLIF(TRIM(c.company_name), '') AS company_name
  FROM control_forms cf
  LEFT JOIN ifc_users owner
    ON LOWER(TRIM(owner.email_id)) = LOWER(TRIM(cf.control_owner))
   AND owner.company_identifier = cf.company_identifier
   AND owner.role = 'user'
  LEFT JOIN company_unit_master cum
    ON cum.company_identifier = cf.company_identifier
   AND cum.unit_id = cf.unit_id
  LEFT JOIN LATERAL (
    SELECT cua.coordinator_email_id
    FROM coordinator_unit_assignments cua
    WHERE cua.company_identifier = cf.company_identifier
      AND cua.unit_id = cf.unit_id
      AND COALESCE(TRIM(cua.coordinator_email_id), '') <> ''
    ORDER BY LOWER(TRIM(cua.coordinator_email_id)) ASC
    LIMIT 1
  ) coordinator_map ON TRUE
  LEFT JOIN ifc_users coordinator
    ON LOWER(TRIM(coordinator.email_id)) = LOWER(TRIM(COALESCE(coordinator_map.coordinator_email_id, '')))
  LEFT JOIN companies c
    ON c.company_identifier = cf.company_identifier
`;

function statusDeliveryOptions(row) {
  const active = row.active === true;
  const prefix = active ? 'racm-active' : 'racm-inactive';
  const event = [prefix, row.form_id, row.control_owner_email].join(':');
  return {
    idempotencyKey: [event, 'version', row.status_email_version].join(':'),
    legacyKey: row.status_email_version === '0' ? [event, row.control_updated_at || ''].join(':') : undefined,
    // An older delivery must never clear a new assignment or activation.
    onDelivered: (tx) => tx.query(`
      UPDATE control_forms
      SET ${active ? 'user_mail_sent = TRUE' : 'inactive_mail_pending = FALSE'},
          updated_at = CURRENT_TIMESTAMP
      WHERE form_id = $1 AND status_email_version = $2::bigint
        AND LOWER(TRIM(control_owner)) = $3 AND assigned_to_coordinator IS NOT TRUE
        AND ${active ? 'active IS TRUE AND user_mail_sent IS NOT TRUE' : 'active IS NOT TRUE AND inactive_mail_pending IS TRUE'}
    `, [row.form_id, row.status_email_version, row.control_owner_email]),
  };
}

async function sendInactiveRacmUserEmailForFormId(formId) {
  const normalizedFormId = String(formId || '').trim();
  if (!normalizedFormId) return false;

  const result = await pool.query(
    `${RACM_STATUS_EMAIL_SELECT}
      WHERE cf.form_id = $1
      LIMIT 1
    `,
    [normalizedFormId]
  );

  if (result.rows.length === 0) return false;

  const row = result.rows[0];
  if (row.active === true || !row.inactive_mail_pending) return false;
  if (row.assigned_to_coordinator === true) return false;

  const processOwnerEmail = String(row.control_owner_email || '').trim().toLowerCase();
  if (!processOwnerEmail) return false;

  const payload = buildRacmInactiveUserEmail({
    businessProcess: row.business_process || '',
    processOwnerName: row.control_owner_name || '',
    coordinatorName: row.coordinator_name || '',
    coordinatorCompanyName: row.company_name || '',
    controlNumber: row.control_number,
    controlDescription: row.standard_control_description,
    subProcess: row.sub_process,
    financialYear: row.financial_year,
    unitName: row.unit_name,
  });
  if (!payload.shouldSend) return false;

  const ccEmails = await getCcEmailsForRacm({
    companyIdentifier: row.company_identifier,
    businessProcess: row.business_process,
    unitId: row.unit_id,
    formId: row.form_id,
    excludeEmail: processOwnerEmail,
  });

  const emailSent = await sendEmail(processOwnerEmail, payload.subject, payload.text, {
    cc: ccEmails,
    ...statusDeliveryOptions(row),
  });
  if (!emailSent) {
    console.warn(`[racm-inactive-user-email] Failed email for form ${normalizedFormId}`);
    return false;
  }

  devLog(`[racm-inactive-user-email] Email sent for form ${normalizedFormId}`);
  return true;
}

module.exports = {
  formatDueDateDisplay,
  buildUserFormDetailUrl,
  buildApproverFormDetailUrl,
  resolveCoordinatorDisplayName,
  buildRacmActiveUserEmail,
  buildRacmInactiveUserEmail,
  sendInactiveRacmUserEmailForFormId,
  fetchCustomTemplate,
  RACM_STATUS_EMAIL_SELECT,
  statusDeliveryOptions,
};
