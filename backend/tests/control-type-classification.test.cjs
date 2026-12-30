const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  classifyControlType,
  canonicalControlTypeLabel,
  getAllowedClassificationValues,
} = require('../utils/control_classification_allowed_values');

test('dashboard automation aliases map to Automated, including imported formatting', () => {
  for (const label of [
    'Automated through Dashboard  ',
    'Automated- Through Dashboard  ',
    '  AUTOMATED  THROUGH   DASHBOARD',
    'Automated\u2013Through\u00a0Dashboard',
  ]) {
    assert.equal(classifyControlType(label), 'automated');
    assert.equal(canonicalControlTypeLabel(label), 'Automated');
  }
});

test('manual, semi-automated and existing automated labels stay distinct', () => {
  assert.equal(classifyControlType(' Manual '), 'manual');
  assert.equal(classifyControlType('Semi-Automated'), 'semiAutomated');
  assert.equal(classifyControlType('semi automated'), 'semiAutomated');
  assert.equal(classifyControlType('Automated'), 'automated');
  assert.equal(classifyControlType('Automative'), 'automated');
  for (const label of getAllowedClassificationValues('control_type_ma')) {
    assert.notEqual(classifyControlType(label), 'unclassified', label);
  }
});

test('empty and unrecognized descriptions are not classified by a partial match', () => {
  for (const label of [null, '', 'Not automated', 'Automated through another system', 'Manual review']) {
    assert.equal(classifyControlType(label), 'unclassified');
    assert.equal(canonicalControlTypeLabel(label), label);
  }
});
