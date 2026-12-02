import React, { useEffect, useState } from 'react'
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Box from '@mui/material/Box'
import FormControl from '@mui/material/FormControl'
import InputLabel from '@mui/material/InputLabel'
import MenuItem from '@mui/material/MenuItem'
import Select from '@mui/material/Select'
import CircularProgress from '@mui/material/CircularProgress'
import { apiUrl } from '../../config/api'

const number = (value) => Number(value || 0)
const percent = (value, total) => String(total ? Math.round((number(value) / total) * 100) : 0)
const safeText = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char])

function buildReplacements(data) {
  const totals = data.totals || {}
  const controls = number(totals.total_controls)
  const classified = number(totals.automated_count) + number(totals.manual_count) + number(totals.semi_automated_count)
  const processes = Array.isArray(data.processes) ? data.processes : []
  const replacements = {
    COMPANY_NAME: data.companyName,
    FINANCIAL_YEAR: data.financialYear,
    TOTAL_CONTROLS: controls,
    UNIQUE_BUSINESS_PROCESS_COUNT: processes.length,
    PROCESS_COUNT: processes.length,
    KEY_CLASSIFIED_COUNT: number(totals.key_count) + number(totals.non_key_count),
    NATURE_CLASSIFIED_COUNT: number(totals.preventive_count) + number(totals.detective_count) + number(totals.corrective_count),
    CONTROL_TYPE_CLASSIFIED_COUNT: classified,
    PREVENTIVE_COUNT: number(totals.preventive_count),
    PREVENTIVE_PERCENT: percent(totals.preventive_count, controls),
    DETECTIVE_COUNT: number(totals.detective_count),
    DETECTIVE_PERCENT: percent(totals.detective_count, controls),
    CORRECTIVE_COUNT: number(totals.corrective_count),
    CORRECTIVE_PERCENT: percent(totals.corrective_count, controls),
    CLASSIFIED_COUNT: classified,
    AUTOMATED_COUNT: number(totals.automated_count),
    AUTOMATED_PERCENT: percent(totals.automated_count, classified),
    MANUAL_COUNT: number(totals.manual_count),
    MANUAL_PERCENT: percent(totals.manual_count, classified),
    SEMI_AUTOMATED_COUNT: number(totals.semi_automated_count),
    SEMI_AUTOMATED_PERCENT: percent(totals.semi_automated_count, classified),
    KEY_CONTROL_COUNT: number(totals.key_count),
    KEY_CONTROL_PERCENT: percent(totals.key_count, number(totals.key_count) + number(totals.non_key_count)),
    NON_KEY_CONTROL_COUNT: number(totals.non_key_count),
    NON_KEY_CONTROL_PERCENT: percent(totals.non_key_count, number(totals.key_count) + number(totals.non_key_count)),
    EFFECTIVE_COUNT: number(totals.effective_count),
    EFFECTIVE_PERCENT: percent(totals.effective_count, controls),
    DEVIATION_COUNT: number(totals.deviation_count),
    DEVIATION_PROCESS_COUNT: processes.filter((process) => number(process.deviation_count) > 0).length,
    INEFFECTIVE_COUNT: number(totals.ineffective_count),
    TOTAL_INEFFECTIVE_COUNT: number(totals.ineffective_count),
    INEFFECTIVE_PROCESSES: processes.filter((process) => number(process.ineffective_count) > 0).length,
    HIGH_CONTROL_COUNT: number(totals.high_count),
    MEDIUM_CONTROL_COUNT: number(totals.medium_count),
    LOW_CONTROL_COUNT: number(totals.low_count),
    HIGH_PERCENT: percent(totals.high_count, controls),
    MEDIUM_PERCENT: percent(totals.medium_count, controls),
    LOW_PERCENT: percent(totals.low_count, controls),
  }
  for (const risk of ['HIGH', 'MEDIUM', 'LOW']) {
    for (const outcome of ['EFFECTIVE', 'DEVIATION', 'INEFFECTIVE']) {
      replacements[`${risk}_${outcome}_COUNT`] = number(totals[`${risk.toLowerCase()}_${outcome.toLowerCase()}_count`])
    }
  }
  processes.slice(0, 10).forEach((process, index) => {
    const n = index + 1
    replacements[`BUSINESS_PROCESS_${n}`] = process.business_process
    replacements[`BP${n}_COUNT`] = number(process.total_count)
    replacements[`BP${n}_RESULT`] = `${number(process.effective_count)} effective · ${number(process.deviation_count)} deviation · ${number(process.ineffective_count)} ineffective`
  })
  for (let n = processes.length + 1; n <= 10; n += 1) {
    replacements[`BUSINESS_PROCESS_${n}`] = ''
    replacements[`BP${n}_COUNT`] = 0
    replacements[`BP${n}_RESULT`] = ''
  }
  // Preserve the template's fixed COSO values of 17 principles and 5 components.
  replacements.BP2_COUNT = replacements.BP2_COUNT ?? 0
  return Object.fromEntries(Object.entries(replacements).map(([key, value]) => [key, safeText(value)]))
}

function fillPresentation(arrayBuffer, data) {
  const files = unzipSync(new Uint8Array(arrayBuffer))
  const replacements = buildReplacements(data)
  const processCount = Array.isArray(data.processes) ? Math.min(data.processes.length, 10) : 0
  Object.keys(files).forEach((path) => {
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(path)) return
    let xml = strFromU8(files[path])
    if (path === 'ppt/slides/slide3.xml') {
      const firstRowY = 1828800
      const rowStep = 429768
      const totalRuleY = firstRowY + Math.min(processCount, 8) * rowStep + 73152
      const totalLabelY = totalRuleY + 73152
      xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
        const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
        const rowMatch = name.match(/^Fn (\d+) (?:Name|Track|Bar|Value)$/)
        if (rowMatch && Number(rowMatch[1]) > Math.min(processCount, 8)) return ''
        const nextY = name === 'Total Rule' ? totalRuleY : (name === 'Total Label' || name === 'Total Value' ? totalLabelY : null)
        return nextY === null ? shape : shape.replace(/(<a:off\b[^>]*\by=")[0-9]+("[^>]*\/?\s*>)/, `$1${nextY}$2`)
      })
    }
    if (path === 'ppt/slides/slide5.xml') {
      const processCards = ['Purchase', 'Production', 'Inventory', 'Sales', 'Capex', 'Treasury', 'Taxation', 'FSCP', 'HR', 'ITGC']
      const cardNumberByShape = new Map(processCards.flatMap((card, index) => [
        [`Process ${card}`, index + 1],
        [`Process ${card} Name`, index + 1],
        [`Process ${card} Status`, index + 1],
      ]))
      xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (shape) => {
        const name = shape.match(/<p:cNvPr\b[^>]*\bname="([^"]+)"/)?.[1] || ''
        const cardNumber = cardNumberByShape.get(name)
        return cardNumber && cardNumber > processCount ? '' : shape
      })
    }
    xml = xml.replace(/\{\{([A-Z0-9_]+)\}\}/g, (placeholder, key) => replacements[key] ?? '')
    files[path] = strToU8(xml)
  })
  return zipSync(files, { level: 6 })
}

export default function PptxReportExport({ templateUrl, disabled = false }) {
  const [years, setYears] = useState([])
  const [year, setYear] = useState('')
  const [loadingYears, setLoadingYears] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    setLoadingYears(true)
    fetch(apiUrl('/api/company-co/ifc-report/pptx-data'), { credentials: 'include' })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok || !result?.success) throw new Error(result?.message || 'Could not load financial years')
        const available = result.data?.financialYears || []
        if (!active) return
        setYears(available)
        setYear(available[0] || '')
      })
      .catch((err) => { if (active) setError(err.message || 'Could not load financial years') })
      .finally(() => { if (active) setLoadingYears(false) })
    return () => { active = false }
  }, [])

  const generate = async () => {
    if (!year) return
    setGenerating(true)
    setError('')
    try {
      const query = new URLSearchParams({ financial_year: year })
      const dataResponse = await fetch(apiUrl(`/api/company-co/ifc-report/pptx-data?${query}`), { credentials: 'include' })
      const result = await dataResponse.json()
      if (!dataResponse.ok || !result?.success) throw new Error(result?.message || 'Could not load report data')
      const templateResponse = await fetch(templateUrl)
      if (!templateResponse.ok) throw new Error('Could not load the PowerPoint template')
      const file = fillPresentation(await templateResponse.arrayBuffer(), result.data)
      const blob = new Blob([file], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `IFC_Report_${String(result.data.companyName || 'Company').replace(/[^a-z0-9_-]+/gi, '_')}_${String(year).replace(/[^a-z0-9_-]+/gi, '_')}.pptx`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (err) {
      setError(err.message || 'Could not generate the PowerPoint report')
    } finally {
      setGenerating(false)
    }
  }

  return <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
    <FormControl size="small" sx={{ minWidth: 180 }} disabled={disabled || loadingYears || generating || years.length === 0}>
      <InputLabel id="pptx-financial-year-label">Financial year *</InputLabel>
      <Select labelId="pptx-financial-year-label" value={year} label="Financial year *" onChange={(event) => setYear(event.target.value)}>
        {years.map((value) => <MenuItem value={value} key={value}>{value}</MenuItem>)}
      </Select>
    </FormControl>
    <Button variant="contained" disabled={disabled || !year || loadingYears || generating} onClick={generate}>
      {loadingYears || generating ? <><CircularProgress size={18} sx={{ mr: 1 }} />{generating ? 'Generating…' : 'Loading years…'}</> : 'Export PPTX Report'}
    </Button>
    {error ? <Alert severity="error" sx={{ width: '100%', py: 0 }}>{error}</Alert> : null}
    {!error && !loadingYears && years.length === 0 ? <Alert severity="info" sx={{ width: '100%', py: 0 }}>No financial years are available for this company.</Alert> : null}
  </Box>
}
