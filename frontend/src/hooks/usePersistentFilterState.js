import { useCallback, useEffect, useRef, useState } from 'react'

function makeFilterStorageKey(role, page, filter) {
  const parts = [role, page, filter].map((part) => encodeURIComponent(String(part || '').trim()))
  return `ifc_filter_v1:${parts.join(':')}`
}

function getDefaultValue(defaultValue) {
  return typeof defaultValue === 'function' ? defaultValue() : defaultValue
}

function readPersistentFilterValue(storageKey, defaultValue) {
  const fallback = getDefaultValue(defaultValue)
  if (typeof window === 'undefined') return { value: fallback, hasStoredValue: false }
  try {
    const storedValue = window.localStorage.getItem(storageKey)
    return {
      value: storedValue === null ? fallback : JSON.parse(storedValue),
      hasStoredValue: storedValue !== null,
    }
  } catch (_) {
    return { value: fallback, hasStoredValue: false }
  }
}

export function usePersistentFilterState(role, page, filter, defaultValue) {
  const storageKey = makeFilterStorageKey(role, page, filter)
  const [initialStoredValue] = useState(() => readPersistentFilterValue(storageKey, defaultValue))
  const [activeStorageKey, setActiveStorageKey] = useState(storageKey)
  const [hasStoredValue, setHasStoredValue] = useState(initialStoredValue.hasStoredValue)
  const [value, setValue] = useState(initialStoredValue.value)
  const hasChangedValue = useRef(false)
  const updateValue = useCallback((nextValue) => {
    hasChangedValue.current = true
    setValue(nextValue)
  }, [])

  useEffect(() => {
    if (activeStorageKey === storageKey) return
    const nextStoredValue = readPersistentFilterValue(storageKey, defaultValue)
    setValue(nextStoredValue.value)
    setHasStoredValue(nextStoredValue.hasStoredValue)
    hasChangedValue.current = false
    setActiveStorageKey(storageKey)
  }, [activeStorageKey, storageKey, defaultValue])

  useEffect(() => {
    if (typeof window === 'undefined' || activeStorageKey !== storageKey || !hasChangedValue.current) return
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(value))
    } catch (_) {
      // Browser storage may be unavailable or full; filters still work in memory.
    }
  }, [activeStorageKey, storageKey, value])

  return [value, updateValue, hasStoredValue]
}

export function useValidatePersistentFilter(
  value,
  setValue,
  availableValues,
  { defaultValue = 'all', ready = true, multiple = false } = {},
) {
  const optionsJson = JSON.stringify(Array.isArray(availableValues) ? availableValues : [])
  const defaultJson = JSON.stringify(defaultValue)

  useEffect(() => {
    if (!ready) return

    const allowedValues = new Set(
      JSON.parse(optionsJson)
        .filter((option) => option !== null && option !== undefined)
        .map((option) => String(option))
    )
    if (!Array.isArray(defaultValue)) allowedValues.add(String(defaultValue))

    setValue((currentValue) => {
      if (multiple) {
        if (!Array.isArray(currentValue)) return Array.isArray(defaultValue) ? defaultValue : []
        const nextValue = currentValue.filter((item) => allowedValues.has(String(item)))
        const isUnchanged = nextValue.length === currentValue.length
          && nextValue.every((item, index) => Object.is(item, currentValue[index]))
        return isUnchanged ? currentValue : nextValue
      }

      return allowedValues.has(String(currentValue)) ? currentValue : defaultValue
    })
  }, [optionsJson, defaultJson, ready, multiple, setValue])

  return value
}
