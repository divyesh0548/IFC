import {
  isAllowedClassificationValue,
  normalizeClassificationToken,
} from '../../utils/controlClassificationAllowedValues'

const normalizeValue = (value) => String(value || '').trim().toLowerCase()

const classifyKeyControlValue = (formOrValue) => {
  if (!formOrValue || typeof formOrValue !== 'object' || Array.isArray(formOrValue)) return 'unclassified'
  const classification = String(formOrValue.key_control_classification || '').trim()
  return classification === 'key' || classification === 'nonKey' ? classification : 'unclassified'
}

const classifyRiskHeatValue = (formOrValue) => {
  if (!formOrValue || typeof formOrValue !== 'object' || Array.isArray(formOrValue)) return 'unclassified'
  const classification = String(formOrValue.risk_heat_classification || '').trim().toLowerCase()
  return ['high', 'medium', 'low'].includes(classification) ? classification : 'unclassified'
}

const isKeyControlValue = (valueOrForm) => classifyKeyControlValue(valueOrForm) === 'key'

const isNonKeyControlValue = (valueOrForm) => classifyKeyControlValue(valueOrForm) === 'nonKey'

const isTruthyActiveValue = (value) => {
  const normalized = normalizeValue(value)
  return normalized === 'true' || normalized === '1'
}

const getFieldValue = (form, snakeCaseKey, camelCaseKey = '') => {
  if (form?.[snakeCaseKey] !== undefined && form?.[snakeCaseKey] !== null) {
    return form[snakeCaseKey]
  }

  if (camelCaseKey && form?.[camelCaseKey] !== undefined && form?.[camelCaseKey] !== null) {
    return form[camelCaseKey]
  }

  return ''
}

const classifyNatureOfControl = (value) => {
  if (!isAllowedClassificationValue('nature_of_control', value)) {
    return 'unclassified'
  }

  const token = normalizeClassificationToken(value)
  if (token.startsWith('prevent')) return 'preventive'
  if (token.startsWith('detect')) return 'detective'
  if (token.includes('correct')) return 'corrective'
  return 'unclassified'
}

const classifyControlType = (value) => {
  if (!isAllowedClassificationValue('control_type_ma', value)) {
    return 'unclassified'
  }

  const token = normalizeClassificationToken(value)
  if (token.includes('semi')) return 'semiAutomated'
  if (token === 'manual') return 'manual'
  if (token.includes('automat')) return 'automated'
  return 'unclassified'
}

const formatProcessName = (value) => {
  const normalized = String(value || '').trim()
  return normalized || 'Unassigned'
}

const matchesDashboardFilters = (form, filters = {}) => {
  const {
    active = 'all',
    businessProcess = 'all',
    financialYear = 'all',
    approvalStatus = 'all',
    unit = 'all',
    conclusion = 'all',
  } = filters

  if (active !== 'all') {
    const isActive = isTruthyActiveValue(form?.active)
    if ((active === 'active' && !isActive) || (active === 'inactive' && isActive)) {
      return false
    }
  }

  if (financialYear !== 'all' && String(form?.financial_year || '').trim() !== financialYear) {
    return false
  }

  if (businessProcess !== 'all') {
    const currentBusinessProcess = String(
      getFieldValue(form, 'business_process', 'businessProcess') || ''
    ).trim()

    if (currentBusinessProcess !== businessProcess) {
      return false
    }
  }

  if (approvalStatus !== 'all') {
    const normalizedStatus = normalizeValue(form?.status)
    const normalizedFilter = normalizeValue(approvalStatus)

    if (normalizedFilter === 'pending') {
      if (normalizedStatus) {
        return false
      }
    } else if (normalizedFilter === 'sent for approval') {
      if (normalizedStatus !== 'sent for approval') {
        return false
      }
    } else if (normalizedStatus !== normalizedFilter) {
      return false
    }
  }

  if (unit !== 'all' && String(form?.unit_id || '').trim() !== unit) {
    return false
  }

  if (conclusion !== 'all') {
    const normalizedConclusion = String(form?.control_design_conclusion || '').trim()
    const formattedConclusion = normalizedConclusion
      ? normalizedConclusion.charAt(0).toUpperCase() + normalizedConclusion.slice(1).toLowerCase()
      : 'None'

    if (formattedConclusion !== conclusion) {
      return false
    }
  }

  return true
}

const getUnclassifiedFlags = (form) => {
  const natureRaw = getFieldValue(form, 'nature_of_control', 'natureOfControl')
  const typeRaw = getFieldValue(form, 'control_type_ma', 'controlTypeMa')

  // Prefer the canonical classification returned by the backend.
  const key = classifyKeyControlValue(form) === 'unclassified'
  const nature = !isAllowedClassificationValue('nature_of_control', natureRaw)
  const type = !isAllowedClassificationValue('control_type_ma', typeRaw)

  return {
    key,
    nature,
    type,
    isUnclassified: key || nature || type,
  }
}

const countUnclassifiedControls = (forms, filters = {}) =>
  (forms || []).reduce((count, form) => {
    if (!matchesDashboardFilters(form, filters)) {
      return count
    }

    return count + (getUnclassifiedFlags(form).isUnclassified ? 1 : 0)
  }, 0)

const createUnclassifiedSummaryRows = (forms, filters = {}) =>
  Array.from(
    (forms || []).reduce((rows, form) => {
      if (!matchesDashboardFilters(form, filters)) {
        return rows
      }

      const flags = getUnclassifiedFlags(form)
      if (!flags.isUnclassified) {
        return rows
      }

      const businessProcess = formatProcessName(getFieldValue(form, 'business_process', 'businessProcess'))
      const row = rows.get(businessProcess) || {
        businessProcess,
        totalUnclassifiedControls: 0,
        keyNonKeyControls: 0,
        preventiveDetectiveControls: 0,
        automatedManualControls: 0,
      }

      row.totalUnclassifiedControls += 1

      if (flags.key) {
        row.keyNonKeyControls += 1
      }

      if (flags.nature) {
        row.preventiveDetectiveControls += 1
      }

      if (flags.type) {
        row.automatedManualControls += 1
      }

      rows.set(businessProcess, row)
      return rows
    }, new Map()).values()
  )

export {
  normalizeValue,
  isTruthyActiveValue,
  getFieldValue,
  classifyNatureOfControl,
  classifyControlType,
  classifyKeyControlValue,
  classifyRiskHeatValue,
  isKeyControlValue,
  isNonKeyControlValue,
  formatProcessName,
  matchesDashboardFilters,
  getUnclassifiedFlags,
  countUnclassifiedControls,
  createUnclassifiedSummaryRows,
}
