import { useEffect, useState } from 'react'
import Accordion from '@mui/material/Accordion'
import AccordionDetails from '@mui/material/AccordionDetails'
import AccordionSummary from '@mui/material/AccordionSummary'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import Alert from '@mui/material/Alert'
import { Link } from 'react-router-dom'
import { apiUrl } from '../../config/api'

export default function AutomaticAiInsightsOption({
  riskValue,
  onRiskChange,
  designGapValue,
  onDesignGapChange,
  keyManualValue,
  onKeyManualChange,
  disabled = false,
}) {
  const [availability, setAvailability] = useState({ risk: false, designGap: false, keyManual: false })

  useEffect(() => {
    let cancelled = false
    let timer
    let controller
    const checkAvailability = async () => {
      controller = new AbortController()
      const timeout = window.setTimeout(() => controller.abort(), 20000)
      const endpoints = [
        ['risk', '/api/company-co/risk-analysis/availability'],
        ['designGap', '/api/company-co/ai-insights/design-gap/availability'],
        ['keyManual', '/api/company-co/ai-insights/key-manual-summary/availability'],
      ]
      try {
        const results = await Promise.all(endpoints.map(async ([key, endpoint]) => {
          try {
            const response = await fetch(apiUrl(endpoint), {
              credentials: 'include',
              signal: controller.signal,
            })
            const data = await response.json()
            return [key, Boolean(response.ok && data?.success && data?.data?.reachable)]
          } catch {
            return [key, false]
          }
        }))
        if (cancelled) return
        const nextAvailability = Object.fromEntries(results)
        setAvailability(nextAvailability)
        if (!nextAvailability.risk) onRiskChange(false)
        if (!nextAvailability.designGap) onDesignGapChange(false)
        if (!nextAvailability.keyManual) onKeyManualChange(false)
      } finally {
        window.clearTimeout(timeout)
        if (!cancelled) timer = window.setTimeout(checkAvailability, 30000)
      }
    }
    checkAvailability()

    return () => {
      cancelled = true
      controller?.abort()
      window.clearTimeout(timer)
    }
  }, [onRiskChange, onDesignGapChange, onKeyManualChange])

  if (!availability.risk && !availability.designGap && !availability.keyManual) return null

  return (
    <Accordion
      disableGutters
      elevation={0}
      sx={{ my: 2, border: '1px solid', borderColor: 'divider', borderRadius: '8px !important', '&:before': { display: 'none' } }}
    >
      <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />}>
        <Typography variant="body2" fontWeight={600}>
          Automatic AI insights after import · {riskValue || designGapValue || keyManualValue ? 'Enabled' : 'Off'}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          <Alert severity="info" sx={{ mb: 1, width: '100%' }}>
            AI-generated insights use paid services and may incur charges. Select only the analyses you need.
          </Alert>
          {availability.risk ? (
            <FormControlLabel
              disabled={disabled}
              control={<Checkbox checked={Boolean(riskValue)} onChange={(event) => onRiskChange(event.target.checked)} />}
              label="Generate the concise risk list and overall missing risks"
            />
          ) : null}
          {availability.designGap ? (
            <FormControlLabel
              disabled={disabled}
              control={<Checkbox checked={Boolean(designGapValue)} onChange={(event) => onDesignGapChange(event.target.checked)} />}
              label="Generate design-gap insights for imported controls"
            />
          ) : null}
          {availability.keyManual ? (
            <FormControlLabel
              disabled={disabled}
              control={<Checkbox checked={Boolean(keyManualValue)} onChange={(event) => onKeyManualChange(event.target.checked)} />}
              label="Generate automation-opportunity insights for configured Key + Manual controls"
            />
          ) : null}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Selected jobs start after a successful import and run in the background. Key + Manual analysis uses the configured classification values; other controls are skipped.
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 0.75 }}>
            {availability.risk ? (
              <Button component={Link} to="/company-co/risk-analysis" target="_blank" rel="noopener" size="small">
                View Risk Analysis
              </Button>
            ) : null}
            {availability.designGap ? (
              <Button component={Link} to="/company-co/ai-insights" target="_blank" rel="noopener" size="small">
                View Design Gap Analysis
              </Button>
            ) : null}
            {availability.keyManual ? (
              <Button component={Link} to="/company-co/key-manual-ai-insights" target="_blank" rel="noopener" size="small">
                View Automation Opportunities (Key + Manual)
              </Button>
            ) : null}
          </Box>
        </Box>
      </AccordionDetails>
    </Accordion>
  )
}
