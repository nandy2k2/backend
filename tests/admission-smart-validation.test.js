const test = require('node:test'), assert = require('node:assert/strict');
const { scopedIssues } = require('../controllers/admissiondynamiccontroller');

test('tab-scoped criteria check keeps only issues about that tab and its fields', () => {
  const issues = [
    { criteriaType: 'Mandatory', tab: 'Family', field: "Father's name", status: 'Fail' },
    { criteriaType: 'Mandatory', tab: 'Education', field: 'Class 12 marks', status: 'Fail' },
    { criteriaType: 'Other', tab: 'Family', field: '', status: 'Fail' },
    { criteriaType: 'Other', tab: 'Documents', field: 'Marksheet upload', status: 'Fail' },
    { criteriaType: 'Other', tab: 'Applicant Details', field: "father's NAME", status: 'Fail' }
  ];
  const kept = scopedIssues(issues, { tab: 'Family', fields: ["Father's name"], documents: false });
  assert.deepEqual(kept.map(i => `${i.tab}|${i.field}`), ["Family|Father's name", 'Family|', "Applicant Details|father's NAME"]);
  assert.deepEqual(scopedIssues(issues, { tab: 'Documents', fields: ['Documents'], documents: true }).map(i => i.field), ['Marksheet upload']);
  assert.equal(scopedIssues(issues, null).length, 5); // no scope: unchanged (existing pages)
});
