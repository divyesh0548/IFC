const { attachControlFormDocuments } = require('./racm_documents');
const { getDeficiencyResponseByFormId } = require('./deficiency_response');
const { getProcessOwnerDeclarationByFormId } = require('./process_owner_declaration');
const {
  getTemplateWithFieldsById,
  isRacmTemplateSchemaReady,
  loadDynamicFieldValuesForForm,
} = require('./racm_templates');

// A missing schema may become available after a migration. Only remember positive checks.
const readyPools = new WeakSet();

async function getTemplateData(pool, form) {
  if (!readyPools.has(pool)) {
    if (!await isRacmTemplateSchemaReady(pool)) return {};
    readyPools.add(pool);
  }
  const [template, dynamic] = await Promise.all([
    form.template_id ? getTemplateWithFieldsById(pool, form.template_id) : null,
    loadDynamicFieldValuesForForm(pool, form.form_id),
  ]);
  return template?.ok
    ? { ...dynamic, template: template.template, field_definitions: template.fields }
    : dynamic;
}

// Call only after the route has verified the user's access to this form.
async function attachRacmDetails(pool, form) {
  const [deficiency, declaration, templateData] = await Promise.all([
    getDeficiencyResponseByFormId(pool, form.form_id),
    getProcessOwnerDeclarationByFormId(pool, form.form_id),
    getTemplateData(pool, form),
    attachControlFormDocuments(pool, [form]),
  ]);
  form.deficiency_response = deficiency;
  form.process_owner_declaration = declaration;
  if (declaration?.no_furthure_submission) form.deficiency_action_status = false;
  Object.assign(form, templateData);
}

module.exports = { attachRacmDetails };
