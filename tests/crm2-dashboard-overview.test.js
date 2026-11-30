const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
function setup() {
  const queries = [], module = { exports: {} };
  const model = label => ({ find(query) { queries.push({ label, query }); return { select() { return this; }, lean: async () => [] }; } });
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../services/crm2DashboardOverview.js'), 'utf8'), {
    module, require: name => name === './crm2ApplicationMetrics' ? require('../services/crm2ApplicationMetrics') : name.endsWith('crm2campaignds') ? { Delivery: model('campaign') } : model(name.includes('bulkemail') ? 'bulk' : 'application')
  });
  return { ...module.exports, queries };
}
test('lead tracking is deduplicated per lead and separates unopened from no sent records', () => {
  const { summarize } = setup();
  const result = summarize([{ _id: 'a', email: 'A@example.com' }, { _id: 'b', email: 'b@example.com' }, { _id: 'c', email: 'c@example.com' }], [
    { lead: 'a', address: 'a@example.com', openedat: '2026-11-20T10:00:00Z' },
    { recipientid: 'a', recipientemail: 'a@example.com', opened: 'Yes', openedat: '2026-11-21T10:00:00Z' },
    { lead: 'b', address: 'b@example.com' }
  ], []);
  assert.equal(result.leadVerification.total, 3); assert.equal(result.leadVerification.verified, 1);
  assert.equal(result.leadVerification.unverified, 1); assert.equal(result.leadVerification.noRecords, 1);
  assert.equal(result.leads[0].emailopenedat, '2026-11-21T10:00:00Z');
  assert.equal(result.leads[1].verificationstatus, 'Unverified'); assert.equal(result.leads[2].verificationstatus, 'No records');
});
test('paid applications are counted once, normalized by mode, with missing mode explicit', () => {
  const { summarize } = setup();
  const result = summarize([], [], [
    { _id: 'a', paymentstatus: 'SUCCESS', paidamount: 100, paymentdetails: { payment_mode: 'upi' } },
    { _id: 'b', paymentstatus: 'Paid', paidamount: 200, paymentdetails: { payMode: 'UPI' } },
    { _id: 'c', paymentstatus: 'Paid', paidamount: 500 },
    { _id: 'd', paymentstatus: 'Failed', paidamount: 100, paymentdetails: { mode: 'Cash' } },
    { _id: 'e', provisionalpaymentstatus: 'SUCCESS', provisionalpaidamount: 300 }
  ]);
  assert.equal(result.paidApplications.length, 3);
  const upi = result.applicationPaymentModes.find(row => row.label === 'UPI'); assert.equal(upi.total, 2); assert.equal(upi.amount, 300);
  assert.equal(result.applicationPaymentModes.find(row => row.label === 'Not recorded').total, 1);
});
test('all reads are colid scoped, application year scoped, and tracking includes only sent emails', async () => {
  const { loadOverview, queries } = setup(); await loadOverview(42, '2026-27', [{ _id: 'a', email: 'a@example.com' }]);
  assert.equal(queries.length, 3);
  queries.forEach(row => assert.equal(row.query.colid, 42));
  assert.equal(queries.find(row => row.label === 'application').query.academicyear, '2026-27');
  assert.equal(String(queries.find(row => row.label === 'campaign').query.mode), '/^email$/i');
  assert.equal(String(queries.find(row => row.label === 'campaign').query.status), '/^sent$/i');
  assert.equal(queries.find(row => row.label === 'bulk').query.module, 'CRM');
});
test('empty data and gateway payment modes are handled without invented payment methods', () => {
  const { summarize, paymentMode } = setup();
  assert.equal(summarize([], [], []).leadVerification.total, 0);
  assert.equal(paymentMode({ payment_method: { upi: { upi_id: 'example' } } }), 'UPI');
  assert.equal(paymentMode({ paymentMode: 'CC' }), 'Credit card');
  assert.equal(paymentMode(null), 'Not recorded');
});
test('unpaid applications separate actual attempts from default pending, excluding paid and free rows', () => {
  const { summarize } = setup();
  const result = summarize([], [], [
    { _id: 'a', paymentstatus: 'Pending', applicationfeeamount: 500 },
    { _id: 'b', paymentstatus: 'INITIATED', applicationfeeamount: 500 },
    { _id: 'c', paymentstatus: 'FAILED', applicationfeeamount: 500 },
    { _id: 'd', paymentstatus: 'Pending', applicationfeeamount: 500, paymentdetails: { initiation: { order: '123' } } },
    { _id: 'e', paymentstatus: 'SUCCESS', paidamount: 500, applicationfeeamount: 500 },
    { _id: 'f', paymentstatus: 'Not Required', applicationfeeamount: 0 }
  ]);
  assert.equal(result.unpaidSummary.total, 4); assert.equal(result.unpaidSummary.initiated, 3); assert.equal(result.unpaidSummary.notInitiated, 1);
  assert.equal(result.paidApplications.length, 1); assert.equal(result.unpaidApplications[0].paymentattempt, 'Not initiated');
});
test('enrollment totals and program breakdown use Enrolled only, independently of payment status', () => {
  const { summarize } = setup();
  const result = summarize([], [], [
    { _id: 'a', enrollmentstatus: 'Enrolled', programapplied: 'BCA', programcode: '012' },
    { _id: 'b', enrollmentstatus: 'enrolled', programapplied: 'BCA', programcode: '012' },
    { _id: 'c', enrollmentstatus: 'Enrolled', programapplied: 'MCA', programcode: '013' },
    { _id: 'd', enrollmentstatus: 'Partially Enrolled', programapplied: 'BCA', programcode: '012' },
    { _id: 'e', enrollmentstatus: 'Hold', programapplied: 'BCA', programcode: '012' }
  ]);
  assert.equal(result.enrollments.length, 3); assert.equal(result.enrollmentPrograms.length, 2);
  assert.equal(result.enrollmentPrograms.find(row => row.programcode === '012').total, 2);
});
test('funnel counts unique leads per stage, not multiple applications, using recorded statuses', () => {
  const { summarize } = setup();
  const leads = ['a','b','c','d','e'].map(id => ({ _id: id, email: `${id}@example.com` }));
  const result = summarize(leads, [], [
    { _id: '1', crmleadid: 'a', applicationstatus: 'Draft' },
    { _id: '2', crmleadid: 'a', applicationstatus: 'Draft' },
    { _id: '3', crmleadid: 'b', applicationstatus: 'Applied' },
    { _id: '4', crmleadid: 'c', applicationstatus: 'Applied', paymentstatus: 'SUCCESS' },
    { _id: '5', crmleadid: 'd', applicationstatus: 'Admitted', paymentstatus: 'Paid', enrollmentstatus: 'Enrolled' },
    { _id: '6', crmleadid: 'd', applicationstatus: 'Admitted', paymentstatus: 'Paid', enrollmentstatus: 'Enrolled' }
  ]);
  assert.equal(result.leadFunnel.stages.map(row => row.value).join(','), '5,4,3,2,1');
  assert.equal(result.leadFunnel.stages[4].leadids.join(','), 'd');
});
test('funnel uses unambiguous email fallback only, excludes foreign leads and preserves unpaid enrollment facts', () => {
  const { summarize } = setup();
  const result = summarize([{ _id: 'a', email: 'a@example.com' }, { _id: 'b', email: 'shared@example.com' }, { _id: 'c', email: 'shared@example.com' }], [], [
    { email: 'A@example.com', enrollmentstatus: 'Enrolled', paymentstatus: 'Not Required' },
    { crmleadid: 'foreign', email: 'a@example.com', applicationstatus: 'Applied' },
    { email: 'shared@example.com', applicationstatus: 'Applied' }
  ]);
  assert.equal(result.leadFunnel.stages.map(row => row.value).join(','), '3,1,1,0,1');
  assert.equal(result.leadFunnel.unmatchedApplications, 2); assert.equal(result.leadFunnel.enrolledWithoutPayment, 1);
});
