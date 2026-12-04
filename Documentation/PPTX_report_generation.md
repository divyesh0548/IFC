# PPTX report generation

## Scope and flow

- The coordinator and company admin select a financial year on the IFC Reports page. Export is disabled until a year is selected.
- The backend returns company-wide data for that year. It does not filter by unit.
- The browser downloads the PowerPoint template, fills its summary values and charts, adds business-process divider and observation slides, then downloads the generated `.pptx`.
- The template keeps its first five summary pages and closing page. Observation pages are added only for business processes with qualifying controls, with up to two controls per page.

## Controls included in observations

Controls are selected for the chosen financial year based on their control-design conclusion; selection is not limited to approved status:

- **Effective:** included only when the current response is a Mitigation Plan or Compensatory RACM.
- **Accepted Under Deviation:** always included, with or without a plan.
- **Not Effective:** always included, with or without a plan.

Effective controls without either plan are excluded. Controls are grouped by business process; each group gets a divider page before its observation details.

## Observation fields

- **Control Description:** Standard Control Description.
- **Remarks:** Description of Deficiency in Control Design. For Accepted Under Deviation only, if that is blank, use Procedures to Evaluate Design and Implementation. If the required fields are blank, show `N/A`.
- **Action Plan:** The mitigation or compensatory response explanation. If there is no applicable plan, show `N/A`. Compensatory RACM attachments appear as document links; mitigation plans also show responsibility and due date.

The report data endpoint is `GET /api/company-co/ifc-report/pptx-data?financial_year=...` (with a corresponding company-admin route). Generation and template population are implemented in `frontend/src/components/reports/PptxReportExport.jsx`.
