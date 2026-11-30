const test = require('node:test'), assert = require('node:assert/strict');
test('utmsource report uses scoped masters and linked lead utmsources with matching drilldown counts', async () => {
  const queries = [], projections = [];
  const applications = [
    { _id: 'a1', crmleadid: 'l1', paymentstatus: 'Paid', paidamount: 100 },
    { _id: 'a2', crmleadid: 'l2', paymentstatus: 'INITIATED', applicationfeeamount: 100 },
    { _id: 'a3', crmleadid: 'foreign', paymentstatus: 'Pending', applicationfeeamount: 100 },
    { _id: 'a4', crmleadid: 'l3', paymentstatus: 'Pending', applicationfeeamount: 100 }
  ];
  const linked = [{ _id: 'l1', name: 'One', utmsource: ' Website ' }, { _id: 'l2', name: 'Two', utmsource: 'WEBSITE' }, { _id: 'l3', name: 'Three', utmsource: 'Legacy' }];
  const Lead = { find(query) { queries.push(query); return { select(value) { projections.push(value); return this; }, lean: async () => linked }; } };
  const UtmSource = { find(query) { queries.push(query); return { select() { return this; }, lean: async () => [{ name: 'Website' }, { name: 'Unused' }] }; } };
  const params = { Application: { aggregate: async stages => { queries.push(stages[0].$match); return applications.map(row => ({ ...row })); } }, Lead, UtmSource, colid: 42, year: '2026-27', dimension: 'utmsource', from: '2026-04-01', to: '2026-06-30' };
  const report = await applicationBreakdown(params);
  assert.equal(report.summary.total, 4);
  assert.equal(report.rows.find(row => row.id === 'utmsource:website').total, 2);
  assert.equal(report.rows.find(row => row.id === 'utmsource:unused').total, 0);
  assert.equal(report.rows.find(row => row.id === 'utmsource:legacy').total, 1);
  assert.equal(report.rows.find(row => row.id === 'utmsource:').label, 'Unassigned');
  for (const group of report.rows) for (const metric of ['total', 'submitted', 'paid', 'initiatedUnpaid', 'notInitiatedUnpaid']) {
    const details = await applicationBreakdownDetails({ ...params, group: group.id, metric });
    assert.equal(details.count, group[metric]);
    assert.ok(details.rows.every(row => row.paymentdetails === undefined));
    if (group.id !== 'utmsource:') assert.ok(details.rows.every(row => row.linkedlead));
  }
  assert.ok(queries.every(query => query.colid === 42));
  assert.ok(projections.every(value => value.includes('utmsource') && !value.includes('password')));
});
const { applicationBreakdown, applicationBreakdownDetails, summarize } = require('../services/crm2ApplicationBreakdown');
test('source report uses scoped masters and linked lead sources with matching drilldown counts', async () => {
  const queries = [], projections = [];
  const applications = [
    { _id: 'a1', crmleadid: 'l1', paymentstatus: 'Paid', paidamount: 100 },
    { _id: 'a2', crmleadid: 'l2', paymentstatus: 'INITIATED', applicationfeeamount: 100 },
    { _id: 'a3', crmleadid: 'foreign', paymentstatus: 'Pending', applicationfeeamount: 100 },
    { _id: 'a4', crmleadid: 'l3', paymentstatus: 'Pending', applicationfeeamount: 100 }
  ];
  const linked = [{ _id: 'l1', name: 'One', source: ' Website ' }, { _id: 'l2', name: 'Two', source: 'WEBSITE' }, { _id: 'l3', name: 'Three', source: 'Legacy' }];
  const Lead = { find(query) { queries.push(query); return { select(value) { projections.push(value); return this; }, lean: async () => linked }; } };
  const Source = { find(query) { queries.push(query); return { select() { return this; }, lean: async () => [{ name: 'Website' }, { name: 'Unused' }] }; } };
  const params = { Application: { aggregate: async stages => { queries.push(stages[0].$match); return applications.map(row => ({ ...row })); } }, Lead, Source, colid: 42, year: '2026-27', dimension: 'source', from: '2026-04-01', to: '2026-06-30' };
  const report = await applicationBreakdown(params);
  assert.equal(report.summary.total, 4);
  assert.equal(report.rows.find(row => row.id === 'source:website').total, 2);
  assert.equal(report.rows.find(row => row.id === 'source:unused').total, 0);
  assert.equal(report.rows.find(row => row.id === 'source:legacy').total, 1);
  assert.equal(report.rows.find(row => row.id === 'source:').label, 'Unassigned');
  for (const group of report.rows) for (const metric of ['total', 'submitted', 'paid', 'initiatedUnpaid', 'notInitiatedUnpaid']) {
    const details = await applicationBreakdownDetails({ ...params, group: group.id, metric });
    assert.equal(details.count, group[metric]);
    assert.ok(details.rows.every(row => row.paymentdetails === undefined));
    if (group.id !== 'source:') assert.ok(details.rows.every(row => row.linkedlead));
  }
  assert.ok(queries.every(query => query.colid === 42));
  assert.ok(projections.every(value => value.includes('source') && !value.includes('password')));
});
const rows = [
  { _id: 'a', formid: 'f1', programcode: 'P1', programapplied: 'BCA', applicationstatus: 'Draft', paymentstatus: 'Pending', applicationfeeamount: 100 },
  { _id: 'b', formid: 'f1', programcode: 'P1', programapplied: 'BCA', applicationstatus: 'Applied', paymentstatus: 'INITIATED', applicationfeeamount: 100, paymentdetails: { initiation: { id: 'x' } } },
  { _id: 'c', formid: 'f1', programcode: 'P2', programapplied: 'MCA', applicationstatus: 'Applied', paymentstatus: 'Paid', paidamount: 100 },
  { _id: 'd', formid: 'f2', programcode: 'P2', programapplied: 'MCA', enrollmentstatus: 'Enrolled', paymentstatus: 'Not Required', applicationfeeamount: 0 },
  { _id: 'e', formid: 'f2', programcode: 'P2', programapplied: 'MCA', applicationstatus: 'Draft', paymentstatus: 'Failed', applicationfeeamount: 100 },
  { _id: 'f', formid: 'legacy', programcode: 'P2', programapplied: 'MCA', applicationstatus: 'Applied', paymentstatus: 'Not Required' }
];
test('form metrics are consistent and include zero-count masters and unmatched legacy forms', () => {
  const report = summarize(rows, [{ formid: 'f1', title: 'Form One' }, { formid: 'f2', title: 'Form Two' }, { formid: 'empty', title: 'Empty Form' }], 'form');
  assert.deepEqual(report.summary, { total: 6, submitted: 4, paid: 1, initiatedUnpaid: 2, notInitiatedUnpaid: 1 });
  assert.equal(report.rows.find(row => row.id === 'form:empty').total, 0);
  assert.equal(report.rows.find(row => row.id === 'form:legacy').total, 1);
  assert.equal(report.rows.find(row => row.id === 'form:f1').paid, 1);
});
test('publisher metrics use Publisher master and current lead assignments, retain unassigned records, and reconcile every drilldown', async () => {
  const queries = [], fields = [];
  const applications = [
    { _id: 'app1', crmleadid: 'l1', paymentstatus: 'Paid', paidamount: 100 },
    { _id: 'app2', crmleadid: 'l2', paymentstatus: 'Pending', applicationfeeamount: 100 },
    { _id: 'app3', crmleadid: 'l3', paymentstatus: 'INITIATED', applicationfeeamount: 100 },
    { _id: 'app4', crmleadid: 'foreign', paymentstatus: 'Pending', applicationfeeamount: 100 }
  ];
  const linked = [{ _id: 'l1', name: 'One', publisher: 'Same Name', publisheremail: 'A@EXAMPLE.COM' }, { _id: 'l2', name: 'Two', publisher: 'Same Name', publisheremail: 'a@example.com' }, { _id: 'l3', name: 'Three', publisher: 'Same Name', publisheremail: 'b@example.com' }];
  const Lead = { find(query) { queries.push(query); return { select(value) { fields.push(value); return this; }, lean: async () => linked }; } };
  const Publisher = { find(query) { queries.push(query); return { select() { return this; }, lean: async () => [{ name: 'Same Name', email: 'a@example.com' }, { name: 'Same Name', email: 'b@example.com' }, { name: 'Zero', email: 'zero@example.com' }] }; } };
  const params = { Application: { aggregate: async stages => { queries.push(stages[0].$match); return applications.map(row => ({ ...row })); } }, Lead, Publisher, colid: 42, year: '2026-27', dimension: 'publisher', from: '2026-04-01', to: '2026-06-30' };
  const report = await applicationBreakdown(params);
  assert.equal(report.summary.total, 4); assert.equal(report.rows.find(row => row.id === 'publisher:a@example.com').total, 2);
  assert.equal(report.rows.find(row => row.id === 'publisher:b@example.com').total, 1); assert.equal(report.rows.find(row => row.id === 'publisher:zero@example.com').total, 0);
  assert.equal(report.rows.find(row => row.label === 'Unassigned').total, 1); assert.ok(queries.every(query => query.colid === 42));
  assert.ok(fields.every(value => value.includes('publisher') && value.includes('publisheremail') && !value.includes('password')));
  for (const metric of ['total', 'submitted', 'paid', 'initiatedUnpaid', 'notInitiatedUnpaid']) {
    const details = await applicationBreakdownDetails({ ...params, group: 'publisher:a@example.com', metric });
    assert.equal(details.count, report.rows.find(row => row.id === 'publisher:a@example.com')[metric]);
    assert.ok(details.rows.every(row => row.publisheremail === 'a@example.com' && row.linkedlead && row.paymentdetails === undefined));
  }
});
test('programs group by code and missing program records do not group by applicant name', () => {
  const report = summarize([...rows, { name: 'Applicant A' }, { name: 'Applicant B' }], [{ program: 'Other Program', programcode: 'P3' }], 'program');
  assert.equal(report.rows.find(row => row.id === 'code:P1').total, 2);
  assert.equal(report.rows.find(row => row.id === 'name:').total, 2);
  assert.equal(report.rows.find(row => row.id === 'code:P3').total, 0);
});
test('reports scope both masters and applications by institution and the selected academic year', async () => {
  const calls = [];
  const model = { find(query) { calls.push(query); return { select() { return this; }, lean: async () => [] }; } };
  const Application = { aggregate: async query => { calls.push(query[0].$match); assert.equal(query[3].$match.reportDay.$gte, '2026-04-15'); return []; } };
  await applicationBreakdown({ Application, Form: model, Program: model, colid: 42, year: '2026-27', dimension: 'program', from: '2026-04-15', to: '2026-06-10' });
  assert.ok(calls.every(query => query.colid === 42)); assert.ok(calls.some(query => query.year === '2026-27')); assert.ok(calls.some(query => query.academicyear === '2026-27'));
});
test('every form detail metric reconciles to its displayed summary count without returning gateway data', async () => {
  const report = summarize(rows, [], 'form');
  for (const metric of ['total', 'submitted', 'paid', 'initiatedUnpaid', 'notInitiatedUnpaid']) {
    const result = await applicationBreakdownDetails({ Application: { aggregate: async () => rows }, Lead: {}, colid: 42, year: '2026-27', dimension: 'form', from: '2026-04-01', to: '2026-06-30', group: 'form:f1', metric });
    assert.equal(result.count, report.rows.find(row => row.id === 'form:f1')[metric]);
    assert.ok(result.rows.every(row => row.paymentdetails === undefined));
  }
});
test('invalid metrics and dimensions are rejected before querying', async () => {
  const params = { from: '2026-04-01', to: '2026-04-30', dimension: 'form' };
  await assert.rejects(applicationBreakdownDetails({ ...params, metric: '__proto__' }), /Invalid/);
  await assert.rejects(applicationBreakdown({ ...params, dimension: 'arbitrary' }), /form or program/);
});
test('counsellor summary and all detail metrics use current linked-lead assignments, email identity and tenant scope', async () => {
  const queries = [], selections = [];
  const applications = [
    { _id: 'app1', crmleadid: 'lead1', paymentstatus: 'Paid', paidamount: 100 },
    { _id: 'app2', crmleadid: 'lead2', paymentstatus: 'Pending', applicationfeeamount: 100 },
    { _id: 'app3', crmleadid: 'lead3', paymentstatus: 'INITIATED', applicationfeeamount: 100 },
    { _id: 'app4', crmleadid: 'foreign-lead', paymentstatus: 'Pending', applicationfeeamount: 100 }
  ];
  const linked = [
    { _id: 'lead1', name: 'Lead One', counsellorname: 'Same Name', counselloremail: 'A@EXAMPLE.COM' },
    { _id: 'lead2', name: 'Lead Two', counsellorname: 'Same Name', counselloremail: 'a@example.com' },
    { _id: 'lead3', name: 'Lead Three', counsellorname: 'Same Name', counselloremail: 'b@example.com' }
  ];
  const Lead = { find(query) { queries.push(query); return { select(fields) { selections.push(fields); return this; }, lean: async () => linked }; } };
  const User = { find(query) { queries.push(query); return { select() { return this; }, lean: async () => [{ name: 'Same Name', email: 'a@example.com' }, { name: 'Same Name', email: 'b@example.com' }, { name: 'No Applications', email: 'zero@example.com' }] }; } };
  const params = { Application: { aggregate: async stages => { queries.push(stages[0].$match); return applications.map(row => ({ ...row })); } }, Lead, User, colid: 42, year: '2026-27', dimension: 'counsellor', from: '2026-04-01', to: '2026-06-30' };
  const report = await applicationBreakdown(params);
  assert.equal(report.summary.total, 4); assert.equal(report.rows.find(row => row.id === 'counsellor:a@example.com').total, 2);
  assert.equal(report.rows.find(row => row.id === 'counsellor:b@example.com').total, 1);
  assert.equal(report.rows.find(row => row.label === 'Unassigned').total, 1);
  assert.equal(report.rows.find(row => row.id === 'counsellor:zero@example.com').total, 0);
  assert.ok(queries.every(query => query.colid === 42)); assert.ok(selections.every(fields => fields.includes('counselloremail') && !fields.includes('password')));
  for (const metric of ['total', 'submitted', 'paid', 'initiatedUnpaid', 'notInitiatedUnpaid']) {
    const details = await applicationBreakdownDetails({ ...params, group: 'counsellor:a@example.com', metric });
    assert.equal(details.count, report.rows.find(row => row.id === 'counsellor:a@example.com')[metric]);
    assert.ok(details.rows.every(row => row.counselloremail === 'a@example.com' && row.linkedlead && row.paymentdetails === undefined));
  }
});
test('agent metrics use Agent master and current lead assignments, retain unassigned records, and reconcile every drilldown', async () => {
  const queries = [], fields = [];
  const applications = [
    { _id: 'app1', crmleadid: 'l1', paymentstatus: 'Paid', paidamount: 100 },
    { _id: 'app2', crmleadid: 'l2', paymentstatus: 'Pending', applicationfeeamount: 100 },
    { _id: 'app3', crmleadid: 'l3', paymentstatus: 'INITIATED', applicationfeeamount: 100 },
    { _id: 'app4', crmleadid: 'foreign', paymentstatus: 'Pending', applicationfeeamount: 100 }
  ];
  const linked = [{ _id: 'l1', name: 'One', agentname: 'Same Name', agentemail: 'A@EXAMPLE.COM' }, { _id: 'l2', name: 'Two', agentname: 'Same Name', agentemail: 'a@example.com' }, { _id: 'l3', name: 'Three', agentname: 'Same Name', agentemail: 'b@example.com' }];
  const Lead = { find(query) { queries.push(query); return { select(value) { fields.push(value); return this; }, lean: async () => linked }; } };
  const Agent = { find(query) { queries.push(query); return { select() { return this; }, lean: async () => [{ name: 'Same Name', email: 'a@example.com' }, { name: 'Same Name', email: 'b@example.com' }, { name: 'Zero', email: 'zero@example.com' }] }; } };
  const params = { Application: { aggregate: async stages => { queries.push(stages[0].$match); return applications.map(row => ({ ...row })); } }, Lead, Agent, colid: 42, year: '2026-27', dimension: 'agent', from: '2026-04-01', to: '2026-06-30' };
  const report = await applicationBreakdown(params);
  assert.equal(report.summary.total, 4); assert.equal(report.rows.find(row => row.id === 'agent:a@example.com').total, 2);
  assert.equal(report.rows.find(row => row.id === 'agent:b@example.com').total, 1); assert.equal(report.rows.find(row => row.id === 'agent:zero@example.com').total, 0);
  assert.equal(report.rows.find(row => row.label === 'Unassigned').total, 1); assert.ok(queries.every(query => query.colid === 42));
  assert.ok(fields.every(value => value.includes('agentname') && value.includes('agentemail') && !value.includes('password')));
  for (const metric of ['total', 'submitted', 'paid', 'initiatedUnpaid', 'notInitiatedUnpaid']) {
    const details = await applicationBreakdownDetails({ ...params, group: 'agent:a@example.com', metric });
    assert.equal(details.count, report.rows.find(row => row.id === 'agent:a@example.com')[metric]);
    assert.ok(details.rows.every(row => row.agentemail === 'a@example.com' && row.linkedlead && row.paymentdetails === undefined));
  }
});
