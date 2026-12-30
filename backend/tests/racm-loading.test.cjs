const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { buildResolvedApproverLateralSubquery } = require('../utils/approver_assignment_resolver');
const { getTemplateWithFieldsById, RACM_FIXED_TEMPLATE_FIELDS } = require('../utils/racm_templates');

const source = fs.readFileSync(path.join(__dirname, '../controllers/control_form/control_form.js'), 'utf8');
const assignment = fs.readFileSync(path.join(__dirname, '../utils/racm_coordinator_assignment.js'), 'utf8');
const coordinator = { role: 'company_co', company_identifier: 'A', email_id: 'co@example.test' };

function createList(pool) {
  // Exercise the controller's real SQL builder without starting the application or connecting to a DB.
  const code = [
    assignment.slice(assignment.indexOf('const VALID_RACM_PROCESS'), assignment.indexOf('function isTruthyFlag')),
    source.slice(source.indexOf('function parseActiveFilter'), source.indexOf('function buildSentForApprovalEmail')),
    source.slice(source.indexOf('const RACM_ACCESS_ROLES'), source.indexOf('async function getRacmAccessError')),
    source.slice(source.indexOf('async function getControlFormsStats'), source.indexOf('async function downloadDocument')),
    '({ getControlFormsForList, getControlFormsStats })',
  ].join('\n');
  return vm.runInNewContext(code, {
    pool, buildResolvedApproverLateralSubquery, console,
    CONTROLS_REMINDER_JOIN_SQL: '', CONTROLS_REMINDER_SELECT_SQL: '',
    controlFormsUtcOverridesSql: () => '',
  });
}

test('management pages combine counts and options, and only check sample presence on returned rows', async () => {
  const calls = [];
  const api = createList({ async query(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('AS total,')) {
      return { rows: [{ total: 4, action_required_count: 2, conclusion_options: ['None', 'Effective'] }] };
    }
    return { rows: [{ form_id: 'F1' }] };
  } });
  const result = await api.getControlFormsForList({
    user: coordinator, query: { page: '2', page_size: '1', view: 'table', conclusion: 'Effective' },
  });
  assert.equal(calls.length, 3);
  assert.equal(result.rows[0].has_sample_doc, true);
  assert.equal(result.total, 4);
  assert.equal(result.summary.action_required_count, 2);
  assert.deepEqual([...result.summary.conclusion_options], ['Effective', 'None']);
  for (const { sql } of calls.slice(0, 2)) {
    assert.match(sql, /coordinator_unit_assignments/);
    assert.doesNotMatch(sql, /cf\.\*|approver_assignments|controls_reminder|racm_docs/);
  }
  assert.deepEqual([...calls[1].params], ['A', coordinator.email_id, 'Effective', 1, 1]);
  assert.deepEqual([...calls[2].params[0]], ['F1']);
});

test('assignment dropdowns enforce eligibility and coordinator scope without joining display data', async () => {
  const calls = [];
  const api = createList({ async query(sql, params) {
    calls.push({ sql, params });
    return { rows: [] };
  } });
  await api.getControlFormsForList({
    user: coordinator, query: { view: 'filters', company_identifier: 'OTHER' },
  }, { assignmentEligibleOnly: true });
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /cf.due_date IS NOT NULL/);
  assert.match(calls[0].sql, /cf.reminder_frequency/);
  assert.match(calls[0].sql, /coordinator_unit_assignments/);
  assert.doesNotMatch(calls[0].sql, /JOIN|cf\.\*/);
  assert.deepEqual([...calls[0].params], ['A', coordinator.email_id]);
});

test('home stats use the authenticated owner and a single scoped aggregate', async () => {
  const calls = [];
  const api = createList({ async query(sql, params) {
    calls.push({ sql, params });
    return { rows: [{ total_racms: 2, approved_racms: 1, rejected_racms: 1 }] };
  } });
  const user = { role: 'user', company_identifier: 'A', email_id: 'owner@example.test' };
  const response = await api.getControlFormsStats({ user, query: { active: 'true' } }, {
    status(code) { assert.equal(code, 200); return this; },
    json(data) { return data; },
  });
  assert.equal(response.data.totalRacms, 2);
  assert.equal(response.data.approvedRacms, 1);
  assert.equal(response.data.rejectedRacms, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual([...calls[0].params], ['A', user.email_id]);
  assert.match(calls[0].sql, /cf.active = TRUE/);
  assert.match(calls[0].sql, /cf.control_owner/);
  assert.doesNotMatch(calls[0].sql, /JOIN/);
});

test('a current template is read without writes and only missing fields are repaired', async () => {
  const fields = new Map();
  let writes = 0;
  const db = { async query(sql, args) {
    if (sql.includes('FROM racm_templates')) return { rows: [{ id: 7 }] };
    if (sql.includes('FROM control_forms')) return { rows: [{ count: 3 }] };
    if (sql.includes('FROM racm_template_fields')) return { rows: [...fields.values()] };
    assert.match(sql, /INSERT INTO racm_template_fields/);
    writes++;
    const [template_id, field_key, label, section_key, display_order, excel_keywords] = args;
    fields.set(field_key, { template_id, field_key, label, section_key, display_order,
      excel_keywords, is_fixed: true, is_locked: true });
    return { rows: [] };
  } };
  await getTemplateWithFieldsById(db, 7);
  assert.equal(writes, RACM_FIXED_TEMPLATE_FIELDS.length);
  writes = 0;
  const current = await getTemplateWithFieldsById(db, 7);
  assert.equal(current.fields.length, RACM_FIXED_TEMPLATE_FIELDS.length);
  assert.equal(writes, 0);
  fields.delete('area');
  await getTemplateWithFieldsById(db, 7);
  assert.equal(writes, 1);
  assert.ok(fields.has('area'));
});
