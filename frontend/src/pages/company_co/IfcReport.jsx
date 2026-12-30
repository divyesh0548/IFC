import React from 'react'
import IfcReportPage from '../../components/reports/IfcReportPage'

function CompanyCoIfcReport() {
  return (
    <IfcReportPage
      endpoint="/api/company-co/ifc-report"
      exportEndpoint="/api/company-co/ifc-report/export"
      pptxTemplateUrl="/IFC_Report_Empty_Template.pptx"
      pptxDataEndpoint="/api/company-co/ifc-report/pptx-data"
      title="IFC Report"
      subtitle="This page shows your assigned units. The PowerPoint export includes all company units."
      financialYearFilter
    />
  )
}

export default CompanyCoIfcReport
