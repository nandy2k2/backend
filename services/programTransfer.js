// Program transfer: closes the old fees (balance 0), puts the carried amount in the credit ledger, keeps the rest as
// administrative fees, moves the student to the new program and, if asked, adds the new fees to the ledger. All or nothing.
const crypto = require('crypto'), mongoose = require('mongoose'), Ledger = require('../Models/ledgerstud'), User = require('../Models/user'), Fees = require('../Models/fees'), Program = require('../Models/mprograms'), Qr = require('../Models/counterqrpaymentds'), Cheque = require('../Models/chequefeespaymentds'), Log = require('../Models/programtransferlogds');
const { ProgramTransfer: Transfer, Refund, Pdc } = require('../Models/feesdeskds'), { Lock, Request } = require('../Models/standaloneFeeRefundds'), { capacity } = require('./feeRefund'), { studentOf, GONE } = require('./admissionDesk');
const C = require('./creditLedger'), F = require('./feesCollection'), { text, fail, r2 } = require('./feesDeskReport'), { today, requestId, exact } = require('./miscFees'), paise = C.paise;
const COPY = ['academicyear', 'semester', 'programcode', 'feegroup', 'feecategory', 'feeitem'], low = v => text(v).toLowerCase(), isMisc = l => /^miscellaneous$/i.test(text(l.type));
// Miscellaneous fees (ID card, certificate) do not belong to a program, so they stay as they are.
const oldFees = async (colid, regno, session) => (await Ledger.find({ colid, regno, feetransferretired: { $ne: true } }).sort({ academicyear: 1, semester: 1, feeitem: 1 }).session(session || null).lean()).filter(l => !isMisc(l));
async function openWork(colid, s, ids, session) {
  const at = session || null, out = [], [a, b, c, d, e] = [await Refund.countDocuments({ colid, regno: s.regno, state: { $in: ['Submitted', 'In Review', 'Approved'] } }).session(at), await Request.countDocuments({ colid, ledgerid: { $in: ids }, state: { $in: ['Submitted', 'In Review', 'Approved', 'Partially Paid'] } }).session(at), await Pdc.countDocuments({ colid, studentid: String(s._id), status: 'Pending' }).session(at), await Qr.countDocuments({ colid, regno: s.regno, kind: { $ne: 'Credit' }, $or: [{ status: 'Waiting', expiresAt: { $gt: new Date() } }, { status: { $in: ['Paid', 'Review'] } }] }).session(at), await Cheque.countDocuments({ colid, regno: s.regno, status: /^pending$/i }).session(at)];
  if (a + b) out.push('A fee refund is in progress. Pay, reject or withdraw it first.'); if (c) out.push('A post-dated cheque is pending. Mark it as realised or return it first.');
  if (d) out.push('A QR payment is open. Finish or cancel it first.'); if (e) out.push('A cheque is waiting to clear. Clear or return it first.');
  if (GONE.test(text(s.status1))) out.push('The admission of this student is cancelled.'); return out;
}
async function rowsOf(list, session) { const out = []; for (const l of list) out.push({ _id: String(l._id), ...Object.fromEntries(COPY.map(k => [k, text(l[k])])), amount: Number(l.amount) || 0, paid: Number(l.paid) || 0, balance: Number(l.balance) || 0, available: await capacity(l, session || null) / 100 }); return out; }
const totals = rows => Object.fromEntries(['amount', 'paid', 'balance', 'available'].map(k => [k, r2(rows.reduce((t, r) => t + r[k], 0))]));
async function load(colid, id) {
  const s = await studentOf(colid, id), list = await oldFees(colid, s.regno), rows = await rowsOf(list);
  return { student: { _id: String(s._id), ...Object.fromEntries(['name', 'regno', 'email', 'phone', 'photo', 'academicyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, s[k] || ''])) }, rows, totals: totals(rows), blocked: await openWork(colid, s, list.map(l => l._id)), credit: await C.available(colid, C.ofStudent(s)) };
}
async function cleanTo(colid, s, b = {}) {
  const to = Object.fromEntries(['academicyear', 'programcode', 'regulation', 'semester', 'section'].map(k => [k, text(b[k])]));
  if (!to.academicyear) throw fail('Choose the new academic year'); if (!to.programcode) throw fail('Choose the new program'); if (!to.semester) throw fail('Choose the new semester'); if (Object.values(to).some(v => v.length > 200)) throw fail('One of the details is too long');
  if (low(to.programcode) === low(s.programcode)) throw fail('The student is already in this program. Choose another program.');
  const p = await Program.findOne({ colid, year: to.academicyear, programcode: exact(to.programcode) }).select('program programcode').lean(); if (!p) throw fail('This program is not in Program master for the chosen academic year');
  return { ...to, program: text(p.program), programcode: text(p.programcode) };
}
async function feesFor(colid, s, to, session) {
  const all = await Fees.find({ colid, academicyear: to.academicyear, programcode: exact(to.programcode), semester: to.semester }).session(session || null).lean(), fits = all.filter(f => F.feeFits(f, { ...s, regulation: to.regulation }));
  return { fits, regulations: [...new Set(all.map(f => text(f.regulation)).filter(Boolean))].sort(), other: all.length - fits.length };
}
const inLedger = (colid, s, to, session) => Ledger.countDocuments({ colid, regno: s.regno, academicyear: to.academicyear, programcode: exact(to.programcode), semester: to.semester, feetransferretired: { $ne: true }, feeid: { $not: /^fine:/ } }).session(session || null);
async function target(colid, b = {}) {
  const s = await studentOf(colid, b.studentid), to = await cleanTo(colid, s, b.to), f = await feesFor(colid, s, to);
  return { to, rows: f.fits.map(x => ({ _id: String(x._id), feegroup: text(x.feegroup), feecategory: text(x.feecategory), feeitem: text(x.feeeitem), amount: x.amount })), total: r2(f.fits.reduce((t, x) => t + Number(x.amount), 0)), regulations: f.regulations, other: f.other, existing: await inLedger(colid, s, to) };
}
function carryOf(v, available) { const n = Number(v); if (v === '' || v === null || v === undefined || typeof v === 'object' || !Number.isFinite(n) || n < 0 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw fail('Enter how much to carry forward (0 or more, at most 2 decimals)'); if (Math.round(n * 100) > available) throw fail(`At most ₹${available / 100} can be carried forward`); return Math.round(n * 100); }
async function save(actor, b = {}) {
  const colid = Number(actor.colid), requestref = `${colid}:${requestId(b)}`, reason = text(b.reason); if (reason.length < 5 || reason.length > 500) throw fail('Write the reason for the transfer (5 to 500 letters)');
  const old = await Transfer.findOne({ requestref }).lean(); if (old) return old;
  try {
    return await C.tx(async session => {
      const saved = await Transfer.findOne({ requestref }).session(session).lean(); if (saved) return saved;
      const s = await studentOf(colid, b.studentid, session), to = await cleanTo(colid, s, b.to), list = await oldFees(colid, s.regno, session), stop = await openWork(colid, s, list.map(l => l._id), session); if (stop.length) throw fail(stop[0], 409);
      for (const id of list.map(l => String(l._id)).sort()) await Lock.findOneAndUpdate({ colid, ledgerid: id }, { $inc: { revision: 1 } }, { upsert: true, new: true, session });
      const rows = await rowsOf(list, session), t = totals(rows); if (['paid', 'balance'].some(k => paise(b.seen?.[k]) !== paise(t[k]))) throw fail('The student ledger changed. Load the student again.', 409);
      const carry = carryOf(b.carry, paise(t.available)), at = new Date(), _id = new mongoose.Types.ObjectId(), transferno = `PT-${today().replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, items = []; let left = carry;
      for (const [n, r] of rows.entries()) {
        const l = list[n], free = paise(r.available), take = Math.min(free, left); left -= take; const { _id: ledgerid, ...rest } = r; items.push({ ledgerid, ...rest, carried: take / 100, administrative: (free - take) / 100 });
        const done = await Ledger.updateOne({ _id: l._id, colid, paid: l.paid ?? null, balance: l.balance ?? null }, { $set: { balance: 0, feetransferretired: true, programtransferid: String(_id), programtransfercarried: take / 100 }, $push: { approvalhistory: { action: 'Closed by program transfer', transactionid: transferno, user: actor.email, date: at, oldbalance: r.balance, newbalance: 0, carriedforward: take / 100, administrativefees: (free - take) / 100, remarks: reason } } }, { session }); if (done.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
      }
      const moved = await User.updateOne({ _id: s._id, colid, programcode: s.programcode ?? null, semester: s.semester ?? null }, { $set: { program: to.program, programcode: to.programcode, semester: to.semester, academicyear: to.academicyear, ...(to.regulation ? { regulation: to.regulation } : {}), ...(to.section ? { section: to.section } : {}) } }, { session }); if (moved.matchedCount !== 1) throw fail('The student changed while saving. Try again.', 409);
      const now = { ...s, ...Object.fromEntries(Object.entries(to).filter(x => x[1])) }, f = await feesFor(colid, s, { ...to, regulation: to.regulation || text(s.regulation) }, session), add = b.addfees !== false && f.fits.length > 0 && !await inLedger(colid, s, to, session);
      const fresh = add ? await Ledger.insertMany(f.fits.map(x => ({ ...F.ledgerRow(now, x, to, x.classdate || at, actor), program: to.program, comments: `Program transfer ${transferno}` })), { session }) : [];
      let credit = null; if (carry) credit = await C.add({ colid, ...C.identity(now, await C.leadOf(colid, { applicationid: s.admissionapplicationid, email: s.email, phone: s.phone })), ...Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, text(now[k])])), feegroup: 'Program transfer', feecategory: 'Program transfer', feeitem: 'Fees carried forward', amount: carry / 100, datepaid: new Date(today()), paymode: 'Program transfer', reference: transferno, paydetails: `From ${text(s.program) || text(s.programcode)}`, remarks: reason.slice(0, 300), source: 'Program transfer', sourceref: `transfer:${_id}`, collectedby: actor.email, collectedbyname: actor.name }, now, session, false);
      const [doc] = await Transfer.create([{ _id, colid, transferno, requestref, student: s.name, studentid: String(s._id), ...Object.fromEntries(['regno', 'email', 'phone', 'address', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, text(s[k])])), ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [`to${k}`, text(now[k])])),
        items, newfees: f.fits.map((x, n) => ({ feeid: String(x._id), ledgerid: fresh[n] ? String(fresh[n]._id) : '', feegroup: text(x.feegroup), feecategory: text(x.feecategory), feeitem: text(x.feeeitem), amount: x.amount })), totalpaid: t.paid, available: t.available, carried: carry / 100, administrative: r2(t.available - carry / 100), waived: t.balance, newtotal: r2(f.fits.reduce((n, x) => n + Number(x.amount), 0)), addedtoledger: add, creditid: credit ? String(credit._id) : '', creditno: credit?.creditno || '', reason, transferdate: at, createdby: actor.email, createdbyname: actor.name }], { session });
      // The older Program transfer log page lists this transfer too.
      const place = u => Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'Major', 'Minor', 'IDC', 'SEC', 'VAC', 'semester', 'section'].map(k => [k, u[k] || '']));
      await Log.create([{ colid, studentid: String(s._id), student: s.name, regno: s.regno, email: s.email, olddetails: place(s), newdetails: place(now), transferredby: actor.email, transferdate: at, remarks: `${transferno}: ${reason}` }], { session });
      return doc.toObject();
    });
  } catch (e) { if (e.code === 11000) { const r = await Transfer.findOne({ requestref }).lean(); if (r) return r; } throw e; }
}
async function summary(colid) { const [x] = await Transfer.aggregate([{ $match: { colid } }, { $group: { _id: null, count: { $sum: 1 }, carried: { $sum: '$carried' }, administrative: { $sum: '$administrative' } } }]); return { count: x?.count || 0, carried: r2(x?.carried), administrative: r2(x?.administrative) }; }

/* ---------- Excel: one row for each student ---------- */
async function checkUpload(colid, input) {
  if (!Array.isArray(input) || !input.length || input.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload'); if (input.length > 500) throw fail('Upload at most 500 rows at a time'); const seen = new Set(), out = [];
  for (const [i, r] of input.entries()) {
    const row = { rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(['regno', 'academicyear', 'programcode', 'regulation', 'semester', 'section', 'carry', 'reason'].map(k => [k, text(r[k])])) };
    try {
      if (!row.regno) throw fail('Reg no is missing'); if (seen.has(low(row.regno))) throw fail('This student is repeated in the file'); seen.add(low(row.regno));
      const found = await User.find({ colid, role: /^student$/i, regno: exact(row.regno) }).select('_id').limit(2).lean(); if (found.length !== 1) throw fail(found.length ? 'Two students have this reg no' : 'No student has this reg no');
      const d = await load(colid, String(found[0]._id)); row.student = d.student.name; row.from = d.student.programcode; if (d.blocked.length) throw fail(d.blocked[0]); if (row.reason.length < 5) throw fail('Write the reason (at least 5 letters)');
      const to = await cleanTo(colid, d.student, { ...row, academicyear: row.academicyear || d.student.academicyear }); carryOf(row.carry, paise(d.totals.available)); row.data = { studentid: d.student._id, to, carry: row.carry, reason: row.reason, seen: d.totals };
    } catch (e) { if (!e.status) throw e; row.error = e.message; } out.push(row);
  }
  return out;
}
async function upload(actor, input) {
  const out = []; for (const { data, ...r } of await checkUpload(Number(actor.colid), input)) { if (r.error) { out.push({ ...r, status: 'Not saved' }); continue; } try { await save(actor, { ...data, requestid: crypto.randomBytes(16).toString('hex') }); out.push({ ...r, status: 'Saved' }); } catch (e) { if (!e.status) console.error('Program transfer upload', e.message); out.push({ ...r, status: 'Not saved', error: e.status ? e.message : 'This student could not be moved' }); } }
  return out;
}
module.exports = { load, target, save, summary, checkUpload, upload, carryOf };
