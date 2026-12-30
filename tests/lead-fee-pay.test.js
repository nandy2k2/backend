// Runs only with a throwaway replica set: DESK_DB=mongodb://127.0.0.1:27998/desk?replicaSet=r0
const test = require('node:test'), assert = require('node:assert/strict'), mongoose = require('mongoose');
const L = require('../services/leadFeePay'), P = require('../services/applicantFeePay');
test('application and provisional fee of a lead', { skip: !process.env.DESK_DB }, async t => {
  await mongoose.connect(process.env.DESK_DB, { dbName: 'lead_fee_test' }); await mongoose.connection.dropDatabase();
  const M = m => require(`../Models/${m}`), App = M('admissionapplicationdynamic'), Pay = M('crm2leadpaymentds'), Try = M('applicantfeepaymentds'), Credit = M('creditledgerds'), { Lead } = M('crm2ds'), actor = { colid: 7, email: 'staff@example.com' }, day = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const real = global.fetch; t.after(async () => { global.fetch = real; await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }); await Promise.all([Pay.init(), Try.init(), Credit.init()]);
  const F = require('../services/admissionFees');
  await M('mprograms').collection.insertMany(['BCA', 'BBA'].map(c => ({ colid: 7, year: '2026-27', program: `Program ${c}`, programcode: c })));
  await F.save(actor, 'application', { academicyear: '2026-27', programcodes: ['BCA', 'BBA'], amount: 500 }); await F.save(actor, 'provisional', { academicyear: '2026-27', programcodes: ['BCA'], amount: 5000 });
  await M('cashfreeconfigds').collection.insertOne({ colid: 7, isactive: true, configscope: 'Client', environment: 'sandbox', updatedAt: new Date() });
  let paid = false; global.fetch = async (url, o) => { if (o?.method === 'POST') return { ok: true, json: async () => ({ payment_session_id: 'sess', cf_order_id: 1, order_status: 'ACTIVE' }) }; const id = decodeURIComponent(String(url).split('/orders/')[1]); return { ok: true, json: async () => ({ order_id: id, order_status: paid ? 'PAID' : 'ACTIVE', order_amount: amount, order_currency: 'INR', cf_order_id: 1 }) }; }; let amount = 500;
  const make = async (n, codes = ['BCA']) => { const _id = new mongoose.Types.ObjectId(); await Lead.collection.insertOne({ _id, colid: 7, name: `Lead ${n}`, email: `l${n}@example.com`, phone: `90000000${10 + n}`, emailkey: `l${n}`, phonekey: `${n}`, programsinterested: codes.map(c => ({ academicyear: '2026-27', program: `Program ${c}`, programcode: c })) }); return Lead.findById(_id).lean(); };
  const apply = async (lead, more = {}) => { const _id = new mongoose.Types.ObjectId(); await App.collection.insertOne({ _id, colid: 7, crmleadid: lead._id, applicationid: String(_id), applicationnumber: `APP-${String(_id).slice(-4)}`, name: lead.name, email: lead.email, phone: lead.phone, academicyear: '2026-27', programapplied: 'Program BCA', programcode: 'BCA', applicationstatus: 'Applied', paymentstatus: 'Not Required', provisionalpaymentstatus: 'Not Required', ...more }); return _id; };
  const fee = async (lead, kind, i = 0) => (await L.overview(lead)).programs[i].fees.find(f => f.kind === kind), age = () => Try.updateMany({}, { $set: { checkedAt: new Date(0) } });
  const req = { headers: { origin: 'https://a.in', host: 'api.a.in' }, protocol: 'https' };
  // before the application: recorded on the lead, once, with a receipt, and credited once
  const a = await make(1, ['BCA', 'BBA']), key = (await L.programsOf(a))[0].key, body = { key, kind: 'Application', amount: 500, method: 'Cash', paiddate: day };
  assert.equal((await fee(a, 'Provisional', 1)).status, 'Not set'); assert.equal((await fee(a, 'Application')).status, 'Pending');
  for (const [bad, why] of [[{ method: 'X' }, /how/], [{ method: 'UPI' }, /number/], [{ paiddate: '2099-01-01' }, /future/], [{ paiddate: '' }, /payment date/], [{ amount: 1 }, /now/], [{ kind: 'constructor' }, /Choose/], [{ key: 'lead:x' }, /Choose a program/], [{ method: 'Cheque', reference: '12' }, /6 to 9/], [{ method: 'Cheque', reference: '123456' }, /bank/]]) await assert.rejects(L.record(actor, a, { ...body, ...bad }), why);
  const two = await Promise.allSettled([L.record(actor, a, body), L.record(actor, a, body)]); assert.equal(two.filter(r => r.status === 'fulfilled').length, 1);
  const one = await Pay.findOne({ leadid: a._id, status: 'Paid' }).lean(); assert.equal((await L.receiptOf(one)).receipt.totalpaid, 500); await assert.rejects(L.record(actor, a, body), /already paid/); assert.equal((await fee(a, 'Application')).status, 'Paid');
  await L.record(actor, a, { ...body, kind: 'Provisional', amount: 5000, method: 'UPI', reference: 'UTR77' }); assert.equal(await Credit.countDocuments({ colid: 7 }), 1);
  // the application submitted later shows both fees as paid, without a second credit
  const appid = await apply(a), seen = await P.options({ colid: 7, applicationid: String(appid) }); assert.deepEqual(seen.fees.map(f => f.status), ['Paid', 'Paid']); await P.options({ colid: 7, applicationid: String(appid) });
  const app = await App.findById(appid).lean(); assert.equal(app.paidamount, 500); assert.equal(app.provisionalpaidamount, 5000); assert.equal(await Credit.countDocuments({ colid: 7 }), 1);
  assert.equal((await P.receipt({ colid: 7, applicationid: String(appid), kind: 'Application' })).receipt.receiptno, one.receiptno); assert.equal((await L.overview(a)).candidate.length, 0);
  // candidate pays on the application: shows on the lead and closes the QR
  const b = await make(2), bapp = String(await apply(b)), bkey = (await L.programsOf(b))[0].key, qr = await L.link(actor, b, { key: bkey, kind: 'Application', amount: 500 }); assert.equal(bkey, bapp); assert.equal((await L.link(actor, b, { key: bkey, kind: 'Application', amount: 500 })).token, qr.token);
  await P.start({ colid: 7, applicationid: bapp, kind: 'Application', gateway: 'cashfree', returnurl: 'https://a.in/x' }, req); paid = true; await age(); assert.equal((await fee(b, 'Application')).status, 'Paid');
  const closed = await Pay.findById(qr._id).lean(); assert.equal(closed.status, 'Paid'); assert.equal((await P.options({ token: qr.token })).fees[0].status, 'Paid');
  // QR paid before the application; only its own fee can be paid with it
  paid = false; const c = await make(3), ckey = (await L.programsOf(c))[0].key, cqr = await L.link(actor, c, { key: ckey, kind: 'Provisional' }); amount = 5000; const co = await P.options({ token: cqr.token }); assert.deepEqual(co.fees.map(f => f.kind), ['Provisional']); assert.equal(co.gateways.length, 1);
  await assert.rejects(P.start({ token: cqr.token, kind: 'Application', gateway: 'cashfree' }, req), /another fee/); assert.equal((await P.start({ token: cqr.token, kind: 'Provisional', gateway: 'cashfree', returnurl: 'https://a.in/crm2-lead-pay' }, req)).sessionid, 'sess');
  paid = true; await age(); const checked = await L.check(cqr); assert.equal(checked.status, 'Paid'); assert.equal((await L.receiptOf(checked)).receipt.totalpaid, 5000); assert.equal(await Credit.countDocuments({ colid: 7 }), 2); const capp = await apply(c); assert.equal((await P.options({ colid: 7, applicationid: String(capp) })).fees[1].status, 'Paid'); assert.equal(await Credit.countDocuments({ colid: 7 }), 2);
  // cheque: receipt at once, paid only after clearing; a returned cheque opens the fee again
  paid = false; const d = await make(4), dkey = (await L.programsOf(d))[0].key, q = { key: dkey, kind: 'Application', method: 'Cheque', reference: '123456', bankname: 'Test Bank', chequedate: day, paiddate: day };
  const h = await L.record(actor, d, q); assert.equal(h.status, 'Pending'); assert.equal((await L.receiptOf(h)).receipt.pendingcheque, true); assert.equal((await fee(d, 'Application')).status, 'Checking'); await assert.rejects(L.record(actor, d, { ...body, key: dkey }), /being checked/);
  await L.cheque(actor, h, { cleared: false, note: 'No funds' }); assert.equal((await fee(d, 'Application')).status, 'Pending'); const h2 = await L.record(actor, d, { ...q, reference: '123457' }), dapp = String(await apply(d)); assert.equal((await P.options({ colid: 7, applicationid: dapp })).fees[0].status, 'Checking');
  await L.cheque(actor, await Pay.findById(h2._id).lean(), { cleared: true, date: day }); assert.equal((await App.findById(dapp).lean()).paymentstatus, 'SUCCESS'); await assert.rejects(L.cheque(actor, await Pay.findById(h2._id).lean(), { cleared: true, date: day }), /already/);
  // number used by another lead, expired link, other institution
  const e = await make(5), ekey = (await L.programsOf(e))[0].key; await assert.rejects(L.record(actor, e, { ...body, key: ekey, method: 'UPI', reference: 'utr77' }), /already used/);
  const old = await L.link(actor, e, { key: ekey, kind: 'Application', validdays: 1 }); await Pay.updateOne({ _id: old._id }, { $set: { expiresAt: new Date(0) } }); await assert.rejects(P.options({ token: old.token }), /expired/); await assert.rejects(P.options({ token: { $ne: 1 } }), /not found/);
  await assert.rejects(P.options({ colid: 8, applicationid: dapp }), /not found/);
});
