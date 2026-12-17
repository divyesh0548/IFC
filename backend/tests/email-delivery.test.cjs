const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../utils/send_email.js'), 'utf8');
const jobRunnerSource = fs.readFileSync(path.join(__dirname, '../utils/email_job_runner.js'), 'utf8');

function loadSender(sendMail) {
  const events = [];
  const transportConfigs = [];
  const delays = [];
  let activeSends = 0;
  let maximumConcurrentSends = 0;
  let lockAcquisitions = 0;
  let lockReleases = 0;
  const client = {
    async query(sql) {
      if (sql.includes('pg_advisory_lock(')) lockAcquisitions += 1;
      if (sql.includes('pg_advisory_unlock(')) lockReleases += 1;
      return { rows: [] };
    },
    release() {},
  };
  const nodemailer = {
    createTransport(config) {
      transportConfigs.push(config);
      return {
        async sendMail(mailOptions) {
          activeSends += 1;
          maximumConcurrentSends = Math.max(maximumConcurrentSends, activeSends);
          events.push(`start:${mailOptions.to}`);
          try {
            await sendMail(mailOptions);
          } finally {
            events.push(`end:${mailOptions.to}`);
            activeSends -= 1;
          }
        },
        close() {},
      };
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module,
    require(name) {
      if (name === 'nodemailer') return nodemailer;
      if (name === './db') return { pool: { connect: async () => client } };
      throw new Error(`Unexpected require: ${name}`);
    },
    process: { env: { SMTP_USER: 'sender@example.test', SMTP_PASS: 'secret', SMTP_PORT: '465' } },
    console: { error() {}, warn() {} },
    setTimeout(callback, milliseconds) {
      delays.push(milliseconds);
      callback();
      return 1;
    },
  });

  return {
    sendEmail: module.exports.sendEmail,
    events,
    delays,
    transportConfigs,
    get maximumConcurrentSends() { return maximumConcurrentSends; },
    get lockAcquisitions() { return lockAcquisitions; },
    get lockReleases() { return lockReleases; },
  };
}

test('SMTP delivery retries three times and applies the five-second cooldown', async () => {
  let attempts = 0;
  const sender = loadSender(async () => {
    attempts += 1;
    if (attempts < 4) {
      const error = new Error('temporary SMTP failure');
      error.code = 'ECONNRESET';
      error.command = 'CONN';
      throw error;
    }
  });

  const sent = await sender.sendEmail('person@example.test', 'Subject', 'Body');

  assert.equal(sent, true);
  assert.equal(attempts, 4, 'initial attempt plus three retries');
  assert.deepEqual(sender.delays, [1000, 2000, 4000, 5000]);
  assert.equal(sender.transportConfigs[0].secure, true, 'implicit TLS is enabled for SMTP port 465');
  assert.equal('tls' in sender.transportConfigs[0], false, 'default certificate validation remains enabled');
  assert.equal(sender.lockAcquisitions, 1);
  assert.equal(sender.lockReleases, 1);
});

test('concurrent callers are delivered one at a time in FIFO order', async () => {
  const sender = loadSender(async () => {});

  const results = await Promise.all([
    sender.sendEmail('first@example.test', 'First', 'Body'),
    sender.sendEmail('second@example.test', 'Second', 'Body'),
  ]);

  assert.deepEqual(results, [true, true]);
  assert.deepEqual(sender.events, [
    'start:first@example.test', 'end:first@example.test',
    'start:second@example.test', 'end:second@example.test',
  ]);
  assert.equal(sender.maximumConcurrentSends, 1);
  assert.deepEqual(sender.delays, [5000, 5000]);
  assert.equal(sender.lockAcquisitions, 2);
  assert.equal(sender.lockReleases, 2);
});

test('shared RACM email details include a populated financial year', () => {
  const { buildRacmDetailsSection } = require('../utils/racm_email_details');
  const body = buildRacmDetailsSection({ business_process: 'Purchase to Pay', financial_year: '2026-27' });

  assert.match(body, /- Financial Year: 2026-27/);
  assert.doesNotMatch(body, /Financial Year: N\/A/);
});

test('scheduled email jobs run sequentially and duplicate queued runs are coalesced', async () => {
  const events = [];
  const client = {
    async query(sql) {
      if (sql.includes('pg_try_advisory_lock')) return { rows: [{ locked: true }] };
      return { rows: [] };
    },
    release() {},
  };
  const module = { exports: {} };
  vm.runInNewContext(jobRunnerSource, {
    module,
    require(name) {
      if (name === './db') return { pool: { connect: async () => client } };
      throw new Error(`Unexpected require: ${name}`);
    },
    console: { info() {}, error() {} },
  });

  const { runExclusiveEmailJob } = module.exports;
  const first = runExclusiveEmailJob('first job', async () => {
    events.push('first:start');
    await Promise.resolve();
    events.push('first:end');
  });
  const second = runExclusiveEmailJob('second job', async () => {
    events.push('second:start');
    events.push('second:end');
  });
  const duplicate = await runExclusiveEmailJob('first job', async () => events.push('duplicate'));

  await Promise.all([first, second]);

  assert.equal(duplicate.skipped, true);
  assert.deepEqual(events, ['first:start', 'first:end', 'second:start', 'second:end']);
});

test('decision email recipient prefers a valid coordinator and falls back to process owner', () => {
  const approverSource = fs.readFileSync(path.join(__dirname, '../controllers/approver/approver.js'), 'utf8');
  const start = approverSource.indexOf('function resolveRacmDecisionRecipientEmail(');
  const end = approverSource.indexOf('\nasync function notifyProcessOwnerRacmDecision', start);
  const resolveRecipient = vm.runInNewContext(
    `${approverSource.slice(start, end)}\nresolveRacmDecisionRecipientEmail`,
    { isCoordinatorAssignedRacm: (form) => Boolean(form?.assigned_to_coordinator) }
  );

  assert.equal(
    resolveRecipient('owner@example.test', { assigned_to_coordinator: true, coordinator_assigned_by: 'coordinator@example.test' }),
    'coordinator@example.test'
  );
  assert.equal(
    resolveRecipient('owner@example.test', { assigned_to_coordinator: true, coordinator_assigned_by: 'invalid-address' }),
    'owner@example.test'
  );
  assert.equal(
    resolveRecipient('owner@example.test', { assigned_to_coordinator: false }),
    'owner@example.test'
  );
});
