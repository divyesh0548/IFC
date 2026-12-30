const { devLog } = require('../../utils/logger');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });

const { prisma } = require('../../lib/prisma');
const { requestControlSummary } = require('./ollama_client');
const { classifyControlType } = require('../../utils/control_classification_allowed_values');
const { isKeyControlValue } = require('../../utils/key_control_classification');

function normalizeValue(value) {
  return String(value || '').trim().toLowerCase();
}

function isManualKeyControl(row) {
  const controlTypeMa = classifyControlType(row.controlTypeMa);

  return isKeyControlValue(row.keyControl) && controlTypeMa === 'manual';
}

function isEntityLevelControlsBusinessProcess(value) {
  return normalizeValue(value) === 'entity level controls';
}

function toLlMInputRow(row) {
  return {
    controlNumber: String(row.controlNumber || '').trim(),
    businessProcess: String(row.businessProcess || '').trim(),
    subProcess: String(row.subProcess || '').trim(),
    riskDescription: String(row.riskDescription || '').trim(),
    controlObjective: String(row.controlObjective || '').trim(),
    standardControlDescription: String(row.standardControlDescription || '').trim(),
    natureOfControl: String(row.natureOfControl || '').trim(),
    controlFrequency: String(row.controlFrequency || '').trim(),
    whetherFraudRisksExist: String(row.whetherFraudRisksExist || '').trim(),
    controlTypeFo: String(row.controlTypeFo || '').trim(),
    controlTypeMa: String(row.controlTypeMa || '').trim(),
    keyControl: String(row.keyControl || '').trim(),
    riskHeat: String(row.riskHeat || '').trim(),
    controlReliesOnIpe: String(row.controlReliesOnIpe || '').trim(),
    applicationName: String(row.applicationName || '').trim(),
  };
}

function printSectionDivider(label) {
  devLog('');
  devLog('='.repeat(80));
  devLog(label);
  devLog('='.repeat(80));
}

async function fetchCompanyControlForms(companyIdentifier) {
  return prisma.controlForm.findMany({
    where: {
      companyIdentifier,
    },
    select: {
      controlNumber: true,
      businessProcess: true,
      subProcess: true,
      riskDescription: true,
      controlObjective: true,
      standardControlDescription: true,
      natureOfControl: true,
      controlFrequency: true,
      whetherFraudRisksExist: true,
      controlTypeFo: true,
      controlTypeMa: true,
      keyControl: true,
      riskHeat: true,
      controlReliesOnIpe: true,
      applicationName: true,
    },
    orderBy: [
      { businessProcess: 'asc' },
      { controlNumber: 'asc' },
    ],
  });
}

async function main() {
  const companyIdentifier = String(process.argv[2] || '').trim();

  if (!companyIdentifier) {
    console.error('Usage: node backend/ai_summary/key_manual_summary/generate_company_racm_rationalisation.js <company_identifier>');
    process.exitCode = 1;
    return;
  }

  devLog(`Fetching RACMs for company_identifier=${companyIdentifier}`);

  const allRows = await fetchCompanyControlForms(companyIdentifier);
  const manualKeyRows = allRows.filter(isManualKeyControl);
  const excludedEntityLevelCount = manualKeyRows.filter((row) => isEntityLevelControlsBusinessProcess(row.businessProcess)).length;
  const filteredRows = manualKeyRows.filter((row) => !isEntityLevelControlsBusinessProcess(row.businessProcess));

  if (filteredRows.length === 0) {
    devLog('No eligible manual + key controls found after excluding Entity Level Controls.');
    return;
  }

  devLog(`Found ${filteredRows.length} matching manual + key controls.`);
  devLog(`Excluded ${excludedEntityLevelCount} Entity Level Controls from AI summary generation.`);

  for (const row of filteredRows) {
    const businessProcess = String(row.businessProcess || '').trim() || 'Unspecified Business Process';
    printSectionDivider(`Business Process: ${businessProcess} | Control: ${String(row.controlNumber || '').trim()}`);

    const llmResult = await requestControlSummary({
      companyIdentifier,
      businessProcess,
      control: toLlMInputRow(row),
    });

    devLog(JSON.stringify(llmResult, null, 2));
  }
}

main()
  .catch((error) => {
    console.error('Failed to generate RACM rationalisation summary.');
    if (error?.code === 'ECONNREFUSED') {
      console.error('Database connection was refused. Confirm Postgres/RDS is reachable with the host and port from backend/.env.');
      console.error(`Resolved DB host: ${process.env.DB_HOST || '(empty)'}`);
      console.error(`Resolved DB port: ${process.env.DB_PORT || '(empty)'}`);
    }
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
