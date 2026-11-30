import React, { useEffect, useState } from 'react'
import * as XLSX from 'xlsx-js-style'
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Typography,
} from '@mui/material'
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded'
import { toast } from 'react-hot-toast'
import { apiUrl } from '../../config/api'

function formatColumnLabel(value) {
  const words = String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
  return words.map((word) => {
    const upper = word.toUpperCase()
    if (['ID', 'IPE', 'RACM', 'UTC', 'FY'].includes(upper)) return upper
    return word.charAt(0).toUpperCase() + word.slice(1)
  }).join(' ')
}

function reserveHeader(label, usedHeaders, context = '') {
  const base = String(label || '').trim() || 'Custom Field'
  let candidate = base
  if (usedHeaders.has(candidate.toLowerCase()) && context) {
    candidate = `${base} (${context})`
  }
  let suffix = 2
  while (usedHeaders.has(candidate.toLowerCase())) {
    candidate = `${base} (${context || 'Custom Field'} ${suffix})`
    suffix += 1
  }
  usedHeaders.add(candidate.toLowerCase())
  return candidate
}

function buildExportRows(records, columns, customFields) {
  const usedHeaders = new Set()
  const sectionOrder = ['process_and_risk', 'assertions', 'control_details', 'design_implementation', 'others']
  const fixedSections = {
    company_name: 'process_and_risk', unit_name: 'process_and_risk', business_process: 'process_and_risk', financial_year: 'process_and_risk',
    area: 'process_and_risk', sub_process: 'process_and_risk', risk_description: 'process_and_risk', risk_heat: 'process_and_risk',
    control_relies_on_ipe: 'assertions', ipe_reference: 'assertions',
    control_design_procs: 'design_implementation', control_design_conclusion: 'design_implementation', design_deficiency_desc: 'design_implementation',
  }
  const fixedColumns = columns.map((column) => ({
    key: column.key,
    section: fixedSections[column.key] || 'control_details',
    header: reserveHeader(column.label || formatColumnLabel(column.key), usedHeaders),
  }))
  const dynamicColumns = customFields.map((field) => {
    const context = [field.unit_name, field.template_name].filter(Boolean).join(' - ')
    return {
      fieldId: String(field.field_id),
      section: field.section_key || 'others',
      header: reserveHeader(field.label || field.field_key, usedHeaders, context),
    }
  })
  const orderedColumns = [...fixedColumns, ...dynamicColumns].sort((a, b) => sectionOrder.indexOf(a.section) - sectionOrder.indexOf(b.section))

  const maxSampleDocs = Math.max(0, ...records.map((record) => (record.sample_document_links || []).length))
  const maxUserDocs = Math.max(0, ...records.map((record) => (record.user_document_links || []).length))
  const documentColumns = [
    ...Array.from({ length: maxSampleDocs }, (_, i) => ({ key: `sample_document_${i}`, header: `Sample Document ${i + 1}` })),
    ...Array.from({ length: maxUserDocs }, (_, i) => ({ key: `user_document_${i}`, header: `User Uploaded Document ${i + 1}` })),
  ]
  const orderedHeaders = orderedColumns.map((column) => column.header)
  const designStartIndex = orderedColumns.findIndex((column) => column.section === 'design_implementation')
  const insertionIndex = designStartIndex < 0 ? orderedHeaders.length : designStartIndex
  const headers = [...orderedHeaders.slice(0, insertionIndex), ...documentColumns.map((column) => column.header), ...orderedHeaders.slice(insertionIndex)]
  return {
    headers,
    yellowHeaders: [
      ...fixedColumns.filter((column) => column.section === 'design_implementation').map((column) => column.header),
      ...dynamicColumns.filter((column, index) => customFields[index]?.section_key === 'design_implementation').map((column) => column.header),
    ],
    rows: records.map((record) => {
      const row = {}
      for (const column of orderedColumns) {
        row[column.header] = column.fieldId
          ? (record.custom_values?.[column.fieldId] ?? '')
          : (record[column.key] ?? '')
      }
      for (const column of documentColumns) {
        const [kind, index] = column.key.startsWith('sample_') ? ['sample_document_links', Number(column.key.split('_').at(-1))] : ['user_document_links', Number(column.key.split('_').at(-1))]
        row[column.header] = record[kind]?.[index]?.name || ''
      }
      return row
    }),
  }
}

function getUnitKey(unit) {
  return JSON.stringify([unit.company_identifier || '', unit.unit_id || ''])
}

export default function RacmExportOptions({ endpoint, unitsEndpoint = `${endpoint}-units` }) {
  const [exporting, setExporting] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [units, setUnits] = useState([])
  const [unitsLoading, setUnitsLoading] = useState(false)
  const [unitsError, setUnitsError] = useState('')
  const [selectedUnitKey, setSelectedUnitKey] = useState('')
  const [financialYears, setFinancialYears] = useState([])
  const [businessProcesses, setBusinessProcesses] = useState([])
  const [financialYear, setFinancialYear] = useState('')
  const [businessProcess, setBusinessProcess] = useState('')

  useEffect(() => {
    if (!dialogOpen) return undefined

    let active = true
    setUnitsLoading(true)
    setUnitsError('')
    fetch(apiUrl(unitsEndpoint), {
      method: 'GET',
      credentials: 'include',
    })
      .then(async (response) => {
        const result = await response.json()
        if (!response.ok || !result?.success) {
          throw new Error(result?.message || 'Failed to load units')
        }
        setFinancialYears(result.data?.financialYears || [])
        setBusinessProcesses(result.data?.businessProcesses || [])
        return Array.isArray(result.data?.units) ? result.data.units : []
      })
      .then((availableUnits) => {
        if (!active) return
        setUnits(availableUnits)
        setSelectedUnitKey(availableUnits[0] ? getUnitKey(availableUnits[0]) : '')
      })
      .catch((error) => {
        if (!active) return
        console.error('RACM export units error:', error)
        setUnits([])
        setSelectedUnitKey('')
        setUnitsError(error.message || 'Failed to load units')
      })
      .finally(() => {
        if (active) setUnitsLoading(false)
      })

    return () => {
      active = false
    }
  }, [dialogOpen, unitsEndpoint])

  useEffect(() => {
    if (!dialogOpen || !selectedUnitKey) return
    const unit = units.find((item) => getUnitKey(item) === selectedUnitKey)
    if (!unit) return
    const params = new URLSearchParams({ unit_id: unit.unit_id })
    fetch(apiUrl(`${unitsEndpoint}?${params}`), { credentials: 'include' })
      .then((response) => response.json())
      .then((result) => {
        setFinancialYears(result.data?.financialYears || [])
        setBusinessProcesses(result.data?.businessProcesses || [])
        setFinancialYear('')
        setBusinessProcess('')
      }).catch(() => { setFinancialYears([]); setBusinessProcesses([]) })
  }, [dialogOpen, selectedUnitKey, units, unitsEndpoint])

  const handleExport = async () => {
    const selectedUnit = units.find((unit) => getUnitKey(unit) === selectedUnitKey)
    if (!selectedUnit || !financialYear) return

    setExporting(true)
    try {
      const params = new URLSearchParams({
        unit_id: selectedUnit.unit_id,
        financial_year: financialYear,
      })
      if (businessProcess) params.set('business_process', businessProcess)
      if (selectedUnit.company_identifier) {
        params.set('company_identifier', selectedUnit.company_identifier)
      }
      const query = `?${params.toString()}`
      const response = await fetch(apiUrl(`${endpoint}${query}`), {
        method: 'GET',
        credentials: 'include',
      })
      const result = await response.json()
      if (!response.ok || !result?.success) {
        throw new Error(result?.message || 'Failed to export RACMs')
      }

      const records = Array.isArray(result.data?.records) ? result.data.records : []
      const columns = Array.isArray(result.data?.columns) ? result.data.columns : []
      const customFields = Array.isArray(result.data?.customFields) ? result.data.customFields : []
      if (records.length === 0) {
        toast.error('No closed RACMs are available for this selection.')
        return
      }

      const { headers, rows, yellowHeaders } = buildExportRows(records, columns, customFields)
      const worksheet = XLSX.utils.json_to_sheet(rows, { header: headers })
      const headerIndex = new Map(headers.map((header, index) => [header, index]))
      for (const header of yellowHeaders) {
        const columnIndex = headerIndex.get(header)
        for (let rowIndex = 0; rowIndex <= rows.length; rowIndex += 1) {
          const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })]
          if (cell) cell.s = { fill: { patternType: 'solid', fgColor: { rgb: 'FFFF00' } } }
        }
      }
      for (let rowIndex = 0; rowIndex < records.length; rowIndex += 1) {
        for (const [kind, prefix] of [['sample_document_links', 'Sample Document '], ['user_document_links', 'User Uploaded Document ']]) {
          (records[rowIndex][kind] || []).forEach((url, index) => {
            const columnIndex = headerIndex.get(`${prefix}${index + 1}`)
            const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex + 1, c: columnIndex })]
            if (cell && url?.url) {
              cell.v = String(url.name || 'Document')
              cell.t = 's'
              cell.l = { Target: String(url.url), Tooltip: `Download ${String(url.name || 'document')}` }
            }
          })
        }
      }
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, 'RACMs')
      XLSX.writeFile(
        workbook,
        `${[selectedUnit.company_name, selectedUnit.unit_name || selectedUnit.unit_id, businessProcess || 'All-Business-Processes', financialYear].filter(Boolean).join('_').replace(/[^a-zA-Z0-9_-]+/g, '-')}.xlsx`
      )
      setDialogOpen(false)
      toast.success(`Exported ${records.length} RACM(s).`)
    } catch (error) {
      console.error('RACM Excel export error:', error)
      toast.error(error.message || 'Failed to export RACMs')
    } finally {
      setExporting(false)
    }
  }

  return (
    <>
      <Button
        variant="outlined"
        startIcon={<FileDownloadRoundedIcon />}
        onClick={() => setDialogOpen(true)}
      >
        Export
      </Button>
      <Dialog
        open={dialogOpen}
        onClose={() => {
          if (!exporting) setDialogOpen(false)
        }}
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle>Export RACMs</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            By default, the Excel file contains approved RACMs (closed cycles), including custom template columns.
          </Typography>
          {unitsError ? (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {unitsError}
            </Alert>
          ) : null}
          <FormControl fullWidth size="small" sx={{ mb: 1.5 }}>
            <InputLabel id="racm-export-unit-label">Unit</InputLabel>
            <Select
              labelId="racm-export-unit-label"
              value={selectedUnitKey}
              label="Unit"
              onChange={(event) => setSelectedUnitKey(event.target.value)}
              disabled={unitsLoading || exporting || units.length === 0}
            >
              {units.map((unit) => (
                <MenuItem key={getUnitKey(unit)} value={getUnitKey(unit)}>
                  {[
                    unit.company_name,
                    unit.unit_name || unit.unit_id,
                  ].filter(Boolean).join(' — ')}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl fullWidth size="small" sx={{ mb: 1.5 }}>
            <InputLabel id="racm-export-fy-label">Financial Year *</InputLabel>
            <Select labelId="racm-export-fy-label" value={financialYear} label="Financial Year *" onChange={(event) => setFinancialYear(event.target.value)} disabled={unitsLoading || exporting || !financialYears.length}>
              {financialYears.map((year) => <MenuItem key={year} value={year}>{year}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl fullWidth size="small" sx={{ mb: 1.5 }}>
            <InputLabel id="racm-export-bp-label">Business Process (optional)</InputLabel>
            <Select labelId="racm-export-bp-label" value={businessProcess} label="Business Process (optional)" onChange={(event) => setBusinessProcess(event.target.value)} disabled={unitsLoading || exporting || !businessProcesses.length}>
              <MenuItem value="">All Business Processes</MenuItem>
              {businessProcesses.map((bp) => <MenuItem key={bp} value={bp}>{bp}</MenuItem>)}
            </Select>
          </FormControl>
          {unitsLoading ? (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Loading available units...
            </Typography>
          ) : null}
          {!unitsLoading && !unitsError && units.length === 0 ? (
            <Alert severity="info" sx={{ mb: 1.5 }}>
              No assigned units are available to export.
            </Alert>
          ) : null}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button
            onClick={() => setDialogOpen(false)}
            disabled={exporting}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            startIcon={exporting ? <CircularProgress size={18} color="inherit" /> : null}
            onClick={handleExport}
            disabled={exporting || unitsLoading || units.length === 0 || !selectedUnitKey || !financialYear}
          >
            Export
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
