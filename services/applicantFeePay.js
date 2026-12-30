// Applicants pay the application fee, provisional admission fee and entrance test fee by Cashfree, Easebuzz or ICICI after submitting the form.
// The amount always comes from the fee setup, and a payment counts only after the gateway confirms it to this server.
const mongoose = require('mongoose');
const crypto = require('crypto');
const Pay = require('../Models/applicantfeepaymentds');
const Application = require('../Models/admissionapplicationdynamic');
const Master = require('../Models/mastergatewayds');
const G = require('./counterQrPayment');
const F = require('./admissionFees');
const { fail, text, key, DONE } = F, paise = v => Math.round(Number(v || 0) * 100), KNOWN = ['cashfree', 'easebuzz', 'icici'];
const FIELDS = {
  Application: { slug: 'application', item: 'Application Fee', amount: 'applicationfeeamount', status: 'paymentstatus', ref: 'paymentrefno', paid: 'paidamount', date: 'paiddate', details: 'paymentdetails' },
  Entrance: { slug: 'entrance', item: 'Entrance Test Fee', amount: 'entrancefeeamount', status: 'entrancepaymentstatus', ref: 'entrancepaymentrefno', paid: 'entrancepaidamount', date: 'entrancepaiddate', details: 'entrancepaymentdetails' },
  Provisional: { slug: 'provisional', item: 'Provisional Admission Fee', amount: 'provisionalfeeamount', status: 'provisionalpaymentstatus', ref: 'provisionalpaymentrefno', paid: 'provisionalpaidamount', date: 'provisionalpaiddate', details: 'provisionalpaymentdetails' }
};
const PREFIX = { Application: 'APF', Provisional: 'PAF', Entrance: 'ENT' };
const numberOf = (f, row, paiddate) => require('./feeReceiptSettings').nextNumber({ colid: row.colid, academicyear: row.academicyear, programcode: row.programcode, paiddate }, f.slug);
const isPaid = (app, f) => DONE.includes(text(app[f.status]));
const plain = v => text(v).replace(/[^a-z]/gi, '').toLowerCase();

const lead = () => require('./leadFeePay');
// `load` is given only by server code (a request body cannot hold a function); `token` is the QR / link made in Edit lead.
async function applicationOf(body = {}) {
  if (typeof body.load === 'function') return body.load();
  if (body.token) return lead().byToken(text(body.token));
  const colid = Number(body.colid), id = text(body.applicationid);
  if (!colid || !/^[a-f\d]{24}$/i.test(id)) throw fail('This application was not found', 404);
  const app = await Application.findOne({ _id: id, colid }).lean();
  if (!app) throw fail('This application was not found', 404);
  if (app.applicationstatus === 'Draft') throw fail('Submit the application first, then pay');
  return lead().adopt(app);
}
async function feeOf(app, f) {
  const rows = await F.KINDS[f.slug].Model.find({ colid: app.colid, academicyear: text(app.academicyear), amount: { $gt: 0 } }).sort({ updatedAt: -1 }).lean();
  return rows.find(r => key(r.programcode) === key(app.programcode) && r.active !== 'No') || null;
}
// Set-up gateways, less those switched off in Master gateway, plus other payment links kept there.
async function gateways(colid, programcode) {
  const [own, master] = await Promise.all([G.gateways(colid, programcode), Master.find({ colid }).lean()]);
  const off = k => { const l = master.filter(m => plain(m.gatewayname).includes(k)); return l.length > 0 && l.every(m => m.status === 'Not active'); };
  const links = master.filter(m => m.status !== 'Not active' && m.type === 'External' && /^https?:\/\//i.test(text(m.externallink)) && !KNOWN.some(k => plain(m.gatewayname).includes(k)));
  return [...own.filter(g => !off(g.key)), ...links.map(m => ({ key: `link:${m._id}`, name: m.gatewayname, test: false, link: m }))];
}

/* ---------- confirmation ---------- */
async function review(row, problem) { return await Pay.findOneAndUpdate({ _id: row._id, posted: false }, { $set: { status: 'Review', problem } }, { new: true }).lean() || Pay.findById(row._id).lean(); }
// Writes a confirmed payment on the application once. Safe to run again after a break.
async function post(row) {
  if (row.posted || row.status !== 'Paid') return row;
  if (row.applicationid.startsWith('lead:')) return await lead().settleLead(row) ? Pay.findOneAndUpdate({ _id: row._id }, { $set: { posted: true, problem: '' } }, { new: true }).lean() : review(row, 'This fee was already paid in another way. This is a second payment.');
  const f = FIELDS[row.kind], a = row.attempts.find(x => x.ref === row.paidref) || {}, who = { _id: row.applicationid, colid: row.colid };
  // The receipt number is given once, with the payment. '' = no number format is set, so the older kind of number is used.
  const receiptno = await Application.exists({ ...who, [f.status]: { $nin: DONE } }) ? await numberOf(f, row, row.paidAt) : '';
  const done = await Application.updateOne({ ...who, [f.status]: { $nin: DONE } }, { $set: { [f.amount]: row.amount, [f.status]: 'SUCCESS', [f.ref]: row.paidref, [f.paid]: row.paidamount, [f.date]: row.paidAt, [f.details]: { gateway: G.NAMES[row.gateway], gatewayref: row.gatewayref, source: 'Smart admission form', ...(receiptno ? { receiptno } : {}) } } });
  if (!done.matchedCount) {
    const app = await Application.findOne(who).select(f.ref).lean();
    if (!app) return review(row, 'The application was deleted before this payment was received.');
    if (text(app[f.ref]) !== row.paidref) return review(row, `This ${f.item.toLowerCase()} was already paid with reference ${text(app[f.ref]) || 'not recorded'}. This is a second payment.`);
  }
  await Application.updateOne({ ...who, applicationstatus: 'Payment Failed' }, { $set: { applicationstatus: 'Applied' } });
  if (row.kind === 'Provisional') await require('./creditLedger').fromProvisional({ confirmed: true, status: 'SUCCESS', colid: row.colid, refno: row.paidref, applicationid: row.applicationid, regno: row.applicationno, student: row.student, email: row.email, phone: row.phone, program: row.program, programcode: row.programcode, feeitem: f.item, amount: row.amount, paidamount: row.paidamount, paiddate: row.paidAt, txnid: row.gatewayref, gatewayconfigid: a.configid, merchantTxnNo: a.merchanttxnno }, row.gateway);
  const first = await Pay.findOneAndUpdate({ _id: row._id, posted: { $ne: true } }, { $set: { posted: true, problem: '' } }, { new: true }).lean();
  if (first) await lead().settleLink(first).catch(e => console.error('Lead payment link', e.message));
  if (first) require('./applicationFormMail').paid(row.kind, row.colid, row.applicationid);
  return first || Pay.findById(row._id).lean();
}
async function refresh(row, force = false) {
  if (row.status === 'Paid') return post(row);
  if (row.status !== 'Waiting' || !row.attempts?.length) return row;
  if (!force && row.checkedAt && Date.now() - new Date(row.checkedAt) < 4000) return row;
  await Pay.updateOne({ _id: row._id }, { $set: { checkedAt: new Date() } });
  let problem = '';
  for (const a of [...row.attempts].reverse().slice(0, 6)) {
    let paid = null; try { paid = await G.confirmed(row, a); } catch (e) { problem = problem || e.message; continue; }
    if (!paid) continue;
    const right = paise(paid.amount) === paise(row.amount) && (!paid.currency || paid.currency === 'INR');
    const done = await Pay.findOneAndUpdate({ _id: row._id, status: 'Waiting' }, { $set: { status: right ? 'Paid' : 'Review', gateway: a.gateway, gatewayref: paid.ref, paidref: a.ref, paidamount: Number(paid.amount), paidAt: new Date(), problem: right ? '' : `The gateway received ₹${paid.amount}, not ₹${row.amount}.` } }, { new: true }).lean();
    if (!done) { const now = await Pay.findById(row._id).lean(); return now?.status === 'Paid' ? post(now) : now || row; }
    return done.status === 'Paid' ? post(done) : done;
  }
  if (problem !== text(row.problem)) await Pay.updateOne({ _id: row._id, status: 'Waiting' }, { $set: { problem } });
  return { ...row, problem };
}
const refreshAll = (rows, force) => Promise.all(rows.map(r => refresh(r, force).catch(e => { console.error('Applicant fee check', e.message); return r; })));
const openRows = (app, kind) => Pay.find({ colid: app.colid, applicationid: String(app._id), ...(kind ? { kind } : {}), $or: [{ status: { $in: ['Waiting', 'Review'] } }, { status: 'Paid', posted: false }] }).sort({ createdAt: -1 }).limit(20).lean();
// Called when Easebuzz or ICICI reports back, so a payment is recorded even if the applicant closed the page.
async function notified(payment) { try { const row = await Pay.findOne({ colid: payment.colid, 'attempts.ref': payment.refno }).lean(); if (row) await refresh(row, true); } catch (e) { console.error('Applicant fee callback', e.message); } }

/* ---------- what the applicant sees ---------- */
async function options(body, force = false) {
  let app = await applicationOf(body); const open = await refreshAll(await openRows(app), force); if (open.length) app = await applicationOf(body);
  const fees = [], held = await lead().held(app);
  for (const [kind, f] of Object.entries(FIELDS)) {
    if (app.only && app.only !== kind) continue;
    const paid = isPaid(app, f), fee = paid ? null : await feeOf(app, f), mine = open.filter(r => r.kind === kind), stuck = mine.find(r => r.status === 'Review' || (r.status === 'Paid' && !r.posted)), tried = mine.find(r => r.status === 'Waiting' && r.attempts?.length);
    if (paid) fees.push({ kind, name: f.item, amount: Number(app[f.paid] || app[f.amount]) || 0, status: 'Paid', ref: text(app[f.ref]), paidon: app[f.date] || null, gateway: text(app[f.details]?.gateway) });
    else if (fee) fees.push({ kind, name: f.item, amount: fee.amount, description: text(fee.description), status: stuck || held.includes(kind) ? 'Checking' : 'Pending', tried: !!tried && Date.now() - new Date(tried.attempts[tried.attempts.length - 1].at) < 30 * 60000 });
  }
  if (app.link && app.link.status !== 'Pending' && fees.some(x => x.status === 'Pending')) throw fail(`This payment link is ${app.link.status === 'Expired' ? 'expired' : 'closed'}. Ask the admissions office for a new one.`, 410);
  return { fees, gateways: fees.some(x => x.status === 'Pending') ? (await gateways(app.colid, app.programcode)).map(({ key: k, name, test }) => ({ key: k, name, test })) : [] };
}
// The receipt of a paid fee, for the application page and the lead login. Without a login, so no phone, email or address.
async function receipt(body = {}) {
  const app = await applicationOf(body), f = Object.hasOwn(FIELDS, text(body.kind)) && FIELDS[body.kind]; if (!f) throw fail('Choose the fee');
  if (!isPaid(app, f)) throw fail(`The ${f.item.toLowerCase()} is not paid yet`, 409);
  const colid = app.colid, id = String(app._id), no = text(app.applicationnumber) || (app.virtual ? '' : id), ref = text(app[f.ref]), paid = Number(app[f.paid] || app[f.amount]) || 0, amount = Math.max(Number(app[f.amount]) || 0, paid);
  const [dressed, made] = await Promise.all([dress(colid, f.slug),
    // A provisional fee is also kept in the credit ledger: use the same receipt number.
    body.kind === 'Provisional' && ref ? require('../Models/counterfee2transactionds').findOne({ colid, transactionid: /^CRL-/, referenceNumber: ref }).select('receiptno transactionid').lean() : null]);
  const item = { feegroup: 'Admission', feeitem: f.item, feecategory: 'Admission', academicyear: text(app.academicyear), noofitems: 1, unitamount: amount, amount, previouspaid: 0, previousbalance: amount, paidamount: paid, newpaid: paid, newbalance: Math.max(0, paise(amount) - paise(paid)) / 100 };
  return { receipt: { receiptno: text(app[f.details]?.receiptno) || made?.receiptno || made?.transactionid || `${PREFIX[body.kind]}-${(no.length > 20 ? no.slice(-10) : no).toUpperCase()}`, heading: dressed.settings.heading || `${f.item} receipt`, applicationno: no, student: text(app.name), program: text(app.programapplied), programcode: text(app.programcode), academicyear: text(app.academicyear), admissionyear: text(app.academicyear), paiddate: app[f.date] || app.updatedAt, paymode: text(app[f.details]?.gateway) || 'Online', referenceNumber: ref, totalpaid: paid, items: [item] }, ...dressed };
}
// Institution, note and receipt settings printed on every receipt.
async function dress(colid, slug) {
  const [institution, note, settings] = await Promise.all([require('../Models/institutions').findOne({ colid }).select('institutionname logolink address').lean(),
    require('../Models/feesreceiptnoteds').findOne({ colid, isactive: 'Yes', note: { $ne: '' } }).sort({ updatedAt: -1 }).lean(), require('./feeReceiptSettings').forReceipt(colid, slug)]);
  return { institution: institution || {}, note: note?.note || '', settings };
}
function backTo(value, origin) {
  let url; try { url = new URL(text(value)); } catch { throw fail('The page address is not valid'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (origin && url.origin !== origin)) throw fail('The page address is not valid');
  for (const k of ['refno', 'status']) url.searchParams.delete(k);
  url.hash = ''; return url.href;
}
async function start(body = {}, req = { headers: {} }) {
  const app = await applicationOf(body), f = Object.hasOwn(FIELDS, text(body.kind)) && FIELDS[body.kind]; if (!f) throw fail('Choose the fee to pay');
  if (app.only && app.only !== body.kind) throw fail('This link is for another fee');
  const back = backTo(body.returnurl, req.headers.origin), kind = body.kind, open = await refreshAll(await openRows(app, kind), true);
  if (open.some(r => r.status === 'Review' || r.status === 'Paid')) return { settled: true };
  if (isPaid(await applicationOf(body), f) || (await lead().held(app)).includes(kind)) return { settled: true };
  if (app.link && app.link.status !== 'Pending') throw fail('This payment link is no longer valid. Ask the admissions office for a new one.', 410);
  const fee = await feeOf(app, f); if (!fee) throw fail(`No ${f.item.toLowerCase()} is set for this program`);
  const g = (await gateways(app.colid, app.programcode)).find(x => x.key === text(body.gateway)); if (!g) throw fail('Choose a payment option from the list');
  const id = String(app._id), who = app.virtual ? app.leadid : id, name = text(app.name) || 'Admission Applicant';
  if (g.link) { const url = new URL(g.link.externallink); for (const [k, v] of Object.entries({ colid: app.colid, applicationid: id, student: name, name, email: text(app.email), phone: text(app.phone), academicyear: text(app.academicyear), program: text(app.programapplied), programcode: text(app.programcode), feeitem: f.item, amount: fee.amount, type: 'Admission', paymentfor: kind, gateway: g.name, returnurl: text(g.link.callbackurl) || back })) url.searchParams.set(k, String(v)); return { paymenturl: url.href }; }
  const same = { colid: app.colid, applicationid: id, kind, amount: fee.amount, status: 'Waiting' };
  const upsert = () => Pay.findOneAndUpdate(same, { $setOnInsert: { applicationno: text(app.applicationnumber) || (app.virtual ? 'Not submitted yet' : id), student: name, email: text(app.email), phone: text(app.phone), academicyear: text(app.academicyear), program: text(app.programapplied), programcode: text(app.programcode) } }, { upsert: true, new: true }).lean();
  let row; try { row = await upsert(); } catch (e) { if (e.code !== 11000) throw e; row = await upsert(); }
  const now = new Date(), claimed = await Pay.findOneAndUpdate({ _id: row._id, status: 'Waiting', $or: [{ starting: null }, { starting: { $lt: new Date(+now - 40000) } }] }, { $set: { starting: now } }, { new: true }).lean();
  if (!claimed) throw fail('The payment page is already opening. Please wait a moment and try again.', 409);
  const keep = a => Pay.updateOne({ _id: row._id }, { $push: { attempts: { ...a, gateway: g.key, at: new Date() } } });
  try {
    if (g.key === 'cashfree') {
      const config = await G.cashfreeConfig(app.colid); if (!config) throw fail('Cashfree is not active. Choose another option.');
      const last = [...claimed.attempts].reverse().find(a => a.sessionid && a.configid === String(config._id) && a.environment === config.environment);
      if (last && +now - new Date(last.at) < 20 * 60000 && (await G.cashfree(config, `/orders/${encodeURIComponent(last.ref)}`)).order_status === 'ACTIVE') return { sessionid: last.sessionid, mode: config.environment };
      const orderid = `ADM-${crypto.randomBytes(12).toString('hex')}`;
      const data = await G.cashfree(config, '/orders', { order_id: orderid, order_amount: fee.amount, order_currency: 'INR', order_note: f.item, customer_details: { customer_id: who, customer_name: name.slice(0, 90), customer_email: G.emailOf(app.email), customer_phone: G.phoneOf(app.phone) }, order_meta: { return_url: back } });
      if (!data.payment_session_id) throw fail('Cashfree did not open a payment');
      await keep({ ref: orderid, configid: String(config._id), sessionid: data.payment_session_id, environment: config.environment });
      await require('../Models/cashfreepaymentlogds').create({ colid: app.colid, orderid, amount: fee.amount, originalamount: fee.amount, configid: String(config._id), configscope: 'Client', environment: config.environment, source: 'ApplicantFee', regno: who, customername: name, customeremail: text(app.email), customerphone: text(app.phone), paymentsessionid: data.payment_session_id, cashfreeorderid: text(data.cf_order_id), status: data.order_status || 'ACTIVE', feeitem: f.item, user: name }).catch(e => console.error('Applicant fee cashfree log', e.message));
      return { sessionid: data.payment_session_id, mode: config.environment };
    }
    // applicationid is left out here: the older callback would otherwise mark the application before the amount is checked.
    const send = { colid: app.colid, student: name, name, regno: who, amount: fee.amount, feeitem: f.item, type: 'Admission', paymentfor: kind, source: 'ApplicantFee', description: `${f.item} for ${text(app.programcode)}`, email: text(app.email), phone: text(app.phone), program: text(app.programapplied), programcode: text(app.programcode), user: name, frontendcallbackurl: back };
    const data = await G.run(g.key === 'easebuzz' ? require('../controllers/easebuzzpaymentprocessctlrds').initiateEasebuzzPayment : require('../controllers/icicipaymentprocessctlrds').initiateIciciPayment, send, req);
    await keep({ ref: data.refno, merchanttxnno: data.merchantTxnNo, configid: text(data.payment?.gatewayconfigid) });
    return { paymenturl: data.paymenturl };
  } finally { await Pay.updateOne({ _id: row._id }, { $set: { starting: null } }); }
}

/* ---------- staff ---------- */
const view = r => ({ _id: String(r._id), applicationno: r.applicationno, student: r.student, email: r.email, phone: r.phone, academicyear: r.academicyear, program: r.program, programcode: r.programcode, kind: r.kind, amount: r.amount, status: r.status === 'Paid' && !r.posted ? 'Review' : r.status, gateway: G.NAMES[r.gateway || r.attempts?.[r.attempts.length - 1]?.gateway] || '', ref: r.paidref || r.attempts?.[r.attempts.length - 1]?.ref || '', gatewayref: r.gatewayref || '', paidAt: r.paidAt || null, createdAt: r.createdAt, problem: r.problem || '', note: r.note || '' });
async function payments(colid, slug) {
  const { kind } = F.kindOf(slug), base = { colid, kind, 'attempts.0': { $exists: true } };
  await refreshAll(await Pay.find({ ...base, $or: [{ status: 'Paid', posted: false }, { status: 'Waiting', createdAt: { $gte: new Date(Date.now() - 3 * 86400000) } }] }).sort({ checkedAt: 1 }).limit(15).lean());
  return { rows: (await Pay.find(base).sort({ createdAt: -1 }).limit(1000).lean()).map(view) };
}
const own = async (colid, id) => { const r = mongoose.isValidObjectId(id) && await Pay.findOne({ _id: String(id), colid }).lean(); if (!r) throw fail('Payment not found', 404); return r; };
const recheck = async (colid, id) => view(await refresh(await own(colid, id), true));
async function close(actor, id, note) {
  note = text(note); if (note.length < 5 || note.length > 300) throw fail('Write what was done, for example refunded (5 to 300 letters)');
  const row = await own(Number(actor.colid), id), done = await Pay.findOneAndUpdate({ _id: row._id, status: 'Review' }, { $set: { status: 'Closed', note, closedby: actor.email } }, { new: true }).lean();
  if (!done) throw fail('Only a payment that needs checking can be closed', 409); return view(done);
}
module.exports = { FIELDS, numberOf, gateways, options, receipt, dress, start, refresh, post, notified, payments, recheck, close, backTo, feeOf, view };
