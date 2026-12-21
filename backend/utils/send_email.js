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

function classifySmtpFailure(error, scheduled) {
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

  // Nodemailer also labels socket failures while awaiting final acceptance as CONN.
  if (scheduled && command === 'CONN') {
    if (PRE_CONNECTION_FAILURES.has(code) || code === 'EDNS'
      || ['Connection timeout', 'Greeting never received'].includes(error.message)) return 'retryable';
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

async function beginEmailDelivery(client, keyHash, payloadHash, messageId, scheduled) {
  const result = await client.query(
    `
      SELECT payload_hash, status
      FROM email_send_idempotency
      WHERE idempotency_key = $1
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
        VALUES ($1, $2, $4, $3, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
      `,
      [keyHash, payloadHash, messageId, scheduled ? 'reserved' : 'sending']
    );
    return { action: 'send' };
  }

  // The send lock spans the whole attempt. A dispatch still open here lost its
  // worker before recording the SMTP result. Only reconciliation can resolve it.
  if (existing.status === 'dispatching' || (scheduled && ['sending', 'unknown'].includes(existing.status))) {
    await finishEmailDelivery(client, keyHash, 'needs_review', new Error('Previous SMTP outcome unconfirmed'));
    console.error(`[email] Check SMTP delivery before retrying ${messageId}.`);
    return { action: 'stop' };
  }
  if (existing.status === 'needs_review') return { action: 'stop' };
  if (existing.status === 'acknowledged') return { action: 'already_sent' };
  if (existing.status === 'accepted') return { action: scheduled ? 'acknowledge' : 'already_sent' };
  if (scheduled && existing.status === 'sent') {
    // A previous backend may have recorded SMTP success before the job update.
    await finishEmailDelivery(client, keyHash, 'accepted');
    return { action: 'acknowledge' };
  }
  if (existing.payload_hash !== payloadHash && !(scheduled && existing.status === 'failed')) {
    console.error(`[email] Idempotency key reused with a different email payload (${keyHash}).`);
    return { action: 'stop' };
  }
  if (existing.status === 'sent') return { action: 'already_sent' };
  if (existing.status === 'sending') {
    await finishEmailDelivery(client, keyHash, 'unknown', new Error('Previous send ended before its outcome was recorded'));
    return { action: 'stop' };
  }
  if (existing.status !== 'failed' && existing.status !== 'reserved') return { action: 'stop' };

  await client.query(
    `
      UPDATE email_send_idempotency
      SET status = $3, payload_hash = $4,
          message_id = $2,
          last_error = NULL,
          updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = $1
    `,
    [keyHash, messageId, scheduled ? 'reserved' : 'sending', payloadHash]
  );
  return { action: 'send' };
}

async function cleanupExpiredEmailDeliveries(client) {
  await client.query(
    `
      DELETE FROM email_send_idempotency
      WHERE status IN ('sent', 'failed', 'unknown', 'sending', 'reserved', 'acknowledged')
        AND updated_at < CURRENT_TIMESTAMP - ($1::text || ' minutes')::interval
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

async function recordEmailAttempt(client, keyHash, scheduled) {
  const attempt = await client.query(
    `
      UPDATE email_send_idempotency
      SET attempt_count = attempt_count + 1, status = $2,
          updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = $1 AND status IN ('sending', 'reserved', 'dispatching')
    `,
    [keyHash, scheduled ? 'dispatching' : 'sending']
  );
  if (attempt.rowCount === 0) throw new Error('Email reservation lost');
}

async function finishEmailDelivery(client, keyHash, status, error = null) {
  await client.query(
    `
      UPDATE email_send_idempotency
      SET status = $2::varchar,
          last_error = $3,
          sent_at = CASE WHEN $2::varchar IN ('sent', 'accepted') THEN COALESCE(sent_at, CURRENT_TIMESTAMP) ELSE sent_at END,
          updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = $1
    `,
    [keyHash, status, error ? String(error.message || error).slice(0, 2000) : null]
  );
}

// Persist acceptance before this transaction. If any statement fails the next
// job can retry only the database work, even after the normal cleanup window.
async function acknowledgeDelivery(client, keyHash, options) {
  const keys = options.deliveryGroup
    ? [...new Set(options.deliveryGroup.map(key => hashDeliveryInputs(key, null).keyHash))]
    : [keyHash];
  if (!keys.includes(keyHash)) throw new Error('Missing delivery key in group');
  await client.query('BEGIN');
  try {
    const result = await client.query(`
      UPDATE email_send_idempotency
      SET status = 'acknowledged', updated_at = CURRENT_TIMESTAMP
      WHERE idempotency_key = ANY($1::varchar[]) AND status = 'accepted'
    `, [keys]);
    if (result.rowCount === 0) throw new Error('Accepted delivery is missing');
    if (result.rowCount !== keys.length) {
      // User queries stay pending until every site admin has accepted mail.
      await client.query('ROLLBACK');
      return;
    }
    await options.onDelivered(client);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

async function sendWithRetries(mailOptions, recipient, expectedRecipients, client, keyHash, scheduled) {
  for (let attempt = 1; attempt <= SMTP_RETRIES + 1; attempt += 1) {
    let transporter;
    let smtpAttemptStarted = false;
    let retryDelay = 0;
    try {
      await recordEmailAttempt(client, keyHash, scheduled);
      transporter = nodemailer.createTransport(getSmtpConfig());
      smtpAttemptStarted = true;
      const info = await transporter.sendMail(mailOptions);
      if (scheduled && !Array.isArray(info?.accepted)) {
        return { status: 'unknown', error: new Error('Missing SMTP acceptance details') };
      }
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
      const failureClass = smtpAttemptStarted ? classifySmtpFailure(error, scheduled) : 'failed';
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
 * can resume after restart. Scheduled jobs supply onDelivered(tx) to commit
 * their source update with the acknowledgement. A deliveryGroup lists all
 * recipient keys that must succeed before that update can run.
 * @param {string} to
 * @param {string} subject
 * @param {string} text
 * @param {{ cc?: string[] | string, idempotencyKey?: string, onDelivered?: Function, deliveryGroup?: string[], legacyKey?: string }} [options]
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
  const scheduled = typeof options.onDelivered === 'function';
  if (scheduled && !idempotencyKey) throw new Error('Scheduled delivery requires an event key');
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
    try {
      await client.query('SELECT pg_advisory_lock($1)', [EMAIL_SEND_ADVISORY_LOCK_KEY]);
      hasLock = true;

      await cleanupExpiredEmailDeliveries(client);
      const hashes = hashDeliveryInputs(idempotencyKey, payload);
      const keyHash = hashes.keyHash;
      if (options.legacyKey && options.legacyKey !== idempotencyKey) {
        // Preserve recent receipts created with the old timestamp-based keys.
        await client.query(`UPDATE email_send_idempotency SET idempotency_key = $1
          WHERE idempotency_key = $2 AND NOT EXISTS (
            SELECT 1 FROM email_send_idempotency WHERE idempotency_key = $1
          )`, [keyHash, hashDeliveryInputs(options.legacyKey, null).keyHash]);
      }
      const messageId = `<${keyHash}@ifc-prisma.invalid>`;
      mailOptions.messageId = messageId;

      const reservation = await beginEmailDelivery(
        client,
        keyHash,
        hashes.payloadHash,
        messageId,
        scheduled
      );
      if (reservation.action === 'already_sent') return true;
      if (reservation.action === 'stop') return false;
      if (reservation.action === 'send') {
        shouldCooldown = true;
        const result = await sendWithRetries(mailOptions, recipient, expectedRecipients, client, keyHash, scheduled);
        let status = result.status;
        if (scheduled && status === 'sent') status = 'accepted';
        if (scheduled && status === 'unknown') {
          status = 'needs_review';
          console.error(`[email] SMTP outcome requires review for ${messageId}`, result.error?.message);
        }
        await finishEmailDelivery(client, keyHash, status, result.error);
        if (result.status !== 'sent') return false;
      }
      if (scheduled) await acknowledgeDelivery(client, keyHash, options);
      return true;
    } catch (error) {
      // Never downgrade a durable acceptance on a failed acknowledgement or
      // ambiguous COMMIT. A lost SMTP outcome stays protected as dispatching.
      console.error(`[email] Delivery or database update failed for ${recipient} (${mailOptions.messageId}):`, error);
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
