import React from 'react'
import IfcReportPage from '../../components/reports/IfcReportPage'

function CompanyAdminIfcReport() {
  return (
    <IfcReportPage
      endpoint="/api/company-admin/ifc-report"
      exportEndpoint="/api/company-admin/ifc-report/export"
      pptxTemplateUrl="/IFC_Report_Empty_Template.pptx"
      pptxDataEndpoint="/api/company-admin/ifc-report/pptx-data"
      title="IFC Report"
      subtitle="Company-wide across all units. Live aggregates refresh on each load."
      financialYearFilter
    />
  )
}

export default CompanyAdminIfcReport
