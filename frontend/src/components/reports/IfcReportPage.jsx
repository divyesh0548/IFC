import React, { useCallback, useEffect, useState } from 'react'
import { apiUrl } from '../../config/api'
import { useSyncGlobalLoading } from '../../contexts/GlobalLoadingContext'
import IfcReportView from './IfcReportView'
import { usePersistentFilterState, useValidatePersistentFilter } from '../../hooks/usePersistentFilterState'

function IfcReportPage({
  endpoint,
  title = 'IFC Report',
  subtitle,
  exportEndpoint,
  pptxTemplateUrl,
  pptxDataEndpoint,
  financialYearFilter = false,
}) {
  const persistenceRole = endpoint.startsWith('/api/company-admin/') ? 'company_admin' : 'company_co'
  const [data, setData] = useState(null)
  const [selectedFinancialYear, setSelectedFinancialYear] = usePersistentFilterState(persistenceRole, 'ifc-report', 'financial-year', '')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useValidatePersistentFilter(selectedFinancialYear, setSelectedFinancialYear, data?.financialYears || [], {
    defaultValue: '',
    ready: Boolean(data),
  })

  useSyncGlobalLoading(loading)

  const fetchReport = useCallback(async (financialYear = '') => {
    setLoading(true)
    setError('')
    try {
      const query = financialYearFilter && financialYear
        ? `?financial_year=${encodeURIComponent(financialYear)}`
        : ''
      const response = await fetch(apiUrl(`${endpoint}${query}`), {
        method: 'GET',
        credentials: 'include',
      })
      const result = await response.json()
      if (!response.ok || !result?.success) {
        throw new Error(result?.message || 'Failed to load IFC report')
      }
      setData(result.data || null)
      if (financialYearFilter && result.data?.financialYear) {
        setSelectedFinancialYear(result.data.financialYear)
      }
    } catch (fetchError) {
      console.error(`IFC report error for ${endpoint}:`, fetchError)
      setData(null)
      setError(fetchError.message || 'Failed to load IFC report')
    } finally {
      setLoading(false)
    }
  }, [endpoint, financialYearFilter])

  const handleFinancialYearChange = (financialYear) => {
    setSelectedFinancialYear(financialYear)
  }

  const handleRefresh = () => fetchReport(selectedFinancialYear)

  useEffect(() => {
    fetchReport(selectedFinancialYear)
  }, [fetchReport, selectedFinancialYear])

  return (
    <IfcReportView
      title={title}
      subtitle={subtitle}
      data={data}
      loading={loading}
      error={error}
      onRefresh={handleRefresh}
      exportEndpoint={exportEndpoint}
      pptxTemplateUrl={pptxTemplateUrl}
      pptxDataEndpoint={pptxDataEndpoint}
      financialYearFilter={financialYearFilter}
      selectedFinancialYear={selectedFinancialYear}
      financialYears={data?.financialYears || []}
      onFinancialYearChange={handleFinancialYearChange}
    />
  )
}

export default IfcReportPage
