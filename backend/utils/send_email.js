const nodemailer = require('nodemailer');
const { pool } = require('./db');

const SMTP_RETRIES = 3;
const SMTP_RETRY_DELAYS_MS = [1000, 2000, 4000];
const EMAIL_COOLDOWN_MS = 5000;
const EMAIL_IDEMPOTENCY_RETENTION_MINUTES = 15;
const EMAIL_SEND_ADVISORY_LOCK_KEY = 9043400;
const PRE_DATA_COMMANDS = new Set(['CONN', 'CONNECT', 'AUTH', 'MAIL FROM', 'RCPT TO']);
const PRE_CONNECTION_FAILURES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);
const TRANSIENT_NETWORK_FAILURES = new Set([
  ...PRE_CONNECTION_FAILURES,
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNECTION',
  'ESOCKET',
]);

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

function logSmtpError(error, recipient, attempt, messageId) {
  const details = {
    messageId,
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

function classifySmtpFailure(error) {
  const responseCode = Number(error?.responseCode);
  if (responseCode >= 400 && responseCode < 500) {
    // The server explicitly refused this attempt, so a retry cannot duplicate it.
    return 'retryable';
  }
  if (responseCode >= 500) {
    return 'failed';
  }

  const command = String(error?.command || '').trim().toUpperCase();
  const code = String(error?.code || '').trim().toUpperCase();

  if (command === 'DATA') {
    // The server may have accepted the message before the connection failed.
    return 'unknown';
  }

  if (PRE_DATA_COMMANDS.has(command)) {
    return TRANSIENT_NETWORK_FAILURES.has(code) ? 'retryable' : 'failed';
  }

  if (!command && PRE_CONNECTION_FAILURES.has(code)) {
    return 'retryable';
  }

  // An unclassified network failure can happen after message data was accepted.
  return 'unknown';
}

function normalizeAddress(value) {
  return String(value || '').trim().toLowerCase();
}

function getRejectedRecipients(info, expectedRecipients) {
  if (!info || !Array.isArray(info.accepted)) return [];
  const accepted = new Set(info.accepted.map(normalizeAddress));
  return expectedRecipients.filter((address) => !accepted.has(normalizeAddress(address)));
}

function hashDeliveryInputs(idempotencyKey, payload) {
  if (!idempotencyKey) {
    // Preserve compatibility for direct callers that have not supplied a
    // logical event key. Production email paths pass one explicitly.
    const fallback = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    return { keyHash: fallback, payloadHash: fallback };
  }

  // Hash in the application so email bodies and credentials are never sent to
  // PostgreSQL as part of an idempotency lookup.
  const { createHash } = require('crypto');
  const hash = (value) => createHash('sha256').update(String(value)).digest('hex');
  return {
    keyHash: hash(`ifc-email-key:v1:${idempotencyKey}`),
    payloadHash: hash(JSON.stringify(payload)),
  };
}

async function beginEmailDelivery(client, keyHash, payloadHash, messageId) {
  const result = await client.query(
    `
      SELECT payload_hash, status
      FROM email_send_idempotency
      WHERE idempotency_key = $1
      FOR UPDATE
    `,
    [keyHash]
  );
  const existing = result.rows?.[0];

  if (!existing) {
    await client.query(
      `
        INSERT INTO email_send_idempotency (
          idempotency_key, payload_hash, status, message_id, attempt_count,
          created_at, updated_at
        )
        VALUES ($1, $2, 'sending', $3, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `,
      [keyHash, payloadHash, messageId]
    );
    return { action: 'send' };
  }

  if (existing.payload_hash !== payloadHash) {
    console.error(`[email] Idempotency key reused with a different email payload (${keyHash}).`);
    return { action: 'stop', reason: 'key_payload_mismatch' };
  }

  if (existing.status === 'sent') {
    return { action: 'already_sent' };
  }

  if (existing.status === 'unknown' || existing.status === 'sending') {
    if (existing.status === 'sending') {
      await client.query(
        `
          UPDATE email_send_idempotency
          SET status = 'unknown',
              last_error = COALESCE(last_error, 'Previous send ended before its outcome was recorded'),
              updated_at = CURRENT_TIMESTAMP
          WHERE idempotency_key = $1
        `,
        [keyHash]
      );
      console.error(`[email] Delivery outcome is unknown; suppressing resend for ${messageId}.`);
    }
    return { action: 'stop', reason: 'unknown_delivery' };
  }

  await client.query(
    `
      UPDATE email_send_idempotency
      SET status = 'sending',
          message_id = $2,
          last_error = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = $1
    `,
    [keyHash, messageId]
  );
  return { action: 'send' };
}

async function cleanupExpiredEmailDeliveries(client) {
  await client.query(
    `
      DELETE FROM email_send_idempotency
      WHERE updated_at < CURRENT_TIMESTAMP - ($1::text || ' minutes')::interval
    `,
    [EMAIL_IDEMPOTENCY_RETENTION_MINUTES]
  );
}

async function runEmailIdempotencyCleanup() {
  const client = await pool.connect();
  let hasLock = false;
  try {
    const result = await client.query(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [EMAIL_SEND_ADVISORY_LOCK_KEY]
    );
    hasLock = result.rows[0]?.locked === true;
    if (!hasLock) return { skipped: true };
    await cleanupExpiredEmailDeliveries(client);
    return { skipped: false };
  } finally {
    let releaseError;
    if (hasLock) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [EMAIL_SEND_ADVISORY_LOCK_KEY]);
      } catch (error) {
        releaseError = error;
        console.error('[email] Could not release the cleanup lock:', error?.message || error);
      }
    }
    client.release(releaseError);
  }
}

async function recordEmailAttempt(client, keyHash) {
  await client.query(
    `
      UPDATE email_send_idempotency
      SET attempt_count = attempt_count + 1,
          updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = $1 AND status = 'sending'
    `,
    [keyHash]
  );
}

async function finishEmailDelivery(client, keyHash, status, error = null) {
  await client.query(
    `
      UPDATE email_send_idempotency
      SET status = $2::varchar,
          last_error = $3,
          sent_at = CASE WHEN $2::varchar = 'sent' THEN CURRENT_TIMESTAMP ELSE sent_at END,
          updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = $1
    `,
    [keyHash, status, error ? String(error.message || error).slice(0, 2000) : null]
  );
}

async function sendWithRetries(mailOptions, recipient, expectedRecipients, client, keyHash) {
  for (let attempt = 1; attempt <= SMTP_RETRIES + 1; attempt += 1) {
    let transporter;
    let smtpAttemptStarted = false;
    let retryDelay = 0;
    try {
      await recordEmailAttempt(client, keyHash);
      transporter = nodemailer.createTransport(getSmtpConfig());
      smtpAttemptStarted = true;
      const info = await transporter.sendMail(mailOptions);
      const rejectedRecipients = getRejectedRecipients(info, expectedRecipients);
      if (rejectedRecipients.length > 0) {
        const error = new Error(`SMTP did not accept every recipient: ${rejectedRecipients.join(', ')}`);
        error.code = 'EMAIL_PARTIAL_ACCEPTANCE';
        error.rejectedRecipients = rejectedRecipients;
        return { status: 'unknown', error };
      }
      return { status: 'sent' };
    } catch (error) {
      logSmtpError(error, recipient, attempt, mailOptions.messageId);
      const failureClass = smtpAttemptStarted ? classifySmtpFailure(error) : 'failed';
      if (failureClass === 'unknown') {
        return { status: 'unknown', error };
      }
      if (failureClass === 'retryable' && attempt <= SMTP_RETRIES) {
        retryDelay = SMTP_RETRY_DELAYS_MS[attempt - 1];
        console.warn(`[email] Retrying SMTP send in ${retryDelay}ms (${attempt}/${SMTP_RETRIES} retries used).`);
      } else {
        return { status: 'failed', error };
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

  return { status: 'failed', error: new Error('SMTP retry limit reached') };
}

/**
 * Send plain-text email via SMTP. Supply a stable idempotencyKey for the
 * business event; delivery outcomes are persisted in PostgreSQL so retries
 * after a process restart cannot resend a previously accepted message.
 * @param {string} to
 * @param {string} subject
 * @param {string} text
 * @param {{ cc?: string[] | string, idempotencyKey?: string }} [options]
 * @returns {Promise<boolean>}
 */
async function sendEmail(to, subject, text, options = {}) {
  const recipient = String(to || '').trim();
  if (!recipient) return false;

  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    console.error('[email] SMTP credentials are missing. Set SMTP_USER and SMTP_PASS.');
    return false;
  }

  const ccList = Array.isArray(options.cc)
    ? options.cc.map((email) => String(email || '').trim()).filter(Boolean)
    : (options.cc ? [String(options.cc).trim()].filter(Boolean) : []);
  const idempotencyKey = String(options.idempotencyKey || '').trim();
  if (!idempotencyKey) {
    console.warn('[email] No idempotencyKey was provided; this call cannot be deduplicated across separate invocations.');
  }

  const mailOptions = {
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: recipient,
    subject,
    text,
  };
  if (ccList.length > 0) mailOptions.cc = ccList.join(', ');

  const payload = {
    from: mailOptions.from,
    to: normalizeAddress(recipient),
    cc: ccList.map(normalizeAddress).sort(),
    subject: String(subject || ''),
    text: String(text || ''),
  };
  const expectedRecipients = [recipient, ...ccList];

  const queuedSend = sendQueue.then(async () => {
    const client = await pool.connect();
    let hasLock = false;
    let shouldCooldown = false;
    let keyHash = null;
    try {
      await client.query('SELECT pg_advisory_lock($1)', [EMAIL_SEND_ADVISORY_LOCK_KEY]);
      hasLock = true;

      await cleanupExpiredEmailDeliveries(client);
      const hashes = hashDeliveryInputs(idempotencyKey, payload);
      keyHash = hashes.keyHash;
      const messageId = `<${keyHash}@ifc-prisma.invalid>`;
      mailOptions.messageId = messageId;

      const reservation = await beginEmailDelivery(
        client,
        keyHash,
        hashes.payloadHash,
        messageId
      );
      if (reservation.action === 'already_sent') return true;
      if (reservation.action !== 'send') return false;

      shouldCooldown = true;
      const result = await sendWithRetries(
        mailOptions,
        recipient,
        expectedRecipients,
        client,
        keyHash
      );
      await finishEmailDelivery(client, keyHash, result.status, result.error);
      return result.status === 'sent';
    } catch (error) {
      console.error(`[email] Unexpected send failure for ${recipient}:`, error);
      if (keyHash) {
        try {
          await finishEmailDelivery(client, keyHash, 'unknown', error);
        } catch (recordError) {
          console.error('[email] Could not persist the email delivery outcome:', recordError?.message || recordError);
        }
      }
      return false;
    } finally {
      // Keep sequential email loops from preparing the next message until the
      // previous SMTP attempt has had its cooldown.
      let releaseError;
      try {
        if (hasLock && shouldCooldown) await delay(EMAIL_COOLDOWN_MS);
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

module.exports = { sendEmail, runEmailIdempotencyCleanup };
