const { pool } = require('./db');

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return fallback; }
  }
  return value;
}

function mapAiInsightJob(row) {
  if (!row) return null;
  return {
    id: row.id,
    job_type: row.job_type,
    company_identifier: row.company_identifier,
    requested_by_email: row.requested_by_email,
    unit_id: row.unit_id,
    status: row.status,
    payload: parseJson(row.payload, {}),
    total: Number(row.total || 0),
    processed: Number(row.processed || 0),
    generated: Number(row.generated || 0),
    skipped_existing: Number(row.skipped_existing || 0),
    errors: parseJson(row.errors, []),
    current_form_id: row.current_form_id,
    current_control_number: row.current_control_number,
    message: row.message,
    dry_run: Boolean(row.dry_run),
    dry_run_text: row.dry_run_text,
    started_at: row.started_at,
    finished_at: row.finished_at,
    created_at: row.created_at,
  };
}

async function createAiInsightJob({
  id, jobType, companyIdentifier, requestedByEmail, unitId = null,
  payload = {}, total = 0, processed = 0, generated = 0,
  skippedExisting = 0, status = 'queued', message = null,
}) {
  const result = await pool.query(
    `INSERT INTO ai_insight_jobs (
       id, job_type, company_identifier, requested_by_email, unit_id,
       status, payload, total, processed, generated, skipped_existing,
       errors, message, created_at, updated_at
     ) VALUES ($1::uuid, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, '[]'::jsonb, $12, NOW(), NOW())
     RETURNING *`,
    [id, jobType, companyIdentifier, requestedByEmail, unitId, status,
      JSON.stringify(payload), total, processed, generated, skippedExisting, message]
  );
  return mapAiInsightJob(result.rows[0]);
}

async function getAiInsightJob(id) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''))) {
    return null;
  }
  const result = await pool.query('SELECT * FROM ai_insight_jobs WHERE id = $1::uuid', [id]);
  return mapAiInsightJob(result.rows[0]);
}

async function findActiveAiInsightJob({ jobType, companyIdentifier, requestedByEmail }) {
  const result = await pool.query(
    `SELECT * FROM ai_insight_jobs
     WHERE job_type = $1 AND company_identifier = $2 AND requested_by_email = $3
       AND status IN ('queued', 'running')
     ORDER BY created_at DESC LIMIT 1`,
    [jobType, companyIdentifier, requestedByEmail]
  );
  return mapAiInsightJob(result.rows[0]);
}

async function claimNextAiInsightJob(jobType) {
  const result = await pool.query(
    `WITH candidate AS (
       SELECT id FROM ai_insight_jobs
       WHERE job_type = $1 AND status = 'queued'
       ORDER BY created_at ASC
       FOR UPDATE SKIP LOCKED LIMIT 1
     )
     UPDATE ai_insight_jobs j
     SET status = 'running', started_at = COALESCE(j.started_at, NOW()),
         message = NULL, updated_at = NOW()
     FROM candidate c WHERE j.id = c.id
     RETURNING j.*`,
    [jobType]
  );
  return mapAiInsightJob(result.rows[0]);
}

async function saveAiInsightJob(job) {
  const result = await pool.query(
    `UPDATE ai_insight_jobs SET
       status = $2, payload = $3::jsonb, total = $4, processed = $5,
       generated = $6, skipped_existing = $7, errors = $8::jsonb,
       current_form_id = $9, current_control_number = $10,
       message = $11, dry_run = $12, dry_run_text = $13,
       started_at = COALESCE($14, started_at), finished_at = $15,
       updated_at = NOW()
     WHERE id = $1::uuid RETURNING *`,
    [job.id, job.status, JSON.stringify(job.payload || {}), job.total || 0,
      job.processed || 0, job.generated || 0, job.skipped_existing || 0,
      JSON.stringify(job.errors || []), job.current_form_id || null,
      job.current_control_number || null, job.message || null,
      Boolean(job.dry_run), job.dry_run_text || null,
      job.started_at || null, job.finished_at || null]
  );
  return mapAiInsightJob(result.rows[0]);
}

async function recoverInterruptedAiInsightJobs() {
  await pool.query(
    `UPDATE ai_insight_jobs SET status = 'queued', current_form_id = NULL,
       current_control_number = NULL,
       message = 'Resuming after backend restart.', updated_at = NOW()
     WHERE status = 'running'`
  );
}

module.exports = {
  claimNextAiInsightJob,
  createAiInsightJob,
  findActiveAiInsightJob,
  getAiInsightJob,
  mapAiInsightJob,
  recoverInterruptedAiInsightJobs,
  saveAiInsightJob,
};
