const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const S = require('../services/purchaseNewSampleData'), A = require('../services/purchaseNewSampleApprovals');
const actors = Object.fromEntries(S.ROLES.map(key => [key, { name: key, email: `${key}@example.com`, role: 'Faculty' }]));
function fixture(kind, level = 1, extra = {}) {
  const item = { _id: 'sample', colid: 30, samplebatchid: 'batch', sampleworkflow: S.workflows(actors), ...S.state(kind, level), department: 'Demo', category: 'DUMMY', approximatetotalcost: 0, ...extra, history: [], save: async function() { return this; }, toObject() { return JSON.parse(JSON.stringify(this)); } };
  const query = rows => ({ sort() { return this; }, lean: async () => rows, then(resolve, reject) { return Promise.resolve(rows).then(resolve, reject); } });
  const models = {}, edits = [];
  const multer = () => ({ single: () => () => {} }); multer.memoryStorage = () => ({});
  const exports = {};
  const loadModel = name => models[name] ||= { modelName: name, find: () => query([]), findById: async () => item, create: async row => { edits.push(row); return row; } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/purchasenewctlrds'), 'utf8'), { exports, require: name => {
    if (name === 'path') return require('node:path');
    if (name === 'multer') return multer;
    if (name === 'aws-sdk' || name === 'mongoose' || name === './blockchainledgerctlrds') return {};
    if (name === '../services/purchaseNewSampleApprovals') return A;
    if (name.startsWith('../Models/')) return loadModel(name.split('/').at(-1));
    throw Error(`Unexpected dependency ${name}`);
  }, console, Buffer, process });
  const act = async (action, actor) => { let status = 200, data; await exports[action]({ body: { id: item._id, role: actor.role, useremail: actor.email, username: actor.name, comments: 'Training review' }, query: {} }, { status(s) { status = s; return this; }, json(d) { data = d; } }); return { status, data }; };
  return { item, act };
}
test('sample department approval follows department levels then institution levels in existing handler', async () => {
  const f = fixture('Department');
  assert.equal((await f.act('approveIndent', actors.department2)).status, 403);
  assert.equal((await f.act('approveIndent', actors.department1)).status, 200); assert.equal(f.item.currentlevel, 2);
  await f.act('approveIndent', actors.department2); assert.equal(f.item.stage, 'Institution'); assert.equal(f.item.currentlevel, 1);
  await f.act('approveIndent', actors.institution1); assert.equal(f.item.currentlevel, 2);
  await f.act('approveIndent', actors.institution2); assert.equal(f.item.status, 'Approved');
});
test('sample store approvals finish at Store rather than inventing a Department handoff', async () => {
  const f = fixture('Store'); await f.act('approveIndent', actors.store1); await f.act('approveIndent', actors.store2); assert.equal(f.item.stage, 'Approved');
});
test('sample RFP and PO approvals advance in actual existing handlers without global workflow rows', async () => {
  for (const [kind, action, prefix] of [['RFP', 'approveRfp', 'rfp'], ['PurchaseOrder', 'approvePurchaseOrder', 'po']]) {
    const f = fixture(kind); assert.equal((await f.act(action, actors[`${prefix}1`])).status, 200); assert.equal(f.item.currentlevel, 2); await f.act(action, actors[`${prefix}2`]); assert.equal(f.item.status, 'Approved');
  }
});
test('sample invoice approval is separate from payment voucher completion', async () => {
  const invoice = fixture('FinancePayment'); await invoice.act('approveInvoice', actors.finance1); await invoice.act('approveInvoice', actors.finance2); assert.equal(invoice.item.status, 'Approved'); assert.notEqual(invoice.item.paymentstatus, 'Paid');
  const voucher = fixture('FinancePayment', 1, { paymentvoucherstatus: 'Pending', paymentstatus: 'Voucher Pending' }); await voucher.act('approveInvoice', actors.finance1); assert.equal(voucher.item.paymentstatus, 'Voucher Pending'); await voucher.act('approveInvoice', actors.finance2); assert.equal(voucher.item.status, 'Paid'); assert.equal(voucher.item.paymentvoucherstatus, 'Approved');
});
test('sample RFP rejection uses the existing reject handler and does not approve a pending record', async () => {
  const f = fixture('RFP'); await f.act('rejectRfp', actors.rfp1); assert.equal(f.item.status, 'Rejected'); assert.equal(f.item.currentlevel, 0);
});
