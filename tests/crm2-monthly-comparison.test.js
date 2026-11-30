const test = require('node:test'), assert = require('node:assert/strict');
const { monthlyComparison, monthlyDetails, range, pipeline } = require('../services/crm2MonthlyComparison');
test('fills zero months, separates calendar years, and totals match the chart', async () => {
  const queries = [];
  const model = rows => ({ aggregate: async query => { queries.push(query); return rows; } });
  const result = await monthlyComparison({ Lead: model([{ _id: '2025-12', count: 12 }, { _id: '2026-02', count: 3 }]), Application: model([{ _id: '2026-01', count: 7 }, { _id: '2026-02', count: 4 }]), leadQuery: { colid: 42, academicyear: '2025-26' }, colid: 42, year: '2025-26', from: '2025-12-15', to: '2026-02-18' });
  assert.equal(result.rows.map(row => row.month).join(','), '2025-12,2026-01,2026-02');
  assert.equal(result.rows[1].leads, 0); assert.equal(result.rows[0].applications, 0);
  assert.equal(result.summary.leads, 15); assert.equal(result.summary.applications, 11); assert.equal(result.summary.averageLeads, 5);
  assert.equal(queries[0][0].$match.colid, 42); assert.equal(queries[1][0].$match.academicyear, '2025-26');
});
test('date boundaries are inclusive local days and date sources have safe fallbacks', () => {
  const stages = pipeline({ colid: 42 }, 'dateadded', 'createdAt', '2026-02-01', '2026-02-28');
  assert.equal(stages[1].$set.reportDate.$ifNull[0].$convert.input, '$dateadded');
  assert.equal(stages[1].$set.reportDate.$ifNull[1].$convert.input, '$createdAt');
  assert.equal(stages[2].$set.reportDay.$dateToString.timezone, 'Asia/Kolkata');
  assert.deepEqual(stages[3].$match.reportDay, { $gte: '2026-02-01', $lte: '2026-02-28' });
  assert.equal(stages[4].$group._id.$dateToString.format, '%Y-%m');
});
test('rejects reversed, missing or impossible date ranges before aggregation', async () => {
  assert.throws(() => range('2026-02-30', '2026-03-01'), /valid/);
  assert.throws(() => range('2026-03-02', '2026-03-01'), /after/);
  assert.throws(() => range(undefined, '2026-03-01'), /valid/);
  assert.deepEqual(range('2024-02-29', '2024-02-29'), ['2024-02']);
});
test('empty results return a complete monthly series of zeroes', async () => {
  const model = { aggregate: async () => [] };
  const result = await monthlyComparison({ Lead: model, Application: model, leadQuery: { colid: 42 }, colid: 42, year: '2026-27', from: '2026-04-01', to: '2026-06-30' });
  assert.equal(result.rows.length, 3); assert.equal(result.summary.leads, 0); assert.equal(result.summary.applications, 0);
});
test('monthly lead details retain partial-day-range boundaries, month, cohort and safe field projection', async () => {
  let query;
  const result = await monthlyDetails({ Lead: { aggregate: async stages => { query = stages; return [{ _id: 'lead1', name: 'Lead' }]; } }, leadQuery: { colid: 42, academicyear: '2026-27' }, colid: 42, year: '2026-27', from: '2026-04-15', to: '2026-05-10', month: '2026-04', kind: 'leads' });
  assert.equal(result.count, 1); assert.equal(query[0].$match.colid, 42);
  assert.deepEqual(query[3].$match.reportDay, { $gte: '2026-04-15', $lte: '2026-05-10' });
  assert.equal(query[4].$match.$expr.$eq[1], '2026-04'); assert.equal(query[5].$project.name, 1); assert.equal(query[5].$project.password, undefined);
});
test('application details use application dates and resolve linked lead only within the institution', async () => {
  let query, linkQuery;
  const result = await monthlyDetails({ Lead: { find: value => { linkQuery = value; return { select() { return this; }, lean: async () => [{ _id: 'a', name: 'Lead', email: 'a@example.com' }] }; } }, Application: { aggregate: async stages => { query = stages; return [{ _id: 'app', crmleadid: 'a', name: 'Applicant' }]; } }, leadQuery: { colid: 42 }, colid: 42, year: '2026-27', from: '2026-04-01', to: '2026-05-31', month: '2026-05', kind: 'applications' });
  assert.equal(query[0].$match.academicyear, '2026-27'); assert.equal(query[1].$set.reportDate.$ifNull[0].$convert.input, '$createdAt');
  assert.equal(query[5].$project.password, undefined); assert.equal(linkQuery.colid, 42); assert.equal(result.rows[0].linkedlead._id, 'a');
});
test('details reject invalid kinds and months outside the loaded report', async () => {
  const params = { from: '2026-04-01', to: '2026-05-10', month: '2026-06', kind: 'leads' };
  await assert.rejects(monthlyDetails(params), /within/);
  await assert.rejects(monthlyDetails({ ...params, kind: 'users' }), /Leads or Applications/);
});
test('total-card details omit the month restriction and retain the full selected date range', async () => {
  let stages;
  const result = await monthlyDetails({ Lead: { aggregate: async value => { stages = value; return [{ _id: '1' }, { _id: '2' }]; } }, leadQuery: { colid: 42 }, colid: 42, year: '2026-27', from: '2026-04-15', to: '2026-06-20', kind: 'leads' });
  assert.equal(result.count, 2); assert.equal(result.month, null);
  assert.deepEqual(stages[3].$match.reportDay, { $gte: '2026-04-15', $lte: '2026-06-20' });
  assert.equal(stages.some(stage => stage.$match?.$expr), false);
});
