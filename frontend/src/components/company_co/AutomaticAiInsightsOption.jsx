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
import { Link } from 'react-router-dom'
import { apiUrl } from '../../config/api'

export default function AutomaticAiInsightsOption({
  designGapValue,
  onDesignGapChange,
  keyManualValue,
  onKeyManualChange,
  disabled = false,
}) {
  const [available, setAvailable] = useState(false)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 20000)

    Promise.all([
      fetch(apiUrl('/api/company-co/ai-insights/design-gap/availability'), {
        credentials: 'include',
        signal: controller.signal,
      }),
      fetch(apiUrl('/api/company-co/ai-insights/key-manual-summary/availability'), {
        credentials: 'include',
        signal: controller.signal,
      }),
    ])
      .then(async ([designGapResponse, keyManualResponse]) => {
        const [designGapData, keyManualData] = await Promise.all([
          designGapResponse.json(),
          keyManualResponse.json(),
        ])
        if (cancelled) return
        const reachable = Boolean(
          designGapResponse.ok && keyManualResponse.ok &&
          designGapData?.success && keyManualData?.success &&
          designGapData?.data?.reachable && keyManualData?.data?.reachable
        )
        setAvailable(reachable)
        if (!reachable) {
          onDesignGapChange(false)
          onKeyManualChange(false)
        }
      })
      .catch(() => {
        if (cancelled) return
        setAvailable(false)
        onDesignGapChange(false)
        onKeyManualChange(false)
      })
      .finally(() => window.clearTimeout(timeout))

    return () => {
      cancelled = true
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [onDesignGapChange, onKeyManualChange])

  if (!available) return null

  return (
    <Accordion
      disableGutters
      elevation={0}
      sx={{ my: 2, border: '1px solid', borderColor: 'divider', borderRadius: '8px !important', '&:before': { display: 'none' } }}
    >
      <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />}>
        <Typography variant="body2" fontWeight={600}>
          Automatic AI insights after import · {designGapValue || keyManualValue ? 'Enabled' : 'Off'}
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start' }}>
          <FormControlLabel
            disabled={disabled}
            control={(
              <Checkbox
                checked={designGapValue}
                onChange={(event) => onDesignGapChange(event.target.checked)}
              />
            )}
            label="Generate design-gap insights for imported controls"
          />
          <FormControlLabel
            disabled={disabled}
            control={(
              <Checkbox
                checked={keyManualValue}
                onChange={(event) => onKeyManualChange(event.target.checked)}
              />
            )}
            label="Generate automation-opportunity insights for configured Key + Manual controls"
          />
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            Enabled jobs start after a successful import and run in the background. The Key + Manual option uses the configured classification values; other controls are skipped.
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 0.75 }}>
            <Button component={Link} to="/company-co/ai-insights" target="_blank" rel="noopener" size="small">
              View Design Gap Analysis
            </Button>
            <Button component={Link} to="/company-co/key-manual-ai-insights" target="_blank" rel="noopener" size="small">
              View Key + Manual AI Insights
            </Button>
          </Box>
        </Box>
      </AccordionDetails>
    </Accordion>
  )
}
