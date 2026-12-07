const nodemailer = require('nodemailer');
const { pool } = require('./db');

const SMTP_RETRIES = 3;
const SMTP_RETRY_DELAYS_MS = [1000, 2000, 4000];
const EMAIL_COOLDOWN_MS = 5000;
const EMAIL_SEND_ADVISORY_LOCK_KEY = 9043400;

// The FIFO queue covers every email source in this process. The PostgreSQL lock
// below extends the one-at-a-time guarantee across backend replicas.
let sendQueue = Promise.resolve();

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getSmtpConfig() {
  const port = Number.parseInt(process.env.SMTP_PORT, 10) || 587;
  const secureOverride = String(process.env.SMTP_SECURE || '').trim().toLowerCase();
  const secure = secureOverride
    ? ['true', '1', 'yes'].includes(secureOverride)
    : port === 465;

  return {
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    connectionTimeout: 20000,
    greetingTimeout: 20000,
    socketTimeout: 20000,
  };
}

function logSmtpError(error, recipient, attempt) {
  const details = {
    code: error?.code,
    command: error?.command,
    response: error?.response,
    responseCode: error?.responseCode,
  };
  console.error(`[email] SMTP attempt ${attempt}/${SMTP_RETRIES + 1} failed for ${recipient}:`, details);

  if (error?.code === 'ETIMEDOUT' || error?.code === 'ECONNREFUSED') {
    console.error(
      `[email] Cannot connect to ${process.env.SMTP_HOST || 'smtp.gmail.com'}:${process.env.SMTP_PORT || 587}. Check SMTP host/port and network access.`
    );
  } else if (error?.code === 'EAUTH' || error?.responseCode === 535) {
    console.error('[email] SMTP authentication failed. Check SMTP_USER and SMTP_PASS (Gmail requires an app password).');
  }
}

async function sendWithRetries(mailOptions, recipient) {
  for (let attempt = 1; attempt <= SMTP_RETRIES + 1; attempt += 1) {
    let transporter;
    let retryDelay = 0;
    try {
      transporter = nodemailer.createTransport(getSmtpConfig());
      await transporter.sendMail(mailOptions);
      return true;
    } catch (error) {
      logSmtpError(error, recipient, attempt);
      if (attempt <= SMTP_RETRIES) {
        retryDelay = SMTP_RETRY_DELAYS_MS[attempt - 1];
        console.warn(`[email] Retrying SMTP send in ${retryDelay}ms (${attempt}/${SMTP_RETRIES} retries used).`);
      }
    } finally {
      try {
        transporter?.close();
      } catch (error) {
        console.warn('[email] Could not close SMTP transporter cleanly:', error?.message || error);
      }
    }
    if (retryDelay > 0) await delay(retryDelay);
  }

  return false;
}

/**
 * Send plain-text email via SMTP. Sends are serialized across backend instances,
 * retried up to three times, and held for five seconds before the calling job
 * can prepare its next email.
 * @param {string} to
 * @param {string} subject
 * @param {string} text
 * @param {{ cc?: string[] | string }} [options]
 * @returns {Promise<boolean>}
 */
async function sendEmail(to, subject, text, options = {}) {
  const recipient = String(to || '').trim();
  if (!recipient) return false;

  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.error('[email] SMTP credentials are missing. Set SMTP_USER and SMTP_PASS.');
    return false;
  }

  const mailOptions = {
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: recipient,
    subject,
    text,
  };
  const ccList = Array.isArray(options.cc)
    ? options.cc.map((email) => String(email || '').trim()).filter(Boolean)
    : (options.cc ? [String(options.cc).trim()].filter(Boolean) : []);
  if (ccList.length > 0) mailOptions.cc = ccList.join(', ');

  const queuedSend = sendQueue.then(async () => {
    const client = await pool.connect();
    let hasLock = false;
    try {
      await client.query('SELECT pg_advisory_lock($1)', [EMAIL_SEND_ADVISORY_LOCK_KEY]);
      hasLock = true;
      return await sendWithRetries(mailOptions, recipient);
    } finally {
      // This delay also keeps sequential email loops from preparing the next
      // message until the previous one has had its cooldown. Hold the shared
      // lock during cooldown so other replicas cannot send during that gap.
      let releaseError;
      try {
        if (hasLock) await delay(EMAIL_COOLDOWN_MS);
      } finally {
        if (hasLock) {
          try {
            await client.query('SELECT pg_advisory_unlock($1)', [EMAIL_SEND_ADVISORY_LOCK_KEY]);
          } catch (error) {
            releaseError = error;
            console.error('[email] Could not release the shared SMTP send lock:', error?.message || error);
          }
        }
        client.release(releaseError);
      }
    }
  });

  // Keep the queue usable even if a future implementation throws unexpectedly.
  sendQueue = queuedSend.then(() => undefined, () => undefined);
  try {
    return await queuedSend;
  } catch (error) {
    console.error(`[email] Unexpected send failure for ${recipient}:`, error);
    return false;
  }
}

module.exports = { sendEmail };
