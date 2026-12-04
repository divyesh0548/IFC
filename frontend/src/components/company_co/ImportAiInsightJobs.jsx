import { useEffect, useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import LinearProgress from '@mui/material/LinearProgress'
import Typography from '@mui/material/Typography'
import { apiUrl } from '../../config/api'

const isJobActive = (job) => ['queued', 'pending', 'running'].includes(String(job?.status || '').toLowerCase())

function describeJob(job) {
  if (job.type === 'design_gap') {
    return {
      title: 'Design-gap insights',
      endpoint: `/api/company-co/ai-insights/design-gap/jobs/${encodeURIComponent(job.job_id)}`,
    }
  }
  return {
    title: 'Key + Manual automation-opportunity insights',
    endpoint: `/api/company-co/ai-insights/key-manual-summary/jobs/${encodeURIComponent(job.job_id)}`,
  }
}

export default function ImportAiInsightJobs({ designGapJob, keyManualJob }) {
  const [jobs, setJobs] = useState([])
  const [statusError, setStatusError] = useState('')
  const designGapJobId = designGapJob?.job_id || ''
  const keyManualJobId = keyManualJob?.job_id || ''

  useEffect(() => {
    const initialJobs = [
      designGapJob ? { ...designGapJob, type: 'design_gap' } : null,
      keyManualJob ? { ...keyManualJob, type: 'key_manual' } : null,
    ].filter(Boolean)
    setJobs(initialJobs)
    setStatusError('')

    let cancelled = false
    let timer
    const poll = async () => {
      const activeJobs = initialJobs.filter((job) => job.job_id && isJobActive(job))
      if (activeJobs.length === 0) return
      let shouldContinuePolling = true
      try {
        const updatedJobs = await Promise.all(activeJobs.map(async (job) => {
          const { endpoint } = describeJob(job)
          const response = await fetch(apiUrl(endpoint), { credentials: 'include' })
          const data = await response.json()
          if (response.status === 404) {
            return {
              ...job,
              status: 'failed',
              message: 'Job status is unavailable. The backend may have restarted before it finished.',
            }
          }
          if (!response.ok || !data?.success) throw new Error(data?.message || 'Could not load AI job status.')
          return { ...job, ...data.data, type: job.type }
        }))
        if (cancelled) return
        shouldContinuePolling = updatedJobs.some(isJobActive)
        setJobs((current) => current.map((job) => (
          updatedJobs.find((updated) => updated.job_id === job.job_id) || job
        )))
        setStatusError('')
      } catch (error) {
        if (!cancelled) setStatusError(error.message || 'Could not load AI job status.')
      } finally {
        if (!cancelled && shouldContinuePolling) {
          timer = window.setTimeout(poll, 3000)
        }
      }
    }
    poll()

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [designGapJobId, keyManualJobId])

  if (jobs.length === 0) return null

  return (
    <Box sx={{ display: 'grid', gap: 1, my: 2 }}>
      {jobs.map((job) => {
        const { title } = describeJob(job)
        const active = Boolean(job.job_id && isJobActive(job))
        const severity = job.status === 'failed' || (job.error_count > 0 && !active) ? 'warning' : 'info'
        const progress = job.total > 0 ? Math.min(100, Math.round((job.processed / job.total) * 100)) : 0
        return (
          <Alert key={`${job.type}-${job.job_id || 'none'}`} severity={severity}>
            <Typography variant="body2" fontWeight={700}>{title}</Typography>
            <Typography variant="body2">
              {active
                ? `${job.status === 'queued' || job.status === 'pending' ? 'Queued' : 'Processing'}: ${job.processed || 0} / ${job.total || 0}`
                : job.message || (job.total === 0 ? 'No eligible controls were found.' : 'Job finished.')}
              {job.skipped_existing ? ` Skipped existing: ${job.skipped_existing}.` : ''}
              {job.error_count ? ` Errors: ${job.error_count}.` : ''}
            </Typography>
            {active ? <LinearProgress variant="determinate" value={progress} sx={{ mt: 1, minWidth: 240 }} /> : null}
            {job.errors?.length > 0 ? (
              <Typography variant="caption" component="div" sx={{ mt: 0.5 }}>
                {job.errors.slice(0, 3).map((item) => item.control_number || item.form_id).filter(Boolean).join(', ')}
                {job.errors.length > 3 ? ' …' : ''}
              </Typography>
            ) : null}
          </Alert>
        )
      })}
      {statusError ? <Alert severity="warning">{statusError}</Alert> : null}
    </Box>
  )
}
