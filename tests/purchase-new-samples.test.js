const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
const S = require('../services/purchaseNewSampleData'), A = require('../services/purchaseNewSampleApprovals');
const actors = Object.fromEntries(S.ROLES.map((key, i) => [key, { _id: new mongoose.Types.ObjectId(), name: `User ${i}`, email: `user${i}@example.com`, role: 'Faculty', department: 'Science' }]));
const paths = { Category: 'newbudgetcategoryds', Budget: 'newbudgetitemds', Store: 'purchasenewstoreds', Item: 'purchasenewitemmasterds', StoreUser: 'purchasenewstoreuserds', Officer: 'purchasenewcategoryofficerds', Vendor: 'purchasenewvendords', Indent: 'purchasenewindentds', Audit: 'purchasenewindentauditds', RFP: 'purchasenewrfpds', Assignment: 'purchasenewrfpvendords', Submission: 'purchasenewrfpsubmissionds', PO: 'purchasenewpurchaseorderds', Delivery: 'purchasenewdeliveryscheduleds', Invoice: 'purchasenewinvoiceds' };
Object.assign(paths, { Institution: 'academicmasterinstitutionds', InventoryStore: 'storemasterds2', Stock: 'storeitemds2' });
test('generator validates every document against actual schemas and links a full purchase lifecycle without User writes', async () => {
  const rows = {}, session = {}, models = Object.fromEntries(Object.entries(paths).map(([kind, file]) => {
    const Model = require('../Models/' + file); rows[kind] = [];
    return [kind, { create: async (input, options) => { assert.equal(options.session, session); return input.map(data => { const row = new Model(data); const error = row.validateSync(); if (error) throw error; rows[kind].push(row); return row; }); }, updateOne: async (filter, update, options) => { assert.equal(options.session, session); assert.equal(filter.colid, 30); const row = rows[kind].find(r => String(r._id) === String(filter._id)); assert(row); Object.assign(row, update.$set); } }];
  }));
  const batch = { _id: new mongoose.Types.ObjectId(), colid: 30, academicyear: '2026-27' };
  const result = await S.seed({ models, session, batch, actors, administrator: { role: 'All', email: 'admin@example.com', name: 'Admin' } });
  assert.equal(result.scenarios.length, 28); assert.equal(rows.Vendor.length, 2); assert(!('User' in models)); assert(!('Workflow' in models)); assert.equal(rows.StoreUser.length, S.ROLES.length);
  for (const kind of ['Indent', 'RFP', 'PO', 'Invoice']) for (const r of rows[kind]) { assert.equal(r.samplebatchid, String(batch._id)); assert.deepEqual(Object.keys(r.sampleworkflow).sort(), ['Department', 'FinancePayment', 'Institution', 'PurchaseOrder', 'RFP', 'Store']); }
  for (const r of rows.PO) { assert(rows.RFP.some(p => String(p._id) === String(r.rfp))); assert(rows.Submission.some(s => String(s._id) === String(r.submission))); assert.equal(r.grandtotal, r.subtotal + r.gsttotal); }
  for (const r of rows.Invoice) { assert(rows.PO.some(p => String(p._id) === String(r.po))); const delivered = rows.Delivery.filter(d => String(d.po) === String(r.po)).reduce((n, d) => n + d.acceptedquantity, 0); assert(r.items.reduce((n, i) => n + i.quantity, 0) <= delivered); assert.equal(r.grandtotal, 1180); }
  const paid = rows.Invoice.find(r => r.status === 'Paid'); assert.equal(paid.paymentstatus, 'Paid'); assert.equal(paid.paidamount, paid.grandtotal); assert.match(paid.paymentrefno, /SIMULATED/);
  const partial = rows.Delivery.find(r => r.status === 'Partially Checked'); assert(partial.acceptedquantity < partial.quantity);
  assert(result.walkthrough.some(s => /does not automatically send/.test(s.instructions)));
  assert.equal(result.records.length, Object.values(rows).reduce((n, a) => n + a.length, 0));
});
test('normal workflows are passed through unchanged while sample workflows are frozen and actor-specific', async () => {
  const Model = { modelName: 'purchasenewdepartmentworkflowds', find: () => 'normal' }; assert.equal(A.model(Model, {}), Model);
  const item = { samplebatchid: 'batch', stage: 'Department', currentlevel: 2, sampleworkflow: S.workflows(actors) };
  const levels = await A.model(Model, item).find({ approverrole: 'Faculty', department: { $in: ['Other', 'All'] } }).lean(); assert.equal(levels.length, 2);
  assert.equal(A.assigned(item, 'Faculty', actors.department2.email), true); assert.equal(A.assigned(item, 'Faculty', actors.department1.email), false);
  assert.throws(() => A.context([{ samplebatchid: 'a' }, {}]), /Do not combine/);
  assert.throws(() => A.context([{ samplebatchid: 'a' }, { samplebatchid: 'b' }]), /Do not combine/);
});
test('queue excludes samples matched only by an unrelated global workflow', async () => {
  const mine = { _id: 'sample', samplebatchid: 'batch', stage: 'RFP', currentlevel: 2, sampleworkflow: S.workflows(actors) };
  const Model = { find: scope => { assert.equal(scope.colid, 30); return { sort() { return this; }, lean: async () => [mine] }; } };
  const rows = await A.queue(Model, [{ _id: 'live' }, mine], 30, 'Faculty', actors.rfp1.email, ['RFP']); assert.deepEqual(rows.map(r => r._id), ['live']);
  const own = await A.queue(Model, [], 30, 'Faculty', actors.rfp2.email, ['RFP']); assert.equal(own[0]._id, 'sample');
});
test('generation requires explicit existing user IDs for every stage and rejects missing fields', () => {
  assert.throws(() => S.input({}), /label/);
  const input = { label: 'Training', academicyear: '2026-27', requestkey: '12345678-1234-1234-1234-123456789012', actors: Object.fromEntries(Object.entries(actors).map(([key, u]) => [key, String(u._id)])) };
  assert.equal(S.input(input).label, 'Training'); assert.equal(S.input(input).fingerprint, S.input(input).fingerprint);
  assert.throws(() => S.input({ ...input, actors: { ...input.actors, po1: 'new@example.com' } }), /existing user/);
});
