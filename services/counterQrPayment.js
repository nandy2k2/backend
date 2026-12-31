// Counter QR payments. The amount always comes from the ledger, a payment counts only after the gateway confirms it to this
// server, and the ledger + receipt are written together exactly once (the receipt number is fixed when the QR is made).
const crypto = require('crypto');
const mongoose = require('mongoose');
const Qr = require('../Models/counterqrpaymentds');
const Ledger = require('../Models/ledgerstud');
const Receipt = require('../Models/counterfee2transactionds');
const User = require('../Models/user');
const CashfreeConfig = require('../Models/cashfreeconfigds'), CashfreeLog = require('../Models/cashfreepaymentlogds');
const EasebuzzConfig = require('../Models/easebuzzgatewayds'), EasebuzzPayment = require('../Models/easebuzzpaymentds');
const IciciConfig = require('../Models/icicigatewayds'), IciciPayment = require('../Models/icicipaymentds');
const MasterGateway = require('../Models/mastergatewayds');
const IciciHandler = require('../utils/icicigatewayhandler');

const NAMES = { cashfree: 'Cashfree', easebuzz: 'Easebuzz', icici: 'ICICI' };
const MINUTES = [15, 30, 60, 1440];
const OPEN = ['Waiting', 'Expired', 'Cancelled'];
const text = v => String(v ?? '').trim();
const fail = (message, status = 400, extra) => Object.assign(new Error(message), { status, extra });
const paise = v => Math.round(Number(v || 0) * 100);
const rx = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const phoneOf = v => { const d = text(v).replace(/\D/g, '').slice(-10); return d.length === 10 ? d : '9999999999'; };
const emailOf = v => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(v)) ? text(v) : 'payment@example.com');
const indiaDay = d => new Date(+d + 330 * 60000).toISOString().slice(0, 10);

/* ---------- gateways ---------- */
// Same Cashfree scope (Client) the online student fee pages use.
const cashfreeConfig = colid => CashfreeConfig.findOne({ colid, isactive: true, configscope: 'Client' }).sort({ updatedAt: -1 }).lean();
const easebuzzConfig = colid => EasebuzzConfig.findOne({ colid, isactive: true }).sort({ updatedAt: -1 }).lean();
const iciciConfig = (colid, programcode) => IciciConfig.findOne({ colid, isactive: true, $or: [...(text(programcode) ? [{ programcode: rx(programcode) }] : []), { programcode: { $in: ['', null] }, program: { $in: ['', null] } }] }).lean();
async function gateways(colid, programcode) {
  const [cashfree, easebuzz, icici, preferred] = await Promise.all([cashfreeConfig(colid), easebuzzConfig(colid), iciciConfig(colid, programcode), MasterGateway.findOne({ colid, status: 'Active', default: 'Yes' }).select('gatewayname').lean()]);
  const list = [cashfree && ['cashfree', cashfree.environment !== 'production'], easebuzz && ['easebuzz', easebuzz.environment !== 'prod'], icici && ['icici', icici.environment !== 'prod']].filter(Boolean).map(([key, test]) => ({ key, name: NAMES[key], test }));
  const first = text(preferred?.gatewayname).toLowerCase();
  return list.sort((a, b) => Number(first.includes(b.key)) - Number(first.includes(a.key)));
}
async function cashfree(config, path, body) {
  const base = config.environment === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg';
  const response = await fetch(base + path, { method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(30000),
    headers: { 'Content-Type': 'application/json', 'x-client-id': config.appid, 'x-client-secret': config.secretkey, 'x-api-version': config.apiVersion || '2023-08-01' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw fail(data.message || 'Cashfree did not accept the request');
  return data;
}
// Runs one of the existing gateway start handlers and returns its answer.
function run(handler, body, req) {
  return new Promise((resolve, reject) => {
    let code = 200;
    const res = { status(c) { code = c; return this; }, json(d) { if (code >= 400 || !d?.success) reject(fail(d?.message || 'The payment gateway did not respond')); else resolve(d.data); } };
    Promise.resolve(handler({ body, headers: req.headers, protocol: req.protocol, query: {} }, res)).catch(reject);
  });
}

/* ---------- create ---------- */
function cleanItems(list) {
  if (!Array.isArray(list) || !list.length) throw fail('Select at least one fee item');
  if (list.length > 100) throw fail('Select fewer fee items');
  const items = list.map(i => ({ id: text(i?.id), paise: paise(i?.amount) }));
  if (items.some(i => !/^[a-f\d]{24}$/i.test(i.id))) throw fail('Select valid fee items');
  if (new Set(items.map(i => i.id.toLowerCase())).size !== items.length) throw fail('The same fee item is selected twice');
  if (list.some((i, k) => !Number.isFinite(Number(i.amount)) || items[k].paise <= 0 || Math.abs(Number(i.amount) * 100 - items[k].paise) > 1e-6)) throw fail('Every amount must be more than 0, with at most 2 decimals');
  return items;
}
function cleanOrigin(value) {
  let url; try { url = new URL(text(value)); } catch { throw fail('The site address is not valid'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw fail('The site address is not valid');
  return url.origin;
}
async function create(actor, body = {}, extra = {}) {
  const colid = Number(actor.colid), items = cleanItems(body.items), origin = cleanOrigin(body.origin), minutes = Number(body.minutes) || 30, remarks = text(body.remarks);
  if (!MINUTES.includes(minutes)) throw fail('Choose how long the QR code stays valid');
  if (remarks.length > 300) throw fail('Remarks can have at most 300 letters');
  if (!/^[a-f\d]{24}$/i.test(text(body.studentid))) throw fail('Select a student');
  const student = await User.findOne({ _id: text(body.studentid), colid, role: /^student$/i }).select('name regno email phone program programcode admissionapplicationid').lean();
  if (!student) throw fail('Student not found', 404);
  if (!text(student.regno)) throw fail('This student has no registration number');
  const ledgers = await Ledger.find({ _id: { $in: items.map(i => i.id) }, colid, regno: student.regno }).lean(), by = new Map(ledgers.map(l => [String(l._id), l]));
  const rows = items.map(i => {
    const l = by.get(i.id); if (!l) throw fail('A selected fee item is no longer in this student’s ledger. Load the fees again.');
    if (paise(l.balance) < i.paise) throw fail(`${l.feeitem}: the amount is more than the balance. Load the fees again.`, 409);
    return { ledgerid: i.id, feegroup: l.feegroup, feeitem: l.feeitem, academicyear: l.academicyear, semester: l.semester, amount: i.paise / 100 };
  });
  const credits = require('./creditLedger'), { total, creditP } = credits.splitCredit(items, body.credit || 0), amount = (total - creditP) / 100;
  if (amount < 1) throw fail('The smallest amount for a QR payment is ₹1');
  const programcode = text(ledgers[0].programcode || student.programcode), available = await gateways(colid, programcode);
  if (!available.length) throw fail('No payment gateway is active. Set up Cashfree (Client), Easebuzz or ICICI first.');
  const gateway = available.find(g => g.key === text(body.gateway)); if (!gateway) throw fail('Choose an active payment gateway');
  await sweep(colid, { regno: student.regno });
  const open = await Qr.findOne({ colid, regno: student.regno, 'items.ledgerid': { $in: items.map(i => i.id) }, $or: [{ status: 'Waiting', expiresAt: { $gt: new Date() } }, { status: { $in: ['Paid', 'Review'] } }] }).lean();
  if (open) throw fail(open.status === 'Waiting' ? 'A QR code for one of these fees is already waiting for payment. Use it, or cancel it first.' : 'A QR payment for one of these fees was received but has no receipt yet. Open QR payments to finish it.', 409, { existing: view(open) });
  const token = crypto.randomBytes(32).toString('hex'), transactionid = `CFQR-${colid}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, expiresAt = new Date(Date.now() + minutes * 60000);
  // The credit is set aside while the QR code is open, with an hour to spare for a slow payment.
  if (creditP) await credits.hold(colid, credits.ofStudent(student), `${transactionid}-CR`, creditP, new Date(+expiresAt + 3600000));
  try { return (await Qr.create({ colid, token, transactionid, ...(creditP ? { creditamount: creditP / 100 } : {}), studentid: String(student._id), student: student.name, regno: student.regno, email: student.email, phone: student.phone, program: student.program, programcode,
    items: rows, amount, gateway: gateway.key, origin, remarks, ...(body.accounts === true && !extra.channel ? { accounts: true } : {}), ...extra, expiresAt, createdby: actor.email, createdbyname: actor.name, history: [{ action: 'Created', by: actor.email, at: new Date() }] })).toObject(); }
  catch (e) { if (creditP) await credits.release(colid, `${transactionid}-CR`); throw e; }
}
const link = r => (r.channel === 'Student' ? `${r.origin}${r.returnpath}?payment=${r.token}` : `${r.origin}/counter-fee-pay?token=${r.token}`);
const how = r => (r.channel === 'Student' ? 'online payment' : 'QR payment'), act = r => (r.channel === 'Student' ? 'Student Online Payment' : 'Counter QR Payment');
const statusOf = r => (r.status === 'Waiting' && new Date(r.expiresAt) <= new Date() ? 'Expired' : r.status);
// What staff screens get.
const view = r => ({ _id: String(r._id), student: r.student, regno: r.regno, items: r.items, amount: r.amount, kind: r.kind || 'Fees', channel: r.channel || 'Counter', creditamount: r.creditamount || 0, gateway: NAMES[r.gateway], status: statusOf(r), url: link(r), local: /^https?:\/\/(localhost|127\.|\[::1\])/i.test(r.origin), opened: r.attempts?.length > 0,
  transactionid: r.status === 'Posted' ? r.transactionid : '', accounting: r.accounting || null, gatewayref: r.gatewayref || '', paidAt: r.paidAt || null, problem: r.problem || '', note: r.note || '', remarks: r.remarks || '', expiresAt: r.expiresAt, createdAt: r.createdAt, createdbyname: r.createdbyname || r.createdby || '' });

/* ---------- payer opens checkout ---------- */
async function start(row, req) {
  row = await refresh(row, true);
  if (statusOf(row) !== 'Waiting') return { row };
  // One checkout at a time, so two taps do not open two orders.
  const now = new Date(), claimed = await Qr.findOneAndUpdate({ _id: row._id, status: 'Waiting', $or: [{ starting: null }, { starting: { $lt: new Date(+now - 40000) } }] }, { $set: { starting: now } }, { new: true }).lean();
  if (!claimed) throw fail('The payment page is already opening. Please wait a moment and try again.', 409);
  const save = a => Qr.updateOne({ _id: row._id }, { $push: { attempts: { ...a, gateway: row.gateway, at: new Date() } } });
  try {
    if (row.gateway === 'cashfree') {
      const config = await cashfreeConfig(row.colid); if (!config) throw fail('Cashfree is not active. Ask the counter for a new QR code.');
      const last = [...claimed.attempts].reverse().find(a => a.sessionid && a.configid === String(config._id));
      if (last && +now - new Date(last.at) < 20 * 60000 && (await cashfree(config, `/orders/${encodeURIComponent(last.ref)}`)).order_status === 'ACTIVE') return { row, sessionid: last.sessionid, mode: config.environment };
      const orderid = `CFQR-${crypto.randomBytes(12).toString('hex')}`;
      const data = await cashfree(config, '/orders', { order_id: orderid, order_amount: row.amount, order_currency: 'INR', order_note: 'Student fees',
        order_expiry_time: new Date(Math.max(+new Date(row.expiresAt), +now + 20 * 60000)).toISOString(),
        customer_details: { customer_id: text(row.studentid), customer_name: text(row.student).slice(0, 90) || 'Student', customer_email: emailOf(row.email), customer_phone: phoneOf(row.phone) }, order_meta: { return_url: link(row) } });
      if (!data.payment_session_id) throw fail('Cashfree did not open a payment');
      await save({ ref: orderid, configid: String(config._id), sessionid: data.payment_session_id });
      await CashfreeLog.create({ colid: row.colid, orderid, amount: row.amount, originalamount: row.amount, configid: String(config._id), configscope: 'Client', environment: config.environment, source: 'CounterFeeQR', regno: row.regno, customername: row.student, customeremail: row.email, customerphone: row.phone, paymentsessionid: data.payment_session_id, cashfreeorderid: text(data.cf_order_id), status: data.order_status || 'ACTIVE', feeitem: 'Counter QR payment', user: row.createdby }).catch(e => console.error('Counter QR cashfree log', e.message));
      return { row, sessionid: data.payment_session_id, mode: config.environment };
    }
    // No sourceid here: that would make the online fee pages post this payment as well.
    const body = { colid: row.colid, student: row.student, regno: row.regno, amount: row.amount, feeitem: 'Counter fee payment', type: 'Student', source: 'CounterFeeQR', description: row.transactionid, email: row.email, phone: row.phone, programcode: row.programcode, user: row.createdby, name: row.createdbyname, frontendcallbackurl: link(row) };
    const data = row.gateway === 'easebuzz' ? await run(require('../controllers/easebuzzpaymentprocessctlrds').initiateEasebuzzPayment, body, req) : await run(require('../controllers/icicipaymentprocessctlrds').initiateIciciPayment, body, req);
    await save({ ref: data.refno, merchanttxnno: data.merchantTxnNo, configid: text(data.payment?.gatewayconfigid) });
    return { row, paymenturl: data.paymenturl };
  } finally { await Qr.updateOne({ _id: row._id }, { $set: { starting: null } }); }
}

/* ---------- did the gateway get the money? ---------- */
// Returns null (not paid) or { ref, amount }.
async function confirmed(row, a) {
  if (a.gateway === 'cashfree') {
    const config = await CashfreeConfig.findOne({ _id: a.configid, colid: row.colid }).lean(); if (!config) throw fail('The Cashfree setup used for this payment was deleted');
    const d = await cashfree(config, `/orders/${encodeURIComponent(a.ref)}`);
    if (d.order_id !== a.ref || d.order_status !== 'PAID') return null;
    await CashfreeLog.updateOne({ colid: row.colid, orderid: a.ref }, { $set: { status: 'PAID', paymentstatus: 'Paid', paidamount: d.order_amount, paiddate: new Date(), verifyresponse: d } });
    return { ref: text(d.cf_order_id) || a.ref, amount: d.order_amount, currency: d.order_currency };
  }
  if (a.gateway === 'easebuzz') {
    // Set to SUCCESS only by the callback, after its hash was checked with the merchant salt.
    const p = await EasebuzzPayment.findOne({ colid: row.colid, refno: a.ref }).lean();
    return p?.status === 'SUCCESS' ? { ref: text(p.gatewayresponse?.easepayid) || a.ref, amount: p.paidamount } : null;
  }
  // The ICICI callback can arrive without a hash, so ICICI itself is always asked.
  const config = await IciciConfig.findOne({ _id: a.configid, colid: row.colid }).lean(); if (!config) throw fail('The ICICI setup used for this payment was deleted');
  const handler = new IciciHandler({ merchantId: config.merchantid, aggregatorId: config.aggregatorid, secretKey: config.secretkey, env: config.environment, saleUrl: config.saleurl, commandUrl: config.commandurl });
  const { response: d } = await handler.checkStatus(a.merchanttxnno), said = iciciPaid(d, a.merchanttxnno);
  if (said) { await IciciPayment.updateOne({ colid: row.colid, refno: a.ref }, { $set: { status: 'SUCCESS', paiddate: new Date(), paidamount: row.amount } }); return { ref: said.ref || a.ref, amount: said.amount ?? row.amount }; }
  const p = await IciciPayment.findOne({ colid: row.colid, refno: a.ref }).select('status').lean();
  if (p?.status === 'SUCCESS') throw fail('ICICI sent a success message, but its status check has not confirmed it yet. Check this payment in the ICICI portal.');
  return null;
}
// Only the transaction status counts; "request processed successfully" is about the enquiry, not the payment.
function iciciPaid(d, merchantTxnNo) {
  const status = text(d?.txnStatus || d?.transactionStatus).toUpperCase(), no = text(d?.merchantTxnNo || d?.originalTxnNo);
  if (!['SUC', 'SUCCESS', 'SUCCESSFUL', 'PAID'].includes(status) || (no && no !== merchantTxnNo)) return null;
  const amount = text(d.amount || d.txnAmount);
  return { ref: text(d.txnID || d.txnId || d.paymentID), amount: amount && Number.isFinite(Number(amount)) ? Number(amount) : undefined };
}
// Brings a row up to date. force skips the short pause between gateway checks.
async function refresh(row, force = false) {
  if (row.status === 'Paid') return post(row);
  if (!OPEN.includes(row.status) || !row.attempts?.length) return row;
  if (!force && row.checkedAt && Date.now() - new Date(row.checkedAt) < 4000) return row;
  await Qr.updateOne({ _id: row._id }, { $set: { checkedAt: new Date() } });
  let problem = '';
  for (const a of [...row.attempts].reverse().slice(0, 6)) {
    let paid = null; try { paid = await confirmed(row, a); } catch (e) { problem = problem || e.message; continue; }
    if (!paid) continue;
    const right = paise(paid.amount) === paise(row.amount) && (!paid.currency || paid.currency === 'INR');
    const done = await Qr.findOneAndUpdate({ _id: row._id, status: { $in: OPEN } }, { $set: { status: right ? 'Paid' : 'Review', gatewayref: paid.ref, paidref: a.ref, paidAt: new Date(), problem: right ? '' : `The gateway received ₹${paid.amount}, not ₹${row.amount}.` }, $push: { history: { action: 'Paid', ref: paid.ref, at: new Date() } } }, { new: true }).lean();
    return done ? (done.status === 'Paid' ? post(done) : done) : Qr.findById(row._id).lean();
  }
  if (problem !== text(row.problem)) await Qr.updateOne({ _id: row._id, status: { $in: OPEN } }, { $set: { problem } });
  return { ...row, problem };
}

// Catches payments whose payer closed the page before it could report back.
async function sweep(colid, only = {}) {
  const rows = await Qr.find({ colid, ...only, status: { $in: [...OPEN, 'Paid'] }, 'attempts.0': { $exists: true }, createdAt: { $gte: new Date(Date.now() - 3 * 86400000) }, $or: [{ checkedAt: null }, { checkedAt: { $lt: new Date(Date.now() - 20000) } }] }).sort({ checkedAt: 1 }).limit(10).lean();
  await Promise.all(rows.map(r => refresh(r, true).catch(e => console.error('Counter QR check', e.message))));
}

/* ---------- ledger + receipt, together and once ---------- */
async function post(row) {
  const session = await mongoose.startSession(); let changed = [];
  try {
    await session.withTransaction(async () => {
      changed = [];
      if (await Receipt.findOne({ transactionid: row.transactionid }).session(session).lean()) { await Qr.updateOne({ _id: row._id }, { $set: { status: 'Posted', problem: '' } }, { session }); return; }
      const student = await User.findOne({ _id: row.studentid, colid: row.colid }).select('name email phone address academicyear admissionyear regulation program programcode semester section Major Minor major minor regno admissionapplicationid').session(session).lean() || {};
      const paiddate = new Date(indiaDay(row.paidAt || new Date())), details = `${NAMES[row.gateway]} ${how(row)}`, items = [], posted = note => Qr.updateOne({ _id: row._id }, { $set: { status: 'Posted', problem: '', ...(note ? { note } : {}) }, $push: { history: { action: 'Receipt created', at: new Date() } } }, { session });
      if (row.kind === 'Credit') { await require('./creditLedger').fromQr(row, NAMES[row.gateway], session); await posted(); return; }
      if (row.creditamount) {
        const out = await require('./creditLedger').settle(session, { colid: row.colid, student: { ...student, _id: row.studentid, regno: row.regno }, items: row.items.map(i => ({ id: i.ledgerid, feeitem: i.feeitem, paise: paise(i.amount) })), creditP: paise(row.creditamount), txid: row.transactionid, short: true,
          actor: { email: row.createdby, name: row.createdbyname }, pay: { paymode: 'PG', reference: row.gatewayref, paydetails: `${details}: ${row.gatewayref}`, paiddate, remarks: row.remarks || '', action: act(row) } });
        changed = out.changed; await posted(out.short ? `₹${out.short} of the credit was no longer available, so that amount is still due in the ledger.` : ''); return;
      }
      for (const i of row.items) {
        const l = await Ledger.findOne({ _id: i.ledgerid, colid: row.colid, regno: row.regno }).session(session).lean();
        if (!l || paise(l.balance) < paise(i.amount)) throw fail(`${i.feeitem}: the ledger balance is now ₹${l ? Number(l.balance) || 0 : 0}, less than the ₹${i.amount} paid by QR.`, 409, { review: true });
        const newpaid = (paise(l.paid) + paise(i.amount)) / 100, newbalance = (paise(l.balance) - paise(i.amount)) / 100, pick = f => l[f] || student[f] || '';
        const r = await Ledger.updateOne({ _id: l._id, colid: row.colid, paid: l.paid ?? null, balance: l.balance }, { $set: { paid: newpaid, balance: newbalance, pg: (paise(l.pg) + paise(i.amount)) / 100, paiddate, paymode: 'PG', paydetails: `${details}: ${row.gatewayref}`, feecounter: row.createdby, ...(newbalance <= 0 ? { status: 'paid' } : {}) },
          $push: { approvalhistory: { action: act(row), transactionid: row.transactionid, user: row.createdby, remarks: row.remarks, date: new Date(), paiddate, amountreceived: i.amount, oldpaid: l.paid || 0, newpaid, oldbalance: l.balance, newbalance } } }, { session });
        if (r.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
        changed.push(l._id);
        items.push({ ledgerid: String(l._id), ...Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'programcode', 'semester'].map(f => [f, pick(f)])), program: student.program || l.program || row.program || '', section: student.section || '', major: l.major || student.Major || student.major || '', minor: l.minor || student.Minor || student.minor || '',
          student: l.student || student.name || row.student, regno: row.regno, email: student.email || row.email || '', phone: student.phone || row.phone || '', address: student.address || '', ...Object.fromEntries(['feegroup', 'feeitem', 'feecategory', 'feetype', 'feebook', 'cashbook'].map(f => [f, l[f] || ''])),
          amount: Number(l.amount) || 0, previouspaid: l.paid || 0, previousbalance: l.balance, paidamount: i.amount, newpaid, newbalance });
      }
      const first = items[0];
      await Receipt.create([{ colid: row.colid, transactionid: row.transactionid, paiddate, referenceNumber: row.gatewayref, paymode: 'PG', paydetails: details, remarks: row.remarks, transactionremarks: row.remarks, collectedby: row.createdby, collectedbyname: row.createdbyname, totalpaid: row.amount,
        ...Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section', 'major', 'minor', 'student', 'regno', 'email', 'phone', 'address'].map(f => [f, first[f]])), items }], { session });
      await posted();
    });
  } catch (e) {
    if (e.code !== 11000) {
      // The money is in: keep the row as paid and say why there is no receipt yet.
      const problem = e.extra?.review ? e.message : e.code === 20 ? 'Receipts for QR payments need a MongoDB replica set (transactions).' : 'The payment is received but the receipt could not be saved. Try again.';
      if (!e.extra?.review) console.error('Counter QR posting', row.transactionid, e.message);
      await Qr.updateOne({ _id: row._id, status: { $in: ['Paid', 'Review'] } }, { $set: { status: e.extra?.review ? 'Review' : 'Paid', problem } });
      changed = [];
    }
  } finally { await session.endSession(); }
  for (const id of changed) { try { await require('./examRollPayments').ledgerChanged(await Ledger.findById(id).lean()); } catch (e) { console.error('Exam roll update after QR payment', e.message); } }
  const now = await Qr.findById(row._id).lean();
  if (now?.status === 'Posted' && now.accounts && !now.accounting) { const accounting = await require('./feeAutoPost').postReceipt({ colid: now.colid, email: now.createdby, name: now.createdbyname }, now.transactionid); return Qr.findByIdAndUpdate(now._id, { $set: { accounting } }, { new: true }).lean(); }
  return now;
}

/* ---------- staff actions ---------- */
async function cancel(row, actor) {
  row = await refresh(row, true);
  if (row.status !== 'Waiting') return row;
  const done = await Qr.findOneAndUpdate({ _id: row._id, status: 'Waiting' }, { $set: { status: 'Cancelled' }, $push: { history: { action: 'Cancelled', by: actor.email, at: new Date() } } }, { new: true }).lean();
  if (done?.creditamount) await require('./creditLedger').release(done.colid, `${done.transactionid}-CR`);
  return done || Qr.findById(row._id).lean();
}
async function retry(row) {
  if (!['Paid', 'Review'].includes(row.status)) throw fail('Only a received payment without a receipt can be tried again');
  if (row.status === 'Review' && /^The gateway received/.test(row.problem || '')) throw fail('The amounts differ, so this payment cannot be posted automatically. Refund it or record it by hand, then close it.');
  return post(row);
}
async function close(row, actor, note) {
  note = text(note); if (note.length < 5 || note.length > 300) throw fail('Write what was done, for example refunded (5 to 300 letters)');
  const done = await Qr.findOneAndUpdate({ _id: row._id, status: 'Review' }, { $set: { status: 'Closed', note }, $push: { history: { action: 'Closed', by: actor.email, note, at: new Date() } } }, { new: true }).lean();
  if (!done) throw fail('Only a payment that needs checking can be closed', 409);
  if (done.creditamount) await require('./creditLedger').release(done.colid, `${done.transactionid}-CR`);
  return done;
}
module.exports = { cashfree, cashfreeConfig, run, emailOf, phoneOf, NAMES, MINUTES, fail, gateways, confirmed, create, start, refresh, sweep, post, cancel, retry, close, view, statusOf, link, cleanItems, cleanOrigin, iciciPaid, indiaDay };
