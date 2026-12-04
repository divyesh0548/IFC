import { BULK_IMPORT_AUTO, BULK_IMPORT_SKIP } from './racmBulkImportColumnMapping'

function normalizeHeaderForComparison(header) {
  return String(header || '')
    .normalize('NFKC')
    .replace(/[\r\n]+/g, ' ')
    .toLowerCase()
    .replace(/[\s\W_]+/g, '')
}

/**
 * Apply a saved mapping as an explicit choice for every current header.
 * Missing, skipped, or removed targets stay skipped; no keyword fallback.
 *
 * @returns {{
 *   overrides: Record<string, string>,
 *   appliedCount: number,
 *   skippedTargetCount: number,
 *   unmatchedHeaderCount: number,
 * }}
 */
export function softApplySavedColumnMapping({
  savedColumnMapping,
  headers,
  mappableSet,
}) {
  const mapping =
    savedColumnMapping && typeof savedColumnMapping === 'object' && !Array.isArray(savedColumnMapping)
      ? savedColumnMapping
      : {}
  const headerList = Array.isArray(headers) ? headers : []
  const overrides = {}
  let appliedCount = 0
  let skippedTargetCount = 0
  let unmatchedHeaderCount = 0
  const unmatchedHeaders = []
  const fallbackHeaders = []
  const targetHeaders = new Map()
  const duplicateTargets = []
  const currentHeaderCounts = new Map()
  const savedHeadersByNormalized = new Map()

  headerList.forEach((header) => {
    const key = normalizeHeaderForComparison(header)
    currentHeaderCounts.set(key, (currentHeaderCounts.get(key) || 0) + 1)
  })
  Object.entries(mapping).forEach(([savedHeader, target]) => {
    const key = normalizeHeaderForComparison(savedHeader)
    if (!key) return
    const candidates = savedHeadersByNormalized.get(key) || []
    candidates.push({ savedHeader, target })
    savedHeadersByNormalized.set(key, candidates)
  })

  for (const header of headerList) {
    overrides[header] = BULK_IMPORT_SKIP
    let target
    if (Object.prototype.hasOwnProperty.call(mapping, header)) {
      target = mapping[header]
    } else {
      const normalizedHeader = normalizeHeaderForComparison(header)
      const candidates = savedHeadersByNormalized.get(normalizedHeader) || []
      if (candidates.length !== 1 || currentHeaderCounts.get(normalizedHeader) !== 1) {
        unmatchedHeaderCount += 1
        unmatchedHeaders.push(header)
        fallbackHeaders.push(header)
        continue
      }
      target = candidates[0].target
    }
    if (target === undefined) {
      unmatchedHeaderCount += 1
      unmatchedHeaders.push(header)
      fallbackHeaders.push(header)
      continue
    }
    if (target === BULK_IMPORT_AUTO || target === '') {
      fallbackHeaders.push(header)
      appliedCount += 1
      continue
    }
    if (target == null) {
      appliedCount += 1
      continue
    }
    if (target === BULK_IMPORT_SKIP) {
      overrides[header] = BULK_IMPORT_SKIP
      appliedCount += 1
      continue
    }
    if (mappableSet && mappableSet.has(target)) {
      if (targetHeaders.has(target)) {
        duplicateTargets.push({ target, headers: [targetHeaders.get(target), header] })
      } else {
        targetHeaders.set(target, header)
      }
      overrides[header] = target
      appliedCount += 1
      continue
    }
    fallbackHeaders.push(header)
    skippedTargetCount += 1
  }

  return {
    overrides,
    duplicateTargets,
    appliedCount,
    skippedTargetCount,
    unmatchedHeaderCount,
    unmatchedHeaders,
    fallbackHeaders,
  }
}

export function mergeValueMappings(...maps) {
  const out = {}
  maps.forEach((map) => {
    if (!map || typeof map !== 'object' || Array.isArray(map)) return
    Object.entries(map).forEach(([key, value]) => {
      const k = String(key || '').trim()
      const v = String(value || '').trim()
      if (!k || !v) return
      out[k] = v
    })
  })
  return out
}

/**
 * Keep only invalid frequency values not already covered by a saved mapping.
 */
export function filterUnmappedInvalidFrequencyValues(invalidValues, savedFrequencyMapping) {
  const saved = mergeValueMappings(savedFrequencyMapping)
  return (Array.isArray(invalidValues) ? invalidValues : []).filter((value) => {
    const key = String(value || '').trim()
    return key && !Object.prototype.hasOwnProperty.call(saved, key)
  })
}

/**
 * Keep assertion symbols that still need Yes/No mapping after applying a saved map.
 */
export function filterUnmappedAssertionValues(distinctValues, savedAssertionMapping) {
  const saved = mergeValueMappings(savedAssertionMapping)
  return (Array.isArray(distinctValues) ? distinctValues : []).filter((value) => {
    const key = String(value || '').trim()
    if (!key) return false
    if (key === 'Yes' || key === 'No') return false
    const mapped = saved[key]
    return mapped !== 'Yes' && mapped !== 'No'
  })
}
