const { randomBytes } = require('node:crypto');
const { createInterface } = require('node:readline/promises');
const { hashPassword } = require('../utils/password');

// A welcome email in progress has login_email_sent = TRUE until it fails.
const pendingWelcome = `
  temp_login IS TRUE
  AND role <> 'siteadmin'
  AND COALESCE(login_email_sent, FALSE) = FALSE
  AND NULLIF(TRIM(temp_password_encrypted), '') IS NOT NULL
`;

async function resetTempPassword(db, email, confirm) {
  const { rows } = await db.query(
    `SELECT id, email_id, role, auth_version, current_database() AS database_name,
            (${pendingWelcome}) AS eligible
     FROM public.ifc_users WHERE email_id = $1`,
    [email]
  );
  const user = rows[0];
  if (!user?.eligible) {
    throw new Error('No eligible account. Check the exact login email and that the welcome email is pending and idle.');
  }
  if (!await confirm(user)) {
    throw new Error('Confirmation cancelled. No changes made.');
  }

  const password = randomBytes(18).toString('base64url');
  const hash = await hashPassword(password);
  // Recheck after confirmation. Only one concurrent reset or email claim can win.
  const result = await db.query(
    `WITH changed AS (
       UPDATE public.ifc_users
       SET password = $1, auth_version = auth_version + 1, temp_password_encrypted = NULL
       WHERE id = $2 AND email_id = $3 AND auth_version = $4 AND role = $5
         AND ${pendingWelcome}
       RETURNING email_id
     )
     INSERT INTO public.audit_logs (action, user_email_id, ref_data)
     SELECT 'Temporary password reset by administrator (CLI)', email_id, current_user
     FROM changed RETURNING id`,
    [hash, user.id, user.email_id, user.auth_version, user.role]
  );
  if (!result.rows.length) {
    throw new Error('The account or welcome email changed during confirmation. No password was issued.');
  }
  return password;
}

async function main() {
  const email = process.argv[2]?.trim();
  if (!email || process.argv.length !== 3) {
    throw new Error('Usage: npm run reset:temp-password -- new.user@example.com');
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Run in a private interactive terminal without redirecting output.');
  }

  require('dotenv').config({ quiet: true });
  const endpoint = new URL(process.env.DATABASE_URL);
  const { pool } = require('../utils/db');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const password = await resetTempPassword(pool, email, async (user) => {
      console.log(`Account: ${user.email_id} (${user.role}, ID ${user.id})`);
      console.log(`Database: ${user.database_name} on ${endpoint.hostname}`);
      const answer = await terminal.question('Type the database name to replace the password and cancel the welcome email: ');
      return answer.trim() === user.database_name;
    });
    console.log('Temporary password (shown once):', password);
    console.log('Share privately. The user must change it at first login.');
  } finally {
    terminal.close();
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.code ? `Reset could not be confirmed (${error.code}). Check the database configuration and audit log.` : error.message);
    process.exitCode = 1;
  });
}

module.exports = { resetTempPassword };
