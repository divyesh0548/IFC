const RACM_EXPORT_COLUMNS = [
  ['company_name', 'Company Name', 'c.company_name'],
  ['unit_name', 'Unit Name', "NULLIF(TRIM(cum.unit_name), '')"],
  ['business_process', 'Business Process', 'cf.business_process'],
  ['financial_year', 'Financial Year', 'cf.financial_year'],
  ['control_number', 'Control Number', 'cf.control_number'],
  ['area', 'Area', 'cf.area'],
  ['risk_heat', 'Risk Heat', 'cf.risk_heat'],
  ['sub_process', 'Sub Process', 'cf.sub_process'],
  ['risk_description', 'Risk Description', 'cf.risk_description'],
  ['whether_fraud_risks_exist', 'Whether Fraud Risks Exist', 'cf.whether_fraud_risks_exist'],
  ['control_objective', 'Control Objective', 'cf.control_objective'],
  ['standard_control_description', 'Standard Control Description', 'cf.standard_control_description'],
  ['process_walkthrough', 'Process Activity and Walkthrough Details', 'cf.process_walkthrough'],
  ['control_type_fo', 'Type of Control (Operational/Financial)', 'cf.control_type_fo'],
  ['control_relies_on_ipe', 'Does the Control Rely on IPE?', 'cf.control_relies_on_ipe'],
  ['ipe_reference', 'IPE Reference', 'cf.ipe_reference'],
  ['audit_evidence_accuracy', 'Audit Evidence Accuracy and Completeness', 'cf.audit_evidence_accuracy'],
  ['nature_of_control', 'Nature of Control', 'cf.nature_of_control'],
  ['control_type_ma', 'Type of Control (Manual/Automated)', 'cf.control_type_ma'],
  ['key_control', 'Key Control', 'cf.key_control'],
  ['application_name', 'Application Name', 'cf.application_name'],
  ['control_frequency', 'Control Frequency', 'cf.control_frequency'],
  ['sample_size', 'Sample Size', 'cf.sample_size'],
  ['sample_required', 'Sample Required', 'cf.sample_required'],
  ['control_performer', 'Control Performer', 'cf.control_performer'],
  ['control_owner', 'Process Owner', 'cf.control_owner'],
  ['status', 'Approval Status', 'cf.status'],
  ['control_design_procs', 'Procedures to Evaluate Design and Implementation', 'cf.control_design_procs'],
  ['control_design_conclusion', 'Conclusion on Design of Control', 'cf.control_design_conclusion'],
  ['design_deficiency_desc', 'Description of Deficiency in Control Design', 'cf.design_deficiency_desc'],
].map(([key, label, expression]) => ({ key, label, expression }));

async function getRacmExportData(client, {
  joinsSql = '',
  whereSql,
  queryParams = [],
  includeAll = false,
}) {
  const statusFilter = includeAll
    ? ''
    : `AND LOWER(TRIM(COALESCE(cf.status, ''))) = 'approved'`;
  const selectedFields = RACM_EXPORT_COLUMNS
    .map(({ key, expression }) => `${expression} AS ${key}`)
    .join(',\n        ');
  const result = await client.query(
    `
      SELECT
        cf.form_id AS _form_id,
        cf.template_id AS _template_id,
        cf.company_identifier AS _company_identifier,
        cf.unit_id AS _unit_id,
        ${selectedFields}
      FROM control_forms cf
      LEFT JOIN companies c
        ON c.company_identifier = cf.company_identifier
      LEFT JOIN company_unit_master cum
        ON cum.company_identifier = cf.company_identifier
       AND cum.unit_id = cf.unit_id
      ${joinsSql}
      WHERE ${whereSql}
        ${statusFilter}
      ORDER BY cf.company_identifier, cum.unit_name NULLS LAST, cf.unit_id, cf.control_number, cf.form_id
    `,
    queryParams
  );
  const records = result.rows;
  if (records.length === 0) {
    return {
      records: [],
      columns: RACM_EXPORT_COLUMNS.map(({ key, label }) => ({ key, label })),
      customFields: [],
    };
  }

  const formIds = records.map((record) => record._form_id);
  const [fieldsResult, templatesResult] = await Promise.all([
    client.query(
    `
      SELECT DISTINCT
        rtf.id AS field_id,
        rtf.field_key,
        rtf.label,
        rtf.section_key,
        rtf.display_order,
        rt.template_name,
        NULLIF(TRIM(cum.unit_name), '') AS unit_name
      FROM control_forms cf
      INNER JOIN racm_template_fields rtf
        ON rtf.template_id = cf.template_id
       AND rtf.is_fixed = FALSE
      LEFT JOIN racm_templates rt
        ON rt.id = cf.template_id
      LEFT JOIN company_unit_master cum
        ON cum.company_identifier = cf.company_identifier
       AND cum.unit_id = cf.unit_id
      WHERE cf.form_id = ANY($1::text[])
      ORDER BY rtf.section_key, rtf.display_order, rtf.id,
        rt.template_name, unit_name
    `,
    [formIds]
    ),
    client.query(
      `
        SELECT DISTINCT cf.template_id,
          COALESCE(NULLIF(TRIM(rt.template_name), ''), 'Template ' || cf.template_id::text) AS template_name
        FROM control_forms cf
        LEFT JOIN racm_templates rt ON rt.id = cf.template_id
        WHERE cf.form_id = ANY($1::text[])
        ORDER BY template_name
      `,
      [formIds]
    ),
  ]);
  const customFieldsByLabel = new Map();
  for (const field of fieldsResult.rows) {
    const label = String(field.label || field.field_key || 'Custom Field');
    const grouped = customFieldsByLabel.get(label) || {
      field_id: field.field_id,
      field_ids: [],
      field_key: field.field_key,
      label,
      section_key: field.section_key,
      display_order: Number(field.display_order || 0),
      template_names: [],
      unit_name: field.unit_name,
    };
    grouped.field_ids.push(String(field.field_id));
    if (field.template_name && !grouped.template_names.includes(field.template_name)) {
      grouped.template_names.push(field.template_name);
    }
    customFieldsByLabel.set(label, grouped);
  }
  const customFields = [...customFieldsByLabel.values()];
  const valuesResult = await client.query(
    `
      SELECT form_id, template_field_id AS field_id, value_text
      FROM racm_field_values
      WHERE form_id = ANY($1::text[])
    `,
    [formIds]
  );
  const valuesByForm = new Map();
  for (const value of valuesResult.rows) {
    const formValues = valuesByForm.get(value.form_id) || {};
    formValues[String(value.field_id)] = value.value_text ?? '';
    valuesByForm.set(value.form_id, formValues);
  }

  const [sampleDocsResult, userDocsResult] = await Promise.all([
    client.query('SELECT form_id, sample_doc AS s3_key FROM sample_docs WHERE form_id = ANY($1::text[]) AND NULLIF(TRIM(sample_doc), \'\') IS NOT NULL ORDER BY id', [formIds]),
    client.query('SELECT form_id, doc_uploaded_by_user AS s3_key FROM racm_docs WHERE form_id = ANY($1::text[]) AND NULLIF(TRIM(doc_uploaded_by_user), \'\') IS NOT NULL ORDER BY id', [formIds]),
  ]);
  const urlsByForm = new Map();
  for (const [kind, result] of [['sample', sampleDocsResult], ['user', userDocsResult]]) {
    for (const doc of result.rows) {
      try {
        const fileName = String(doc.s3_key).split(/[\\/]/).pop() || 'Document';
        const safeDownloadName = fileName.replace(/["\\\r\n]/g, '_');
        const url = await getPresignedUrl(doc.s3_key, 604800, {
          responseContentDisposition: `attachment; filename="${safeDownloadName}"`,
        });
        const current = urlsByForm.get(doc.form_id) || { sample: [], user: [] };
        current[kind].push({ url, name: fileName });
        urlsByForm.set(doc.form_id, current);
      } catch (error) {
        console.warn(`RACM export document URL unavailable for ${doc.form_id}:`, error.message);
      }
    }
  }

  return {
    records: records.map((record) => {
      const exportedRecord = Object.fromEntries(
        RACM_EXPORT_COLUMNS.map(({ key }) => [key, record[key] ?? ''])
      );
      return {
        ...exportedRecord,
        custom_values: valuesByForm.get(record._form_id) || {},
        sample_document_links: urlsByForm.get(record._form_id)?.sample || [],
        user_document_links: urlsByForm.get(record._form_id)?.user || [],
      };
    }),
    columns: RACM_EXPORT_COLUMNS.map(({ key, label }) => ({ key, label })),
    customFields,
    templateInfo: {
      count: templatesResult.rows.length,
      templates: templatesResult.rows.map((template) => template.template_name),
    },
  };
}

module.exports = { getRacmExportData, RACM_EXPORT_COLUMNS };
const { getPresignedUrl } = require('./s3Upload');
