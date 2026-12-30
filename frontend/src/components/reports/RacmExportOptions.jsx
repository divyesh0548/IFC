import React, { useEffect, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  InputLabel,
  ListItemText,
  MenuItem,
  Select,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material'
import FileDownloadRoundedIcon from '@mui/icons-material/FileDownloadRounded'
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined'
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

const SECTION_ORDER = ['process_and_risk', 'assertions', 'control_details', 'design_implementation']
const SECTION_LABELS = {
  process_and_risk: 'Process and Risk',
  assertions: 'Assertions',
  control_details: 'Control Details',
  design_implementation: 'Design and Implementation',
}
const SECTION_COLORS = {
  process_and_risk: '1E3060',
  assertions: '1E3060',
  control_details: '002060',
  design_implementation: '28BCA6',
}
const FIXED_COLUMN_ORDER = {
  area: 1,
  sub_process: 2,
  risk_description: 3,
  risk_heat: 4,
  control_relies_on_ipe: 1,
  ipe_reference: 2,
  control_number: 1,
  control_objective: 2,
  standard_control_description: 3,
  audit_evidence_accuracy: 4,
  control_owner: 5,
  control_performer: 6,
  nature_of_control: 7,
  control_type_ma: 8,
  control_type_fo: 9,
  key_control: 10,
  control_frequency: 11,
  sample_size: 12,
  sample_required: 13,
  process_walkthrough: 14,
  application_name: 15,
  control_design_procs: 1,
  control_design_conclusion: 2,
  design_deficiency_desc: 3,
  status: 100,
}

function buildExportColumns(columns, customFields, maxSampleDocs, maxUserDocs, includeUnitColumn) {
  const usedHeaders = new Set()
  const fixedSections = {
    area: 'process_and_risk', sub_process: 'process_and_risk', risk_description: 'process_and_risk', risk_heat: 'process_and_risk',
    control_relies_on_ipe: 'assertions', ipe_reference: 'assertions',
    control_design_procs: 'design_implementation', control_design_conclusion: 'design_implementation', design_deficiency_desc: 'design_implementation',
    status: 'design_implementation',
  }
  const excludedMetadataKeys = new Set(['company_name', 'unit_name', 'business_process', 'financial_year'])
  const result = [{
    key: '__serial',
    section: 'process_and_risk',
    order: -1,
    header: reserveHeader('S.No.', usedHeaders),
  }]
  if (includeUnitColumn) {
    result.push({
      key: 'unit_name',
      fieldIds: [],
      section: 'process_and_risk',
      order: 0,
      header: reserveHeader('Unit', usedHeaders),
    })
  }
  const fixedByLabel = new Map()
  columns.filter((column) => !excludedMetadataKeys.has(column.key)).forEach((column, index) => {
    const label = String(column.label || formatColumnLabel(column.key))
    const section = fixedSections[column.key] || 'control_details'
    const definition = {
      key: column.key,
      fieldIds: [],
      section,
      order: FIXED_COLUMN_ORDER[column.key] ?? 50 + index,
      header: reserveHeader(label, usedHeaders),
    }
    result.push(definition)
    fixedByLabel.set(label, definition)
  })

  customFields.forEach((field, index) => {
    const label = String(field.label || field.field_key || 'Custom Field')
    const fieldIds = (Array.isArray(field.field_ids) ? field.field_ids : [field.field_id])
      .filter((id) => id !== undefined && id !== null)
      .map(String)
    const fixedColumn = fixedByLabel.get(label)
    if (fixedColumn) {
      fixedColumn.fieldIds.push(...fieldIds)
      return
    }
    const section = SECTION_ORDER.includes(field.section_key) ? field.section_key : 'design_implementation'
    const templateContext = Array.isArray(field.template_names) ? field.template_names.join(', ') : ''
    result.push({
      key: null,
      fieldIds,
      section,
      order: 1000 + Number(field.display_order || index),
      header: reserveHeader(label, usedHeaders, templateContext),
    })
  })

  for (let index = 0; index < maxSampleDocs; index += 1) {
    result.push({
      key: `sample_document_${index}`,
      fieldIds: [],
      section: 'design_implementation',
      order: 2000 + index,
      documentKind: 'sample_document_links',
      documentIndex: index,
      header: reserveHeader(`Sample Document ${index + 1}`, usedHeaders),
    })
  }
  for (let index = 0; index < maxUserDocs; index += 1) {
    result.push({
      key: `user_document_${index}`,
      fieldIds: [],
      section: 'design_implementation',
      order: 2100 + index,
      documentKind: 'user_document_links',
      documentIndex: index,
      header: reserveHeader(`User Uploaded Document ${index + 1}`, usedHeaders),
    })
  }

  return result.sort((left, right) => SECTION_ORDER.indexOf(left.section) - SECTION_ORDER.indexOf(right.section)
    || left.order - right.order)
}

function getColumnValue(record, column, rowIndex) {
  if (column.key === '__serial') return rowIndex + 1
  if (column.documentKind) return record[column.documentKind]?.[column.documentIndex]?.name || ''
  const fixedValue = column.key ? record[column.key] : ''
  if (fixedValue !== undefined && fixedValue !== null && String(fixedValue) !== '') return fixedValue
  for (const fieldId of column.fieldIds || []) {
    const value = record.custom_values?.[fieldId]
    if (value !== undefined && value !== null && String(value) !== '') return value
  }
  return ''
}

function buildWorksheetData(records, columns, selectedUnits, businessProcess, financialYear) {
  const totalColumns = columns.length
  const rowOne = new Array(totalColumns).fill('')
  const rowTwo = new Array(totalColumns).fill('')
  const sectionRow = new Array(totalColumns).fill('')
  const headerRow = columns.map((column) => column.header)
  const dataRows = records.map((record, rowIndex) => columns.map((column) => getColumnValue(record, column, rowIndex)))
  const companyName = String(selectedUnits[0]?.company_name || records[0]?.company_name || selectedUnits[0]?.company_identifier || '').trim()
  const unitNames = [...new Set(selectedUnits.map((unit) => String(unit.unit_name || unit.unit_id || '').trim()).filter(Boolean))]
  rowOne[0] = [companyName, unitNames.join(', ')].filter(Boolean).join(' - ')
  rowTwo[0] = businessProcess
  columns.forEach((column, index) => {
    const section = SECTION_LABELS[column.section]
    if (index === 0 || columns[index - 1]?.section !== column.section) sectionRow[index] = section
  })
  return {
    rows: [rowOne, rowTwo, new Array(totalColumns).fill(''), sectionRow, headerRow, ...dataRows],
    companyName,
    unitNames,
    businessProcess,
    financialYear,
  }
}

function getSafeSheetName(value) {
  return String(value || 'Business Process')
    .replace(/[\\/*?:\[\]]/g, '_')
    .replace(/^'+|'+$/g, '')
    .slice(0, 31) || 'Business Process'
}

function styleWorksheet(XLSX, worksheet, columns, rowCount) {
  const groupBorder = (color) => ({
    top: { style: 'thin', color: { rgb: color } },
    bottom: { style: 'thin', color: { rgb: color } },
    left: { style: 'thin', color: { rgb: color } },
    right: { style: 'thin', color: { rgb: color } },
  })
  const lastColumn = Math.max(0, columns.length - 1)
  worksheet['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: lastColumn } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: lastColumn } },
  ]
  for (let index = 0; index < columns.length;) {
    let end = index
    while (end + 1 < columns.length && columns[end + 1].section === columns[index].section) end += 1
    const color = SECTION_COLORS[columns[index].section]
    const sectionRange = { s: { r: 3, c: index }, e: { r: 3, c: end } }
    if (end > index) worksheet['!merges'].push(sectionRange)
    for (let columnIndex = index; columnIndex <= end; columnIndex += 1) {
      const sectionCell = worksheet[XLSX.utils.encode_cell({ r: 3, c: columnIndex })]
      if (sectionCell) sectionCell.s = {
        fill: { patternType: 'solid', fgColor: { rgb: color } },
        font: { name: 'Arial', bold: true, color: { rgb: columns[index].section === 'design_implementation' ? '1E3060' : 'FFFFFF' } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: groupBorder(color),
      }
      const headerCell = worksheet[XLSX.utils.encode_cell({ r: 4, c: columnIndex })]
      if (headerCell) headerCell.s = {
        fill: { patternType: 'solid', fgColor: { rgb: color } },
        font: { name: 'Arial', bold: true, color: { rgb: columns[index].section === 'design_implementation' ? '1E3060' : 'FFFFFF' } },
        alignment: { horizontal: 'center', vertical: 'center', wrapText: true },
        border: groupBorder(color),
      }
      for (let rowIndex = 5; rowIndex < rowCount; rowIndex += 1) {
        const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })]
        if (cell) cell.s = {
          alignment: { vertical: 'top', wrapText: true },
          border: { bottom: { style: 'thin', color: { rgb: 'D9E2F3' } } },
        }
      }
    }
    index = end + 1
  }
  const titleStyle = {
    font: { name: 'Arial', bold: true, sz: 16, color: { rgb: '002060' } },
    alignment: { vertical: 'center' },
  }
  for (let columnIndex = 0; columnIndex < columns.length; columnIndex += 1) {
    for (const rowIndex of [0, 1]) {
      const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: columnIndex })]
      if (cell) cell.s = titleStyle
    }
  }
  worksheet['!rows'] = [{ hpt: 25.5 }, { hpt: 25.5 }, { hpt: 15.5 }, { hpt: 19.5 }, { hpt: 76 }]
  worksheet['!cols'] = columns.map((column) => ({ wch: Math.min(42, Math.max(14, String(column.header || '').length + 3)) }))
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
  const [selectedUnitKeys, setSelectedUnitKeys] = useState([])
  const [financialYears, setFinancialYears] = useState([])
  const [businessProcesses, setBusinessProcesses] = useState([])
  const [financialYear, setFinancialYear] = useState('')
  const [businessProcess, setBusinessProcess] = useState('')
  const [exportAll, setExportAll] = useState(false)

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
        setSelectedUnitKeys(availableUnits[0] ? [getUnitKey(availableUnits[0])] : [])
      })
      .catch((error) => {
        if (!active) return
        console.error('RACM export units error:', error)
        setUnits([])
        setSelectedUnitKeys([])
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
    if (!dialogOpen || !selectedUnitKeys.length) return undefined
    let active = true
    const selectedUnits = units.filter((item) => selectedUnitKeys.includes(getUnitKey(item)))
    if (!selectedUnits.length) return undefined
    const params = new URLSearchParams()
    selectedUnits.forEach((unit) => params.append('unit_id', unit.unit_id))
    if (financialYear) params.set('financial_year', financialYear)
    fetch(apiUrl(`${unitsEndpoint}?${params}`), { credentials: 'include' })
      .then((response) => response.json())
      .then((result) => {
        if (!active || !result?.success) return
        if (!financialYear) setFinancialYears(result.data?.financialYears || [])
        setBusinessProcesses(result.data?.businessProcesses || [])
        setBusinessProcess((current) => (result.data?.businessProcesses || []).includes(current) ? current : '')
      }).catch(() => { if (active) setBusinessProcesses([]) })
    return () => { active = false }
  }, [dialogOpen, selectedUnitKeys, units, unitsEndpoint, financialYear])

  const handleExport = async () => {
    const selectedUnits = units.filter((unit) => selectedUnitKeys.includes(getUnitKey(unit)))
    if (!selectedUnits.length || !financialYear || !businessProcess) return

    setExporting(true)
    try {
      const params = new URLSearchParams({
        financial_year: financialYear,
        business_process: businessProcess,
      })
      selectedUnits.forEach((unit) => params.append('unit_id', unit.unit_id))
      if (exportAll) params.set('include_all', 'true')
      if (selectedUnits[0].company_identifier) {
        params.set('company_identifier', selectedUnits[0].company_identifier)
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
      const templates = Array.isArray(result.data?.templateInfo?.templates) ? result.data.templateInfo.templates : []
      if (records.length === 0) {
        toast.error(exportAll ? 'No RACMs are available for this selection.' : 'No approved RACMs are available for this selection.')
        return
      }
      if (templates.length > 1) {
        const templateList = templates.map((name) => `• ${name}`).join('\n')
        const shouldContinue = window.confirm(
          `This business process contains controls from ${templates.length} RACM templates:\n${templateList}\n\nColumns with exactly matching names will be combined. Fields with different names will remain separate and may be blank for controls from other templates. Continue export?`
        )
        if (!shouldContinue) return
      }

      const maxSampleDocs = Math.max(0, ...records.map((record) => (record.sample_document_links || []).length))
      const maxUserDocs = Math.max(0, ...records.map((record) => (record.user_document_links || []).length))
      const includeUnitColumn = selectedUnits.length > 1
      const exportColumns = buildExportColumns(columns, customFields, maxSampleDocs, maxUserDocs, includeUnitColumn)
      const worksheetData = buildWorksheetData(records, exportColumns, selectedUnits, businessProcess, financialYear)
      const excelModule = await import('xlsx-js-style')
      const XLSX = excelModule.default ?? excelModule
      const worksheet = XLSX.utils.aoa_to_sheet(worksheetData.rows)
      styleWorksheet(XLSX, worksheet, exportColumns, worksheetData.rows.length)
      for (let rowIndex = 0; rowIndex < records.length; rowIndex += 1) {
        for (let columnIndex = 0; columnIndex < exportColumns.length; columnIndex += 1) {
          const column = exportColumns[columnIndex]
          if (!column.documentKind) continue
          const document = records[rowIndex][column.documentKind]?.[column.documentIndex]
          if (!document?.url) continue
          const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex + 5, c: columnIndex })]
          if (cell) {
            cell.v = String(document.name || 'Document')
            cell.t = 's'
            cell.l = { Target: String(document.url), Tooltip: `Download ${String(document.name || 'document')}` }
            cell.s = {
              ...(cell.s || {}),
              font: {
                ...(cell.s?.font || {}),
                color: { rgb: '0563C1' },
                underline: true,
              },
            }
          }
        }
      }
      const workbook = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(workbook, worksheet, getSafeSheetName(businessProcess))
      const selectedUnitNames = selectedUnits.map((unit) => unit.unit_name || unit.unit_id)
      XLSX.writeFile(
        workbook,
        `${[selectedUnits[0].company_name, selectedUnitNames.join('-'), businessProcess, financialYear].filter(Boolean).join('_').replace(/[^a-zA-Z0-9_-]+/g, '-')}.xlsx`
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
        onClick={() => {
          setExportAll(false)
          setFinancialYear('')
          setBusinessProcess('')
          setDialogOpen(true)
        }}
      >
        Export
      </Button>
      <Dialog
        open={dialogOpen}
        onClose={() => {
          if (!exporting) setDialogOpen(false)
        }}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>Export RACMs</DialogTitle>
        <DialogContent>
          {unitsError ? (
            <Alert severity="error" sx={{ mb: 1.5 }}>
              {unitsError}
            </Alert>
          ) : null}
          <FormControl fullWidth size="small" sx={{ mb: 1.5 }}>
            <InputLabel id="racm-export-unit-label">Unit</InputLabel>
            <Select
              labelId="racm-export-unit-label"
              multiple
              value={selectedUnitKeys}
              label="Unit"
              onChange={(event) => {
                const value = event.target.value
                setSelectedUnitKeys(typeof value === 'string' ? value.split(',') : value)
                setFinancialYear('')
                setBusinessProcess('')
              }}
              disabled={unitsLoading || exporting || units.length === 0}
              renderValue={(selected) => units
                .filter((unit) => selected.includes(getUnitKey(unit)))
                .map((unit) => unit.unit_name || unit.unit_id)
                .join(', ')}
            >
              {units.map((unit) => (
                <MenuItem key={getUnitKey(unit)} value={getUnitKey(unit)}>
                  <Checkbox checked={selectedUnitKeys.includes(getUnitKey(unit))} />
                  <ListItemText primary={[
                    unit.company_name,
                    unit.unit_name || unit.unit_id,
                  ].filter(Boolean).join(' — ')} />
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <FormControl fullWidth size="small" sx={{ mb: 1.5 }}>
            <InputLabel id="racm-export-fy-label">Financial Year *</InputLabel>
            <Select labelId="racm-export-fy-label" value={financialYear} label="Financial Year *" onChange={(event) => { setFinancialYear(event.target.value); setBusinessProcess('') }} disabled={unitsLoading || exporting || !financialYears.length}>
              {financialYears.map((year) => <MenuItem key={year} value={year}>{year}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl fullWidth size="small" sx={{ mb: 1.5 }}>
            <InputLabel id="racm-export-bp-label">Business Process *</InputLabel>
            <Select labelId="racm-export-bp-label" value={businessProcess} label="Business Process *" onChange={(event) => setBusinessProcess(event.target.value)} disabled={unitsLoading || exporting || !businessProcesses.length}>
              {businessProcesses.map((bp) => <MenuItem key={bp} value={bp}>{bp}</MenuItem>)}
            </Select>
          </FormControl>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <Typography variant="body2">Export All</Typography>
            <Switch checked={exportAll} onChange={(event) => setExportAll(event.target.checked)} disabled={exporting} />
            <Tooltip
              arrow
              placement="right"
              title="By default, exports include approved (closed-cycle) RACMs only. Enable Export All to include controls in every status, including pending or awaiting approver review."
            >
              <InfoOutlinedIcon
                fontSize="small"
                sx={{ color: 'text.secondary', cursor: 'help' }}
              />
            </Tooltip>
          </Box>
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
            disabled={exporting || unitsLoading || units.length === 0 || !selectedUnitKeys.length || !financialYear || !businessProcess}
          >
            Export
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
