const { pool } = require('./db');

// Shared across the email scheduler's job types and all backend replicas that
// connect to the same PostgreSQL database.
const EMAIL_JOB_ADVISORY_LOCK_KEY = 9043399;

let jobQueue = Promise.resolve();
const queuedOrRunningJobs = new Set();

async function executeWithDatabaseLock(jobName, job) {
  const client = await pool.connect();
  let hasLock = false;

  try {
    const lockResult = await client.query(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [EMAIL_JOB_ADVISORY_LOCK_KEY]
    );
    hasLock = lockResult.rows[0]?.locked === true;
    if (!hasLock) {
      console.info(`[${jobName}] skipped because another backend instance is running an email job.`);
      return { skipped: true };
    }

    console.info(`[${jobName}] started.`);
    return await job();
  } finally {
    let releaseError;
    if (hasLock) {
      try {
        await client.query('SELECT pg_advisory_unlock($1)', [EMAIL_JOB_ADVISORY_LOCK_KEY]);
      } catch (error) {
        console.error(`[${jobName}] could not release the shared email-job lock:`, error?.message || error);
        releaseError = error;
      }
    }
    client.release(releaseError);
  }
}

/**
 * Queue scheduled email jobs in FIFO order and hold one PostgreSQL advisory
 * lock for the full job, preventing overlap both within and across instances.
 */
function runExclusiveEmailJob(jobName, job) {
  if (queuedOrRunningJobs.has(jobName)) {
    return Promise.resolve({ skipped: true, reason: 'already queued or running' });
  }
  queuedOrRunningJobs.add(jobName);

  const execution = jobQueue.then(() => executeWithDatabaseLock(jobName, job));
  const settledExecution = execution.finally(() => queuedOrRunningJobs.delete(jobName));
  jobQueue = settledExecution.then(() => undefined, () => undefined);
  return settledExecution;
}

module.exports = { runExclusiveEmailJob };
