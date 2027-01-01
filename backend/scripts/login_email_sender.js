const { devLog } = require('../utils/logger');
const { pool } = require('../utils/db');
const { sendPendingLoginEmail } = require('../utils/login_email');

let running = false;

async function fetchPendingLoginEmailUsers(client, limit = 25) {
  const safeLimit = Number(limit) > 0 ? Number(limit) : 25;
  const result = await client.query(
    `
      SELECT
        u.id,
        u.email_id,
        u.role,
        u.emp_name,
        u.created_by_role,
        u.temp_password_encrypted,
        COALESCE(NULLIF(TRIM(c.company_name), ''), u.company_identifier) AS company_name
      FROM ifc_users u
      LEFT JOIN companies c
        ON c.company_identifier = u.company_identifier
      WHERE u.temp_login = TRUE
        AND COALESCE(u.login_email_sent, FALSE) = FALSE
        AND NULLIF(TRIM(COALESCE(u.temp_password_encrypted, '')), '') IS NOT NULL
      ORDER BY u.created_at ASC, u.id ASC
      LIMIT $1
    `,
    [safeLimit]
  );

  return result.rows;
}

async function runPendingLoginEmails() {
  if (running) {
    return;
  }

  running = true;
  let client;
  try {
    client = await pool.connect();
    const rows = await fetchPendingLoginEmailUsers(client);
    if (rows.length === 0) {
      return;
    }

    let sentCount = 0;
    for (const row of rows) {
      try {
        const result = await sendPendingLoginEmail(client, row);
        if (result === 'sent') {
          sentCount += 1;
          devLog(`[login-email] Sent login email to ${row.email_id}`);
        } else if (result === 'failed') {
          console.warn(`[login-email] Login email pending for ${row.email_id}; SMTP send failed.`);
        }
      } catch (error) {
        console.error(`[login-email] Failed to process login email for ${row.email_id}:`, error);
      }
    }

    if (sentCount > 0) {
      devLog(`[login-email] Sent ${sentCount}/${rows.length} pending login email(s).`);
    }
  } catch (error) {
    console.error('[login-email] Pending login email job failed:', error);
  } finally {
    client?.release();
    running = false;
  }
}

module.exports = {
  runPendingLoginEmails,
};
