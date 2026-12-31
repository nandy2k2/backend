// Credit ledger rules. Money is counted in paise. A credit is used through its rev number, so it can never be used twice;
// oldest credit is used first.
const crypto = require('crypto'), mongoose = require('mongoose');
const Credit = require('../Models/creditledgerds'), Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds');
const Cheque = require('../Models/chequefeespaymentds'), User = require('../Models/user'), Qr = require('../Models/counterqrpaymentds');
const { range } = require('./feesReports');

const MODE = 'Credit ledger', LIVE = ['Available', 'Partly used'];
const MODES = ['Cash', 'UPI', 'Card', 'NEFT', 'RTGS', 'Cheque'], NEEDS = { UPI: 'UPI reference', Card: 'card reference number', NEFT: 'UTR number', RTGS: 'UTR number' };
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const fail = (message, status = 400, extra) => Object.assign(new Error(message), { status, extra });
const paise = v => Math.round(Number(v || 0) * 100);
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const phoneKey = v => { const d = text(v).replace(/\D/g, '').slice(-10); return d.length === 10 ? d : ''; };
const indiaDay = d => new Date(+d + 330 * 60000).toISOString().slice(0, 10);
const newNo = () => `CR-${indiaDay(new Date()).replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const statusFor = (amountP, usedP) => (usedP <= 0 ? 'Available' : usedP >= amountP ? 'Utilized' : 'Partly used');
const DETAILS = ['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'];

function money(v, label = 'Amount') {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || typeof v === 'object' || !Number.isFinite(n) || n < 1 || n > 1e7 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw fail(`${label} must be from ₹1 to ₹1,00,00,000, with at most 2 decimals`);
  return Math.round(n * 100) / 100;
}
function day(v) {
  const s = text(v) || indiaDay(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(+new Date(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw fail('Choose a valid payment date');
  if (s > indiaDay(new Date())) throw fail('The payment date cannot be in the future');
  return new Date(s);
}
async function tx(fn) {
  const session = await mongoose.startSession(); let out;
  try { await session.withTransaction(async () => { out = await fn(session); }); return out; }
  catch (e) { if (e.code === 20) throw fail('This needs a MongoDB replica set (transactions). Nothing was saved.', 503); throw e; } finally { await session.endSession(); }
}

/* ---------- whose credit ---------- */
// who = { studentid, regno, email, applicationid } for a student, or { leadid, email, phone } with lead: true.
function whoseQuery(who) {
  const or = [];
  if (who.lead) {
    if (text(who.leadid)) or.push({ leadid: text(who.leadid) });
    // Provisional fees paid before the lead existed. Email alone is not enough, because a lead can change their own email.
    if (text(who.email) && phoneKey(who.phone)) or.push({ leadid: { $in: [null, ''] }, source: 'Provisional fee', email: text(who.email).toLowerCase(), phone: new RegExp(`${phoneKey(who.phone)}$`) });
  } else {
    if (text(who.studentid)) or.push({ studentid: text(who.studentid) });
    if (text(who.regno)) or.push({ regno: exact(who.regno) });
    if (text(who.email)) or.push({ email: text(who.email).toLowerCase() });
    if (text(who.applicationid)) or.push({ applicationid: text(who.applicationid) });
  }
  if (!or.length) throw fail('Select a student');
  return { $or: or };
}
const ofStudent = s => ({ studentid: String(s._id), regno: s.regno, email: s.email, applicationid: s.admissionapplicationid ? String(s.admissionapplicationid) : '' });
const freeOf = (r, ref, now = new Date()) => (LIVE.includes(r.status) ? Math.max(0, paise(r.balance) - (r.holds || []).filter(h => h.ref !== ref && new Date(h.until) > now).reduce((t, h) => t + paise(h.amount), 0)) : 0);
const rowsFor = (colid, who, session) => { const q = Credit.find({ colid, status: { $in: LIVE }, ...whoseQuery(who) }).sort({ datepaid: 1, createdAt: 1 }); return (session ? q.session(session) : q).lean(); };
async function available(colid, who) { return (await rowsFor(Number(colid), who)).reduce((t, r) => t + freeOf(r), 0) / 100; }

/* ---------- hold, release, use, give back ---------- */
async function hold(colid, who, ref, amountP, until) {
  for (let turn = 0; turn < 6; turn++) {
    const rows = await rowsFor(colid, who); let need = amountP, clash = false;
    if (rows.reduce((t, r) => t + freeOf(r, ref), 0) < need) break;
    for (const r of rows) {
      const take = Math.min(need, freeOf(r, ref)); if (!take) continue;
      const ok = await Credit.updateOne({ _id: r._id, colid, rev: r.rev }, { $set: { holds: [...r.holds.filter(h => h.ref !== ref && new Date(h.until) > new Date()), { ref, amount: take / 100, until }] }, $inc: { rev: 1 } });
      if (!ok.modifiedCount) { clash = true; break; }
      need -= take; if (!need) return;
    }
    await release(colid, ref); if (!clash) break;
  }
  throw fail('The available credit has changed. Load the fees again.', 409);
}
const release = (colid, ref) => Credit.updateMany({ colid, 'holds.ref': ref }, { $pull: { holds: { ref } }, $inc: { rev: 1 } });

// Uses up to amountP for ref and returns the paise used. Calling it again with the same ref never uses more.
async function use(colid, who, ref, amountP, info = {}, session) {
  const opt = session ? { session } : {};
  const usedBefore = Credit.find({ colid, uses: { $elemMatch: { ref, reversed: null } } });
  let got = (await (session ? usedBefore.session(session) : usedBefore).lean()).flatMap(r => r.uses.filter(u => u.ref === ref && !u.reversed)).reduce((t, u) => t + paise(u.amount), 0);
  for (let turn = 0; turn < 6 && got < amountP; turn++) {
    let clash = false;
    for (const r of await rowsFor(colid, who, session)) {
      const take = Math.min(amountP - got, freeOf(r, ref)); if (take <= 0) continue;
      const usedP = paise(r.used) + take;
      const ok = await Credit.updateOne({ _id: r._id, colid, rev: r.rev }, { $set: { used: usedP / 100, balance: (paise(r.amount) - usedP) / 100, status: statusFor(paise(r.amount), usedP), holds: (r.holds || []).filter(h => h.ref !== ref) }, $inc: { rev: 1 }, $push: { uses: { ref, amount: take / 100, at: new Date(), ...info } } }, opt);
      if (!ok.modifiedCount) { clash = true; break; }
      got += take; if (got >= amountP) break;
    }
    if (!clash) break;
  }
  return got;
}
// A cancelled "Credit ledger" receipt puts the credit back.
async function giveBack(colid, ref, by, session) {
  const rows = await Credit.find({ colid, uses: { $elemMatch: { ref, reversed: null } } }).session(session).lean(); let total = 0;
  for (const r of rows) {
    const back = r.uses.filter(u => u.ref === ref && !u.reversed).reduce((t, u) => t + paise(u.amount), 0), usedP = Math.max(0, paise(r.used) - back); total += back;
    const ok = await Credit.updateOne({ _id: r._id, colid, rev: r.rev }, { $set: { used: usedP / 100, balance: (paise(r.amount) - usedP) / 100, ...(r.status === 'Cancelled' ? {} : { status: statusFor(paise(r.amount), usedP) }), uses: r.uses.map(u => (u.ref === ref && !u.reversed ? { ...u, reversed: new Date(), reversedby: by } : u)) }, $inc: { rev: 1 }, $push: { history: { action: 'Credit returned', by, amount: back / 100, ref, at: new Date() } } }, { session });
    if (!ok.modifiedCount) throw fail('The credit changed while cancelling. Try again.', 409);
  }
  return total / 100;
}

/* ---------- adding credit ---------- */
async function studentOf(colid, id, session) {
  if (!/^[a-f\d]{24}$/i.test(text(id))) throw fail('Select a student');
  const q = User.findOne({ _id: text(id), colid, role: /^student$/i }).select('name regno email phone address academicyear admissionyear regulation program programcode semester section Major Minor major minor admissionapplicationid');
  const s = await (session ? q.session(session) : q).lean(); if (!s) throw fail('Student not found', 404); return s;
}
// The lead this student came from, so the credit also shows in their lead login.
async function leadOf(colid, { applicationid, email, phone }) {
  const Application = require('../Models/admissionapplicationdynamic'), { Lead } = require('../Models/crm2ds');
  if (/^[a-f\d]{24}$/i.test(text(applicationid))) { const a = await Application.findOne({ _id: text(applicationid), colid }).select('crmleadid').lean(); if (a?.crmleadid) return String(a.crmleadid); }
  // Both must match: a lead can change their own email in the lead portal.
  if (!text(email) || !phoneKey(phone)) return '';
  const l = await Lead.findOne({ colid, email: exact(email) }).select('phone').lean(); return l && phoneKey(l.phone) === phoneKey(phone) ? String(l._id) : '';
}
function cleanFee(b, student = {}) {
  const v = Object.fromEntries([...DETAILS, 'feegroup', 'feecategory', 'feeitem', 'feetype'].map(f => [f, text(b[f]) || (DETAILS.includes(f) ? text(student[f]) : '')]));
  if (!v.academicyear) throw fail('Choose the academic year');
  if (!v.programcode) throw fail('Choose the program');
  if (!v.feecategory) throw fail('Choose or type the fee category');
  if (!v.feeitem) throw fail('Choose or type the fee item');
  if (Object.values(v).some(x => x.length > 200)) throw fail('One of the fee details is too long');
  const remarks = text(b.remarks); if (remarks.length > 300) throw fail('Remarks can have at most 300 letters');
  return { ...v, feegroup: v.feegroup || 'Ad hoc fee', remarks, amount: money(b.amount) };
}
function cleanMode(b) {
  const paymode = MODES.find(m => m === text(b.paymode)); if (!paymode) throw fail('Choose how the payment was received');
  const reference = text(b.reference), chequenumber = text(b.chequenumber), paydetails = text(b.paydetails).slice(0, 500);
  if (NEEDS[paymode] && !reference) throw fail(`Enter the ${NEEDS[paymode]}`);
  if (paymode === 'Cheque' && !chequenumber) throw fail('Enter the cheque number');
  if (reference.length > 100 || chequenumber.length > 30) throw fail('The reference is too long');
  return { paymode, reference, chequenumber: paymode === 'Cheque' ? chequenumber : '', paydetails };
}
const identity = (s, leadid) => ({ studentid: String(s._id), applicationid: s.admissionapplicationid ? String(s.admissionapplicationid) : '', leadid, student: s.name, regno: text(s.regno), email: text(s.email).toLowerCase(), phone: text(s.phone) });
async function creditReceipt(c, student, session, txid) {
  const same = Object.fromEntries([...DETAILS, 'student', 'regno', 'email', 'phone'].map(f => [f, c[f] || ''])), address = text(student?.address);
  const [r] = await Receipt.create([{ colid: c.colid, transactionid: txid || `CRL-${c.colid}-${c.creditno.slice(3)}`, paiddate: c.datepaid, referenceNumber: c.reference, chequenumber: c.chequenumber, paymode: c.source === 'QR code' ? 'PG' : c.paymode, paydetails: c.paydetails, remarks: c.remarks, transactionremarks: c.remarks || 'Added to the credit ledger', collectedby: c.collectedby, collectedbyname: c.collectedbyname, totalpaid: c.amount, ...same, address,
    items: [{ ledgerid: `credit:${c._id}`, ...same, address, feegroup: c.feegroup, feeitem: c.feeitem, feecategory: c.feecategory, feetype: c.feetype, amount: c.amount, previouspaid: 0, previousbalance: c.amount, paidamount: c.amount, newpaid: c.amount, newbalance: 0 }] }], { session });
  await Credit.updateOne({ _id: c._id }, { $set: { transactionid: r.transactionid, receiptno: r.receiptno || '' } }, { session });
  return { ...c, transactionid: r.transactionid, receiptno: r.receiptno || '' };
}
async function add(row, student, session, receipt = true) {
  const [doc] = await Credit.create([{ creditno: newNo(), balance: row.amount, status: 'Available', history: [{ action: 'Added', by: row.collectedby, at: new Date() }], ...row }], { session });
  return receipt ? creditReceipt(doc.toObject(), student, session, typeof receipt === 'string' ? receipt : '') : doc.toObject();
}
async function repeated(colid, studentid, mode) {
  const no = mode.paymode === 'Cheque' ? { chequenumber: exact(mode.chequenumber) } : mode.reference ? { reference: exact(mode.reference) } : null;
  if (no && await Credit.exists({ colid, studentid, paymode: mode.paymode, ...no, status: { $ne: 'Cancelled' } })) throw fail(`This ${mode.paymode === 'Cheque' ? 'cheque' : 'reference'} is already in this student’s credit ledger`, 409);
}
async function collect(actor, b = {}) {
  const colid = Number(actor.colid), student = await studentOf(colid, b.studentid), fee = cleanFee(b, student), mode = cleanMode(b), datepaid = day(b.datepaid);
  if (!/^[\w-]{16,64}$/.test(text(b.requestid))) throw fail('Reload the page and try again');
  await repeated(colid, String(student._id), mode);
  const leadid = await leadOf(colid, { applicationid: student.admissionapplicationid, email: student.email, phone: student.phone }), cheque = mode.paymode === 'Cheque';
  const row = { colid, ...identity(student, leadid), ...fee, ...mode, datepaid, source: 'Counter', sourceref: `counter:${colid}:${text(b.requestid)}`, collectedby: actor.email, collectedbyname: actor.name, ...(cheque ? { status: 'On hold', holdreason: 'Waiting for the cheque to clear' } : {}) };
  try { return await tx(session => add(row, student, session, !cheque)); }
  catch (e) { if (e.code === 11000 && e.keyPattern?.sourceref) return Credit.findOne({ colid, sourceref: row.sourceref }).lean(); throw e; }
}
// Staff confirm money that was on hold (a cleared cheque, or an online payment the gateway had not confirmed).
async function confirm(actor, id) {
  const colid = Number(actor.colid);
  return tx(async session => {
    const c = await Credit.findOneAndUpdate({ _id: id, colid, status: 'On hold' }, { $set: { status: 'Available', holdreason: '' }, $inc: { rev: 1 }, $push: { history: { action: 'Confirmed', by: actor.email, at: new Date() } } }, { new: true, session }).lean();
    if (!c) throw fail('Only credit that is on hold can be confirmed', 409);
    return c.source === 'Counter' && !c.transactionid ? creditReceipt(c, null, session) : c;
  });
}
async function cancel(actor, id, reason) {
  reason = text(reason); if (reason.length < 5 || reason.length > 300) throw fail('Write why it is cancelled, for example refunded (5 to 300 letters)');
  const colid = Number(actor.colid);
  return tx(async session => {
    const c = await Credit.findOne({ _id: id, colid }).session(session).lean(); if (!c) throw fail('Credit not found', 404);
    if (c.status === 'Cancelled') throw fail('This credit is already cancelled', 409);
    if (paise(c.used) > 0) throw fail('Part of this credit is already used. Cancel the receipt that used it first.', 409);
    if (c.holds.some(h => new Date(h.until) > new Date())) throw fail('This credit is set aside for an online payment that is still open. Cancel that payment or wait until it expires.', 409);
    const at = new Date(), done = await Credit.findOneAndUpdate({ _id: c._id, rev: c.rev }, { $set: { status: 'Cancelled', balance: 0, cancelreason: reason, cancelledby: actor.email, cancelledat: at }, $inc: { rev: 1 }, $push: { history: { action: 'Cancelled', by: actor.email, reason, at } } }, { new: true, session }).lean();
    if (!done) throw fail('The credit changed while cancelling. Try again.', 409);
    if (/^award:/.test(c.sourceref || '')) await require('./feeAwards').closed(colid, { _id: c.sourceref.slice(6) }, actor, reason, session);
    if (c.transactionid) await Receipt.updateOne({ colid, transactionid: c.transactionid }, { $set: { cancelled: true, cancelreason: 'Credit cancelled', cancelnote: reason, cancelledby: actor.email, cancelledat: at } }, { session });
    return done;
  });
}

/* ---------- ad hoc QR code ---------- */
async function createQr(actor, b = {}) {
  const P = require('./counterQrPayment'), colid = Number(actor.colid), student = await studentOf(colid, b.studentid), fee = cleanFee(b, student), origin = P.cleanOrigin(b.origin), minutes = Number(b.minutes) || 30;
  if (!text(student.regno)) throw fail('This student has no registration number');
  if (!P.MINUTES.includes(minutes)) throw fail('Choose how long the QR code stays valid');
  const list = await P.gateways(colid, fee.programcode), gateway = list.find(g => g.key === text(b.gateway));
  if (!gateway) throw fail(list.length ? 'Choose an active payment gateway' : 'No payment gateway is active. Set up Cashfree (Client), Easebuzz or ICICI first.');
  await P.sweep(colid, { regno: student.regno });
  const open = await Qr.findOne({ colid, kind: 'Credit', studentid: String(student._id), 'items.feeitem': fee.feeitem, amount: fee.amount, $or: [{ status: 'Waiting', expiresAt: { $gt: new Date() } }, { status: { $in: ['Paid', 'Review'] } }] }).lean();
  if (open) throw fail(open.status === 'Waiting' ? 'A QR code for the same fee and amount is already waiting for payment. Use it, or cancel it first.' : 'A QR payment for this fee was received but has no receipt yet. Open QR payments to finish it.', 409, { existing: P.view(open) });
  return (await Qr.create({ colid, kind: 'Credit', credit: fee, token: crypto.randomBytes(32).toString('hex'), transactionid: `CFQR-${colid}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, studentid: String(student._id), student: student.name, regno: student.regno, email: student.email, phone: student.phone, program: fee.program, programcode: fee.programcode,
    items: [{ ledgerid: 'credit', feegroup: fee.feegroup, feeitem: fee.feeitem, academicyear: fee.academicyear, semester: fee.semester, amount: fee.amount }], amount: fee.amount, gateway: gateway.key, origin, remarks: fee.remarks, expiresAt: new Date(Date.now() + minutes * 60000), createdby: actor.email, createdbyname: actor.name, history: [{ action: 'Created', by: actor.email, at: new Date() }] })).toObject();
}
// Called by the QR service, inside its transaction, once the gateway has confirmed the money.
async function fromQr(row, gateway, session) {
  const sourceref = `qr:${row._id}`, old = await Credit.findOne({ sourceref }).session(session).lean(); if (old) return old;
  const student = await studentOf(row.colid, row.studentid, session), leadid = await leadOf(row.colid, { applicationid: student.admissionapplicationid, email: student.email, phone: student.phone });
  return add({ colid: row.colid, ...identity(student, leadid), ...row.credit, amount: row.amount, paymode: 'QR code', reference: row.gatewayref, paydetails: `${gateway} QR payment`, datepaid: new Date(indiaDay(row.paidAt || new Date())), source: 'QR code', sourceref, collectedby: row.createdby, collectedbyname: row.createdbyname }, student, session, row.transactionid);
}

/* ---------- counter fee with credit ---------- */
// Pays ledger items partly from credit and partly with new money. Credit covers the first items. Must run inside a transaction.
async function settle(session, { colid, student, items, creditP, pay, actor, txid, short = false }) {
  const total = items.reduce((t, i) => t + i.paise, 0), moneyP = total - creditP, creditId = `${txid}-CR`, cheque = pay.paymode === 'Cheque' && !pay.cleared;
  const names = creditP ? Object.fromEntries((await Ledger.find({ _id: { $in: items.map(i => i.id) }, colid }).select('feeitem').session(session).lean()).map(l => [String(l._id), l.feeitem])) : {};
  const got = creditP ? await use(colid, ofStudent(student), creditId, creditP, { by: actor.email, byname: actor.name, purpose: 'Counter fee', items: items.map(i => ({ feeitem: i.feeitem || names[i.id] || '', amount: i.paise / 100 })) }, session) : 0;
  if (got < creditP && !short) throw fail(`Only ₹${got / 100} credit is available now. Load the fees again.`, 409);
  let poolC = got, poolM = moneyP; const parts = { credit: [], money: [] }, changed = [];
  const who = Object.fromEntries(['address', 'email', 'phone', 'section'].map(f => [f, text(student[f])]));
  for (const i of items) {
    const l = await Ledger.findOne({ _id: i.id, colid, regno: student.regno }).session(session).lean();
    if (!l || paise(l.balance) < i.paise) throw fail(`${i.feeitem || 'A fee item'}: the ledger balance is now ₹${l ? Number(l.balance) || 0 : 0}, less than the ₹${i.paise / 100} being paid. Load the fees again.`, 409, { review: true });
    const c = Math.min(i.paise, poolC), m = Math.min(i.paise - c, poolM); poolC -= c; poolM -= m;
    const now = cheque ? c : c + m, paid0 = paise(l.paid), bal0 = paise(l.balance), at = new Date(), history = [];
    const row = (amount, before) => ({ ledgerid: String(l._id), ...Object.fromEntries(DETAILS.map(f => [f, text(l[f]) || text(student[f])])), ...who, major: l.major || student.Major || student.major || '', minor: l.minor || student.Minor || student.minor || '', student: l.student || student.name, regno: student.regno, ...Object.fromEntries(['feegroup', 'feeitem', 'feecategory', 'feetype', 'feebook', 'cashbook'].map(f => [f, l[f] || ''])),
      amount: Number(l.amount) || 0, previouspaid: (paid0 + before) / 100, previousbalance: (bal0 - before) / 100, paidamount: amount / 100, newpaid: (paid0 + before + amount) / 100, newbalance: (bal0 - before - amount) / 100 });
    const note = (r, action, transactionid) => history.push({ action, transactionid, user: actor.email, remarks: pay.remarks, date: at, paiddate: pay.paiddate, amountreceived: r.paidamount, oldpaid: r.previouspaid, newpaid: r.newpaid, oldbalance: r.previousbalance, newbalance: r.newbalance });
    if (c) { const r = row(c, 0); parts.credit.push(r); note(r, 'Paid from credit ledger', creditId); }
    if (m) { const r = row(m, c); parts.money.push(r); if (!cheque) note(r, pay.action || 'Counter Fee Payment', txid); }
    if (!now) continue;
    const field = (pay.field ?? pay.paymode).toLowerCase(), money = cheque ? 0 : m, balance = (bal0 - now) / 100;
    const done = await Ledger.updateOne({ _id: l._id, colid, paid: l.paid ?? null, balance: l.balance }, { $set: { paid: (paid0 + now) / 100, balance, paiddate: pay.paiddate, paymode: money ? pay.paymode : MODE, paydetails: [money && (pay.paydetails || pay.reference), c && `Credit ledger ₹${c / 100}`].filter(Boolean).join('; '), feecounter: actor.email, ...(money && ['cash', 'upi', 'card', 'pg', 'neft', 'cheque'].includes(field) ? { [field]: (paise(l[field]) + money) / 100 } : {}), ...(balance <= 0 ? { status: 'paid' } : {}) }, $push: { approvalhistory: { $each: history } } }, { session });
    if (done.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
    changed.push(l._id);
  }
  const make = async (list, transactionid, data) => { if (!list.length) return null; const f = list[0];
    const [r] = await Receipt.create([{ colid, transactionid, paiddate: pay.paiddate, remarks: pay.remarks, transactionremarks: pay.remarks, collectedby: actor.email, collectedbyname: actor.name, totalpaid: list.reduce((t, x) => t + paise(x.paidamount), 0) / 100, ...Object.fromEntries([...DETAILS, 'major', 'minor', 'student', 'regno', 'email', 'phone', 'address'].map(k => [k, f[k]])), items: list, ...data }], { session });
    return { transactionid, receiptno: r.receiptno || '', amount: r.totalpaid }; };
  const credit = await make(parts.credit, creditId, { paymode: MODE, paydetails: 'Adjusted from the credit ledger' }); let money = null;
  if (cheque && parts.money.length) await Cheque.create(parts.money.map(r => ({ ...r, colid, source: 'Counter fee with credit', ...(pay.accounts ? { accounts: true } : {}), transactionid: txid, originaldate: pay.paiddate, ...(pay.bankname ? { bankname: pay.bankname } : {}), ...(pay.chequedate ? { chequedate: pay.chequedate } : {}), referenceNumber: pay.reference || pay.paydetails, chequenumber: pay.chequenumber, paydetails: pay.paydetails, remarks: pay.remarks, status: 'Pending', chequeamount: r.paidamount, collectedby: actor.email, collectedbyname: actor.name })), { session, ordered: true });
  else money = await make(parts.money, txid, { paymode: pay.paymode, referenceNumber: pay.reference || pay.paydetails, chequenumber: pay.chequenumber, paydetails: pay.paydetails });
  return { changed, credit, money, cheque: cheque ? parts.money.length : 0, creditused: got / 100, short: (creditP - got) / 100 };
}
// The balance is saved with updateOne, so exam roll payments are refreshed here.
async function afterLedger(ids) { for (const id of ids) { try { await require('./examRollPayments').ledgerChanged(await Ledger.findById(id).lean()); } catch (e) { console.error('Exam roll update after credit payment', e.message); } } }
function splitCredit(items, credit) {
  const total = items.reduce((t, i) => t + i.paise, 0), n = Number(credit), c = paise(credit);
  if (typeof credit === 'object' || !Number.isFinite(n) || n < 0 || Math.abs(n * 100 - c) > 1e-6) throw fail('Enter the credit to use, with at most 2 decimals');
  if (c > total) throw fail('The credit to use is more than the fees selected');
  return { total, creditP: c };
}
async function payFees(actor, b = {}) {
  const colid = Number(actor.colid), items = require('./counterQrPayment').cleanItems(b.items), { total, creditP } = splitCredit(items, b.credit), student = await studentOf(colid, b.studentid), paiddate = day(b.paiddate), remarks = text(b.remarks);
  if (!text(student.regno)) throw fail('This student has no registration number');
  if (remarks.length > 300) throw fail('Remarks can have at most 300 letters');
  if (!creditP) throw fail('There is no credit in this payment. Use the usual counter fee screen, or choose the credit to use.');
  const pay = total > creditP ? { ...cleanMode(b), paiddate, remarks, accounts: b.accounts === true } : { paymode: MODE, paiddate, remarks };
  if (pay.paymode === 'Cheque') { // Both are needed to find the cheque in the bank statement and to remind staff to deposit it.
    pay.bankname = text(b.bankname) || Cheque.bankOf(pay); pay.chequedate = text(b.chequedate) ? new Date(text(b.chequedate)) : Cheque.chequeDateOf(pay);
    if (!/^\d{6,10}$/.test(pay.chequenumber)) throw fail('Enter the cheque number (6 to 10 digits)'); if (!pay.bankname) throw fail('Enter the bank of the cheque'); if (!pay.chequedate || Number.isNaN(+pay.chequedate)) throw fail('Choose the cheque date');
  }
  const txid = `CFC-${colid}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, out = await tx(session => settle(session, { colid, student, items, creditP, pay, actor, txid }));
  await afterLedger(out.changed); return { ...out, ...(out.cheque ? { transactionid: txid } : {}) };
}

/* ---------- provisional admission fee ---------- */
// Adds a successful provisional fee payment once. Never throws, so the payment itself is never disturbed.
async function fromProvisional(p, gateway) {
  try {
    if (p.status !== 'SUCCESS' || !(Number(p.paidamount || p.amount) > 0)) return null;
    const colid = Number(p.colid), sourceref = `provisional:${gateway}:${p.refno}`; if (await Credit.exists({ sourceref })) return null;
    const Application = require('../Models/admissionapplicationdynamic'), a = /^[a-f\d]{24}$/i.test(text(p.applicationid)) ? await Application.findOne({ _id: p.applicationid, colid }).lean() : null;
    let held = '';
    // An ICICI message can arrive unsigned, so ICICI itself is asked. Until it confirms, the credit cannot be used.
    if (gateway === 'icici' && !p.confirmed) { try { const said = await require('./counterQrPayment').confirmed({ colid, amount: p.amount }, { gateway: 'icici', configid: p.gatewayconfigid, merchanttxnno: p.merchantTxnNo, ref: p.refno }); if (!said || paise(said.amount) !== paise(p.paidamount || p.amount)) held = 'ICICI has not confirmed this payment yet'; } catch { held = 'ICICI could not confirm this payment'; } }
    const email = text(a?.email || p.email).toLowerCase(), leadid = a?.crmleadid ? String(a.crmleadid) : await leadOf(colid, { email, phone: a?.phone || p.phone });
    return (await Credit.create({ creditno: newNo(), colid, applicationid: a ? String(a._id) : text(p.applicationid), applicationno: text(a?.applicationnumber || p.regno), leadid, student: text(a?.name || p.student), email, phone: text(a?.phone || p.phone), academicyear: text(a?.academicyear), admissionyear: text(a?.academicyear), program: text(a?.programapplied || p.program), programcode: text(a?.programcode || p.programcode),
      feegroup: 'Admission', feecategory: text(a?.category) || 'Provisional fee', feeitem: text(p.feeitem) || 'Provisional Admission Fee', amount: Number(p.paidamount || p.amount), balance: Number(p.paidamount || p.amount), status: held ? 'On hold' : 'Available', holdreason: held,
      datepaid: new Date(indiaDay(p.paiddate || new Date())), paymode: 'Online', reference: text(p.txnid) || p.refno, paydetails: `${{ icici: 'ICICI', cashfree: 'Cashfree' }[gateway] || 'Easebuzz'} online payment`, source: 'Provisional fee', sourceref, collectedbyname: 'Online payment', history: [{ action: 'Added', by: 'Provisional fee payment', at: new Date() }] })).toObject();
  } catch (e) { if (e.code !== 11000) console.error('Credit ledger, provisional fee', p?.refno, e.message); return null; }
}
// A provisional fee recorded or requested by staff on a lead.
async function fromLeadPayment(p) {
  try {
    if (p.status !== 'Paid' || p.items?.length || !/provisional/i.test(p.purpose || '') || !(p.amount > 0)) return null;
    return (await Credit.create({ creditno: newNo(), colid: p.colid, leadid: String(p.leadid), applicationid: p.applicationid ? String(p.applicationid) : '', student: p.lead, email: text(p.leademail).toLowerCase(), phone: text(p.leadphone), academicyear: p.academicyear, admissionyear: p.academicyear, program: p.program, programcode: p.programcode, feegroup: 'Admission', feecategory: 'Provisional fee', feeitem: p.purpose, amount: p.amount, balance: p.amount,
      datepaid: new Date(indiaDay(p.paiddate || new Date())), paymode: p.mode === 'Online' ? 'Online' : p.method, reference: text(p.gatewayref || p.reference || p.receiptno), source: 'Provisional fee', sourceref: `leadpayment:${p._id}`, collectedby: p.createdby, history: [{ action: 'Added', by: 'Lead payment', at: new Date() }] })).toObject();
  } catch (e) { if (e.code !== 11000) console.error('Credit ledger, lead payment', String(p?._id), e.message); return null; }
}

/* ---------- report ---------- */
const FIELDS = { student: 'Student', regno: 'Reg no', creditno: 'Credit no', receipt: 'Receipt no', reference: 'Reference no', chequenumber: 'Cheque no', phone: 'Phone', email: 'Email', applicationno: 'Application no', academicyear: 'Academic year', regulation: 'Regulation', program: 'Program', programcode: 'Program code', semester: 'Semester', section: 'Section', feegroup: 'Fee group', feecategory: 'Fee category', feeitem: 'Fee item', paymode: 'Payment mode', source: 'Added by', collectedbyname: 'Collected by', remarks: 'Remarks' };
const STATUSES = ['All', 'Usable', 'Available', 'Partly used', 'Utilized', 'On hold', 'Cancelled'], ROWS = 2000;
const paths = f => (f === 'receipt' ? ['receiptno', 'transactionid'] : [f]);
const rx = (v, whole) => { const s = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); return new RegExp(whole ? `^\\s*${s}\\s*$` : s, 'i'); };
function match(colid, b = {}) {
  if (['search', 'from', 'to'].some(k => typeof (b[k] ?? '') !== 'string')) throw fail('The search is not valid');
  const list = b.filters ?? [], and = [], num = (v, l) => { if (v === '' || v === undefined || v === null) return null; const n = Number(v); if (typeof v === 'object' || !Number.isFinite(n) || n < 0) throw fail(`${l} must be 0 or more`); return n; };
  if (!Array.isArray(list) || list.length > 15) throw fail('Use at most 15 filters');
  for (const word of text(b.search).slice(0, 100).split(/\s+/).filter(Boolean).slice(0, 8)) and.push({ $or: ['student', 'regno', 'creditno', 'receiptno', 'transactionid', 'reference', 'chequenumber', 'phone', 'email', 'applicationno'].map(f => ({ [f]: rx(word) })) });
  for (const f of list) {
    if (!f || !Object.hasOwn(FIELDS, f.field)) throw fail('Choose a valid search field');
    if (typeof f.value !== 'string' || !f.value.trim()) throw fail(`${FIELDS[f.field]}: enter a value`);
    if (!['contains', 'is'].includes(f.match ?? 'contains')) throw fail('Choose contains or is exactly');
    and.push({ $or: paths(f.field).map(p => ({ [p]: rx(f.value.trim().slice(0, 200), f.match === 'is') })) });
  }
  const min = num(b.min, 'Amount from'), max = num(b.max, 'Amount to'); if (min !== null && max !== null && min > max) throw fail('Amount from is more than amount to');
  if (min !== null || max !== null) and.push({ amount: { ...(min !== null ? { $gte: min } : {}), ...(max !== null ? { $lte: max } : {}) } });
  const status = b.status || 'All'; if (!STATUSES.includes(status)) throw fail('Choose a valid status');
  if (status !== 'All') and.push({ status: status === 'Usable' ? { $in: LIVE } : status });
  const dates = range({ from: b.from, to: b.to }); if (dates && Object.keys(dates).length) and.push({ datepaid: dates });
  return { colid, ...(and.length ? { $and: and } : {}) };
}
const sumIf = (cond, field) => ({ $sum: { $cond: [cond, field, 0] } }), is = s => ({ $eq: ['$status', s] }), usable = { $in: ['$status', LIVE] };
const TOTALS = { _id: null, count: { $sum: 1 }, amount: sumIf({ $ne: ['$status', 'Cancelled'] }, '$amount'), used: { $sum: '$used' }, available: sumIf(usable, '$balance'), availablecount: sumIf(usable, 1), partly: sumIf(is('Partly used'), 1), utilized: sumIf(is('Utilized'), 1), onhold: sumIf(is('On hold'), '$balance'), onholdcount: sumIf(is('On hold'), 1), cancelled: sumIf(is('Cancelled'), 1) };
const r2 = v => Math.round((v || 0) * 100) / 100;
const tidy = t => ({ count: 0, partly: 0, utilized: 0, onholdcount: 0, availablecount: 0, cancelled: 0, ...(t || {}), ...Object.fromEntries(['amount', 'used', 'available', 'onhold'].map(k => [k, r2(t?.[k])])) });
const view = ({ holds = [], rev, sourceref, __v, ...r }) => { const held = holds.filter(h => new Date(h.until) > new Date()).reduce((t, h) => t + paise(h.amount), 0) / 100; return { ...r, _id: String(r._id), number: r.receiptno || r.transactionid || '', held, free: r2(r.balance - held) }; };
async function report(colid, body) {
  const m = match(colid, body), group = f => Credit.aggregate([{ $match: { ...m, status: m.status || { $ne: 'Cancelled' } } }, { $group: { _id: `$${f}`, count: { $sum: 1 }, amount: { $sum: '$amount' }, balance: { $sum: '$balance' } } }, { $sort: { amount: -1 } }, { $limit: 12 }]);
  const [rows, [t], people, items, sources] = await Promise.all([Credit.find(m).sort({ datepaid: -1, createdAt: -1 }).limit(ROWS).lean(), Credit.aggregate([{ $match: m }, { $group: TOTALS }]), Credit.aggregate([{ $match: m }, { $group: { _id: { $ifNull: ['$studentid', '$email'] } } }, { $count: 'n' }]), group('feeitem'), group('source')]);
  const bars = l => l.map(x => ({ key: x._id || 'Not specified', label: x._id || 'Not specified', count: x.count, amount: r2(x.amount), balance: r2(x.balance) }));
  return { limit: ROWS, truncated: (t?.count || 0) > ROWS, totals: { ...tidy(t), students: people[0]?.n || 0 }, items: bars(items), sources: bars(sources), rows: rows.map(view) };
}
async function values(colid, field, term) {
  if (!Object.hasOwn(FIELDS, field)) throw fail('Choose a valid search field');
  const t = text(term).slice(0, 80), p = field === 'receipt' ? { $ifNull: ['$receiptno', '$transactionid'] } : `$${field}`;
  return (await Credit.aggregate([{ $match: { colid } }, { $group: { _id: p } }, ...(t ? [{ $match: { _id: rx(t) } }] : []), { $sort: { _id: 1 } }, { $limit: 60 }])).map(r => text(r._id)).filter(Boolean);
}
async function summary(colid) {
  const start = new Date(indiaDay(new Date())), [[t], [today]] = await Promise.all([Credit.aggregate([{ $match: { colid } }, { $group: TOTALS }]), Credit.aggregate([{ $match: { colid, datepaid: { $gte: start }, status: { $ne: 'Cancelled' } } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }])]);
  return { ...tidy(t), today: { count: today?.count || 0, amount: r2(today?.amount) } };
}
async function forStudent(colid, id) {
  const student = await studentOf(colid, id), rows = await Credit.find({ colid, ...whoseQuery(ofStudent(student)) }).sort({ datepaid: -1, createdAt: -1 }).limit(200).lean();
  return { available: rows.reduce((t, r) => t + freeOf(r), 0) / 100, rows: rows.map(view), student };
}

/* ---------- Excel upload: money that was already received ---------- */
async function checkUpload(colid, list) {
  if (!Array.isArray(list) || !list.length || list.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload');
  if (list.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const regnos = [...new Set(list.map(r => text(r.regno)).filter(Boolean))], students = new Map(), twice = new Set();
  if (regnos.length) for (const s of await User.find({ colid, role: /^student$/i, regno: { $in: regnos.map(exact) } }).select(`name regno email phone admissionapplicationid ${DETAILS.join(' ')}`).lean()) { const k = text(s.regno).toLowerCase(); if (students.has(k)) twice.add(k); students.set(k, s); }
  const keyOf = r => [r.regno, r.feeitem, paise(r.amount), r.datepaid, r.reference || r.chequenumber].map(v => text(v).toLowerCase()).join('|'), seen = new Set();
  const old = new Set((await Credit.find({ colid, status: { $ne: 'Cancelled' }, studentid: { $in: [...students.values()].map(s => String(s._id)) } }).select('regno feeitem amount datepaid reference chequenumber').lean()).map(r => keyOf({ ...r, datepaid: indiaDay(new Date(+r.datepaid - 330 * 60000)) })));
  return list.map((r, i) => {
    const row = { rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(['regno', 'student', 'academicyear', 'programcode', 'semester', 'feecategory', 'feeitem', 'feegroup', 'amount', 'datepaid', 'paymode', 'reference', 'remarks'].map(f => [f, text(r[f])])) };
    try {
      const k = row.regno.toLowerCase(), s = students.get(k);
      if (!row.regno) throw fail('Reg no is missing');
      if (!s) throw fail('No student has this reg no');
      if (twice.has(k)) throw fail('Two students have this reg no');
      if (row.student && row.student.toLowerCase().replace(/\s+/g, ' ') !== text(s.name).toLowerCase().replace(/\s+/g, ' ')) throw fail(`This reg no belongs to ${s.name}`);
      if (!row.datepaid) throw fail('Date paid is missing');
      const fee = cleanFee(row, s), datepaid = day(row.datepaid), m = MODES.find(x => x.toLowerCase() === row.paymode.toLowerCase()); if (!m) throw fail(`Payment mode must be ${MODES.join(', ')}`);
      const mode = cleanMode({ paymode: m, ...(m === 'Cheque' ? { chequenumber: row.reference } : { reference: row.reference }) }), id = keyOf({ ...fee, regno: s.regno, datepaid: row.datepaid, ...mode });
      if (seen.has(id)) throw fail('This payment is repeated in the file'); seen.add(id);
      if (old.has(id)) throw fail('This payment is already in the credit ledger');
      return { ...row, student: s.name, academicyear: fee.academicyear, programcode: fee.programcode, amount: fee.amount, paymode: m, data: { student: s, fee, mode, datepaid } };
    } catch (e) { if (!e.status) throw e; return { ...row, error: e.message }; }
  });
}
async function upload(actor, list) {
  const colid = Number(actor.colid), out = [];
  for (const { data, ...r } of await checkUpload(colid, list)) {
    if (r.error) { out.push({ ...r, status: 'Not saved' }); continue; }
    try {
      const leadid = await leadOf(colid, { applicationid: data.student.admissionapplicationid, email: data.student.email, phone: data.student.phone });
      await Credit.create({ creditno: newNo(), colid, ...identity(data.student, leadid), ...data.fee, ...data.mode, balance: data.fee.amount, datepaid: data.datepaid, source: 'Upload', collectedby: actor.email, collectedbyname: actor.name, history: [{ action: 'Uploaded from Excel', by: actor.email, at: new Date() }] });
      out.push({ ...r, status: 'Saved' });
    } catch (e) { console.error('Credit upload', e.message); out.push({ ...r, status: 'Not saved', error: 'This row could not be saved' }); }
  }
  return out;
}
module.exports = { add, identity, leadOf, MODE, MODES, FIELDS, STATUSES, fail, paise, whoseQuery, ofStudent, freeOf, available, hold, release, use, giveBack, collect, confirm, cancel, createQr, fromQr, settle, afterLedger, splitCredit, payFees, fromProvisional, fromLeadPayment, match, report, values, summary, forStudent, checkUpload, upload, view, studentOf, cleanFee, cleanMode, day, tx };
