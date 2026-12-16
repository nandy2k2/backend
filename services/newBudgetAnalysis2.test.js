const { test } = require('node:test');
const assert = require('node:assert/strict');
const { enrich } = require('./newBudgetAnalysis2');
test('saved institution wins; missing institution resolves from submitter; unknown/ambiguous remain visible', () => {
  const rows = enrich([{institution:'Saved',submittedby:'x'}, {submittedby:' A@EXAMPLE.COM '}, {submittedby:'missing'}, {submittedby:'duplicate'}], [{email:'a@example.com',institution:'College'}, {email:'duplicate',institution:'One'}, {email:'duplicate',institution:'Two'}]);
  assert.deepEqual(rows.map(row=>row.institution), ['Saved','College','Institution not specified','Institution not specified']);
});
