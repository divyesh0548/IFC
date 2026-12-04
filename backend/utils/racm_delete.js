const ACTIVE_RACM_DELETE_MESSAGE =
  'Active RACM cannot be deleted. Please set the RACM Inactive first.';

function isRacmMarkedActive(active) {
  if (active === true || active === 1) {
    return true;
  }
  if (active === false || active === 0 || active == null) {
    return false;
  }
  const normalized = String(active).trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

function getActiveRacmDeleteError(active) {
  return isRacmMarkedActive(active) ? ACTIVE_RACM_DELETE_MESSAGE : null;
}

const INACTIVE_RACM_APPROVER_MESSAGE =
  'Inactive RACMs cannot be accessed or reviewed by approvers.';

function getInactiveRacmApproverAccessError(active) {
  return isRacmMarkedActive(active) ? null : INACTIVE_RACM_APPROVER_MESSAGE;
}

async function deleteApproverAssignmentsForRacms(tx, { formIds, companyIdentifier = null }) {
  const normalizedFormIds = [...new Set(
    (Array.isArray(formIds) ? formIds : [formIds])
      .map((id) => String(id || '').trim())
      .filter(Boolean)
  )];
  if (normalizedFormIds.length === 0) {
    return 0;
  }

  const where = {
    formId: { in: normalizedFormIds },
  };
  const normalizedCompanyIdentifier = String(companyIdentifier || '').trim();
  if (normalizedCompanyIdentifier) {
    where.companyIdentifier = normalizedCompanyIdentifier;
  }

  const result = await tx.approverAssignment.deleteMany({ where });
  return result.count;
}

const { isDevelopment } = require('./node_env');

function isRacmDeleteEnabled() {
  return isDevelopment();
}

/**
 * Remove every row stored for one control. Cascade would only clear some tables;
 * history, audit rows, AI results, and RACM-specific CC rows are deleted here too.
 */
async function deleteAllFormScopedRows(tx, formId) {
  const id = String(formId || '').trim();
  if (!id) return;

  await tx.$executeRaw`
    DELETE FROM deficiency_response_attachment
    WHERE submission_id IN (
      SELECT s.id
      FROM deficiency_response_submission s
      INNER JOIN deficiency_response r ON r.id = s.deficiency_response_id
      WHERE r.form_id = ${id}
    )
  `;
  await tx.$executeRaw`
    DELETE FROM deficiency_response_submission
    WHERE deficiency_response_id IN (
      SELECT id FROM deficiency_response WHERE form_id = ${id}
    )
  `;
  await tx.$executeRaw`DELETE FROM deficiency_response WHERE form_id = ${id}`;
  await tx.$executeRaw`
    DELETE FROM change_request_item
    WHERE change_request_id IN (
      SELECT id FROM change_request WHERE form_id = ${id}
    )
  `;
  await tx.$executeRaw`DELETE FROM change_request WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM process_owner_declaration WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM controls_reminder WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM design_gap_insights WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM racm_field_values WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM sample_docs WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM racm_docs WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM control_form_history WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM audit_logs_racm WHERE form_id = ${id}`;
  await tx.$executeRaw`
    DELETE FROM key_manual_ai_insights_run_table rt
    WHERE EXISTS (
      SELECT 1
      FROM key_manual_ai_insights_row_data r
      WHERE r.run_id = rt.id AND r.form_id = ${id}
    )
    AND NOT EXISTS (
      SELECT 1
      FROM key_manual_ai_insights_row_data r
      WHERE r.run_id = rt.id AND r.form_id IS DISTINCT FROM ${id}
    )
  `;
  await tx.$executeRaw`DELETE FROM key_manual_ai_insights_row_data WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM risk_analysis WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM approver_assignments WHERE form_id = ${id}`;
  await tx.$executeRaw`DELETE FROM racm_cc_users WHERE racm_identifier = ${id}`;
  await tx.$executeRaw`DELETE FROM control_forms WHERE form_id = ${id}`;
}

/** Delete form-scoped data for many RACMs with one statement per table. */
async function deleteAllFormScopedRowsForMany(tx, formIds) {
  const ids = [...new Set(
    (Array.isArray(formIds) ? formIds : [formIds])
      .map((id) => String(id || '').trim())
      .filter(Boolean)
  )];
  if (ids.length === 0) return {};

  const deleteForForms = (table, column = 'form_id') =>
    tx.$executeRawUnsafe(`DELETE FROM ${table} WHERE ${column} = ANY($1::text[])`, ids);

  const counts = {};
  counts.deficiency_attachments = await tx.$executeRawUnsafe(`
    DELETE FROM deficiency_response_attachment
    WHERE submission_id IN (
      SELECT s.id
      FROM deficiency_response_submission s
      INNER JOIN deficiency_response r ON r.id = s.deficiency_response_id
      WHERE r.form_id = ANY($1::text[])
    )
  `, ids);
  counts.deficiency_submissions = await tx.$executeRawUnsafe(`
    DELETE FROM deficiency_response_submission
    WHERE deficiency_response_id IN (
      SELECT id FROM deficiency_response WHERE form_id = ANY($1::text[])
    )
  `, ids);
  counts.deficiency_responses = await deleteForForms('deficiency_response');
  counts.change_request_items = await tx.$executeRawUnsafe(`
    DELETE FROM change_request_item
    WHERE change_request_id IN (
      SELECT id FROM change_request WHERE form_id = ANY($1::text[])
    )
  `, ids);
  counts.change_requests = await deleteForForms('change_request');
  counts.process_owner_declarations = await deleteForForms('process_owner_declaration');
  counts.reminders = await deleteForForms('controls_reminder');
  counts.design_gap_insights = await deleteForForms('design_gap_insights');
  counts.dynamic_field_values = await deleteForForms('racm_field_values');
  counts.sample_docs = await deleteForForms('sample_docs');
  counts.user_docs = await deleteForForms('racm_docs');
  counts.form_history = await deleteForForms('control_form_history');
  counts.audit_logs = await deleteForForms('audit_logs_racm');
  counts.key_manual_runs = await tx.$executeRawUnsafe(`
    DELETE FROM key_manual_ai_insights_run_table rt
    WHERE EXISTS (
      SELECT 1 FROM key_manual_ai_insights_row_data selected
      WHERE selected.run_id = rt.id AND selected.form_id = ANY($1::text[])
    )
    AND NOT EXISTS (
      SELECT 1 FROM key_manual_ai_insights_row_data remaining
      WHERE remaining.run_id = rt.id
        AND (remaining.form_id IS NULL OR NOT (remaining.form_id = ANY($1::text[])))
    )
  `, ids);
  counts.key_manual_rows = await deleteForForms('key_manual_ai_insights_row_data');
  counts.risk_analysis = await deleteForForms('risk_analysis');
  counts.approver_assignments = await deleteForForms('approver_assignments');
  counts.racm_cc_users = await tx.$executeRawUnsafe(
    'DELETE FROM racm_cc_users WHERE racm_identifier = ANY($1::text[])',
    ids
  );
  counts.control_forms = await deleteForForms('control_forms');
  return counts;
}

module.exports = {
  ACTIVE_RACM_DELETE_MESSAGE,
  INACTIVE_RACM_APPROVER_MESSAGE,
  isRacmMarkedActive,
  getActiveRacmDeleteError,
  getInactiveRacmApproverAccessError,
  deleteApproverAssignmentsForRacms,
  isRacmDeleteEnabled,
  deleteAllFormScopedRows,
  deleteAllFormScopedRowsForMany,
};
