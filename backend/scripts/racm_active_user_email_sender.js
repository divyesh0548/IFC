const { devLog } = require('../utils/logger');
const { queryWithRetry } = require('../utils/db');
const { sendEmail } = require('../utils/send_email');
const { getCcEmailsForRacm } = require('../utils/racm_cc_recipients');
const {
  buildRacmActiveUserEmail,
  fetchCustomTemplate,
  RACM_STATUS_EMAIL_SELECT,
} = require('../utils/racm_status_user_email');

async function runPendingRacmActiveUserEmails() {
  const pendingResult = await queryWithRetry(
    `
      ${RACM_STATUS_EMAIL_SELECT}
      WHERE COALESCE(TRIM(cf.control_owner), '') <> ''
        AND COALESCE(cf.user_mail_sent, FALSE) = FALSE
        AND cf.active = TRUE
        AND COALESCE(cf.assigned_to_coordinator, FALSE) = FALSE
      ORDER BY cf.created_at ASC NULLS LAST, cf.id ASC
    `
  );

  if (pendingResult.rows.length === 0) return;

  for (const row of pendingResult.rows) {
    const processOwnerEmail = String(row.control_owner_email || '').trim().toLowerCase();
    if (!processOwnerEmail) continue;

    const customTemplate = await fetchCustomTemplate(row.company_identifier, row.unit_id);
    const payload = buildRacmActiveUserEmail({
      businessProcess: row.business_process || '',
      processOwnerName: row.control_owner_name || '',
      coordinatorName: row.coordinator_name || '',
      coordinatorCompanyName: row.company_name || '',
      dueDate: row.due_date,
      formId: row.form_id,
      controlNumber: row.control_number,
      financialYear: row.financial_year,
      unitName: row.unit_name,
      customTemplate,
    });
    if (!payload.shouldSend) continue;

    try {
      const ccEmails = await getCcEmailsForRacm({
        companyIdentifier: row.company_identifier,
        businessProcess: row.business_process,
        unitId: row.unit_id,
        formId: row.form_id,
        excludeEmail: processOwnerEmail,
      });
      const emailSent = await sendEmail(processOwnerEmail, payload.subject, payload.text, {
        cc: ccEmails,
        idempotencyKey: `racm-active:${row.form_id}:${processOwnerEmail}:${row.control_updated_at || ''}`,
      });
      if (!emailSent) {
        console.warn(`[racm-active-user-email] Failed email for form ${row.form_id}`);
        continue;
      }

      await queryWithRetry(
        `
          UPDATE control_forms
          SET user_mail_sent = TRUE,
              updated_at = CURRENT_TIMESTAMP
          WHERE form_id = $1
        `,
        [row.form_id]
      );
      devLog(`[racm-active-user-email] Email sent and marked for form ${row.form_id}`);
    } catch (error) {
      console.error(`[racm-active-user-email] Error processing form ${row.form_id}:`, error);
    }
  }
}

module.exports = { runPendingRacmActiveUserEmails };
