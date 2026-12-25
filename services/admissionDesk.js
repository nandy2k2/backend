// Admission cancellation inside Fees dashboard admin. Same records as the original page (Admissionrefundds rows, student
// status 0 / "Admission Cancelled"); the student ledger is not changed. No money is sent from here.
const crypto = require('crypto'), Refunded = require('../Models/admissionrefundds'), Ledger = require('../Models/ledgerstud'), User = require('../Models/user');
const { Refund, Pdc } = require('../Models/feesdeskds'), { Lock } = require('../Models/standaloneFeeRefundds'), { capacity } = require('./feeRefund'), { cancelledStudentsReport } = require('../utils/cancelledStudentsReport');
const C = require('./creditLedger'), { text, fail, r2 } = require('./feesDeskReport'), { today, requestId, exact } = require('./miscFees'), { range } = require('./feesReports');
const paise = C.paise, MODES = ['Cash', 'UPI', 'NEFT', 'RTGS', 'Cheque', 'Card', 'Payment Gateway', 'Other'], NONE = 'No refund', GONE = /^\s*admission cancelled\s*$/i, STUDENT = /^student$/i;

async function studentOf(colid, id, session) {
  await C.studentOf(colid, id, session); const s = await User.findOne({ _id: text(id), colid }).session(session || null).lean();
  if (!text(s.regno) || /^n\/?a$/i.test(text(s.regno))) throw fail('This student has no registration number');
  if (await User.countDocuments({ colid, role: STUDENT, regno: s.regno }).session(session || null) !== 1) throw fail('Two students have this reg no. Correct it in user master first.');
  return s;
}
const paidRows = (colid, regno, session) => Ledger.find({ colid, regno, paid: { $gt: 0 }, programtransferid: { $in: [null, ''] } }).sort({ academicyear: -1, semester: 1, feeitem: 1 }).session(session || null).lean();
const COPY = ['academicyear', 'semester', 'programcode', 'feegroup', 'feecategory', 'feeitem'];
async function load(colid, id) {
  const s = await studentOf(colid, id), rows = [];
  for (const l of await paidRows(colid, s.regno)) rows.push({ _id: String(l._id), ...Object.fromEntries(COPY.map(k => [k, text(l[k])])), amount: Number(l.amount) || 0, paid: l.paid, balance: Number(l.balance) || 0, paiddate: l.paiddate || null, available: await capacity(l, null) / 100 });
  const [unpaid, waiting, cheques, credit] = await Promise.all([Ledger.find({ colid, regno: s.regno, balance: { $gt: 0 }, feetransferretired: { $ne: true } }).select('balance').lean(), Refund.countDocuments({ colid, regno: s.regno, state: { $in: ['Submitted', 'In Review', 'Approved'] } }), Pdc.countDocuments({ colid, studentid: String(s._id), status: 'Pending' }), C.available(colid, C.ofStudent(s))]);
  return { student: { _id: String(s._id), ...Object.fromEntries(['name', 'regno', 'email', 'phone', 'photo', 'academicyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, s[k] || ''])) }, rows, cancelled: GONE.test(text(s.status1)), unpaid: r2(unpaid.reduce((t, l) => t + l.balance, 0)), refundswaiting: waiting, cheques, credit };
}
function cleanPay(b, total) {
  const reason = text(b.reason), remarks = text(b.remarks), bankname = text(b.bankname), refundrefno = text(b.reference);
  if (reason.length < 5 || reason.length > 500) throw fail('Write why the admission is cancelled (5 to 500 letters)');
  if ([remarks, bankname, refundrefno].some(v => v.length > 300)) throw fail('One of the details is too long');
  const refunddate = C.day(b.refunddate); if (!total) return { refunddate, refundmode: NONE, refundrefno: '', bankname: '', reason, remarks };
  const refundmode = MODES.find(m => m.toLowerCase() === text(b.paymode).toLowerCase()); if (!refundmode) throw fail('Choose how the refund is paid');
  if (refundmode === 'Cheque' && !/^\d{6,10}$/.test(refundrefno)) throw fail('Enter the cheque number (6 to 10 digits)');
  if (!['Cash', 'Other'].includes(refundmode) && !refundrefno) throw fail('Enter the payment reference');
  return { refunddate, refundmode, refundrefno, bankname, reason, remarks };
}
// Money for one fee: '' or 0 means no refund.
function part(v, label) { if (v === '' || v === null || v === undefined) return 0; const n = Number(v); if (typeof v === 'object' || !Number.isFinite(n) || n < 0 || n > 1e7 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw fail(`${label}: enter 0 or more, with at most 2 decimals`); return Math.round(n * 100); }
async function rowOf(colid, regno) { return (await read(colid, regno))[0] || null; }
async function save(actor, b = {}) {
  const colid = Number(actor.colid), requestref = `${colid}:${requestId(b)}`, want = new Map();
  if (!Array.isArray(b.items) || b.items.length > 1000) throw fail('The fees are not valid. Load the student again.');
  for (const i of b.items) { const k = text(i?.ledgerid); if (!/^[a-f\d]{24}$/i.test(k)) throw fail('Select a valid fee'); if (want.has(k)) throw fail('A fee is selected twice'); want.set(k, part(i.amount, 'Refund')); }
  const total = [...want.values()].reduce((t, p) => t + p, 0), pay = cleanPay(b, total);
  const regno = await C.tx(async session => {
    const done = await Refunded.findOne({ colid, requestref }).session(session).lean(); if (done) return done.regno;
    const s = await studentOf(colid, b.studentid, session); if (GONE.test(text(s.status1))) throw fail('This admission is already cancelled', 409);
    const rows = await paidRows(colid, s.regno, session); if (rows.length !== want.size || rows.some(l => !want.has(String(l._id)))) throw fail('The student ledger changed. Load the student again.', 409);
    for (const l of rows.map(x => String(x._id)).sort()) await Lock.findOneAndUpdate({ colid, ledgerid: l }, { $inc: { revision: 1 } }, { upsert: true, new: true, session });
    const same = { colid, requestref, cancellationno: `AC-${today().replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester', 'section', 'email', 'phone', 'regno'].map(k => [k, text(s[k])])), major: text(s.Major), minor: text(s.Minor), student: s.name, ...pay, createdby: actor.email, createdname: actor.name }, docs = [];
    for (const l of rows) {
      const p = want.get(String(l._id)), free = await capacity(l, session); if (p > free) throw fail(`${l.feeitem}: only ₹${free / 100} can be refunded`, 409);
      // As in the original page: net refund = gross refund - administrative charges; a fee that is not refunded is kept in full as charges.
      const gross = p ? free : 0;
      docs.push({ ...same, feegroup: text(l.feegroup), feeitem: text(l.feeitem), feeyear: text(l.academicyear), feesemester: text(l.semester), amount: Number(l.amount) || 0, paid: l.paid, refunded: gross / 100, grossrefund: gross / 100, administrativecharges: (free - p) / 100, netrefund: p / 100, ledgerid: String(l._id) });
    }
    if (!docs.length) docs.push({ ...same, feeitem: 'No fee paid' });
    const set = await User.updateOne({ _id: s._id, colid, status1: s.status1 ?? null }, { $set: { status: 0, status1: 'Admission Cancelled' } }, { session }); if (set.matchedCount !== 1) throw fail('The student changed while saving. Try again.', 409);
    await Refunded.insertMany(docs, { session }); return s.regno;
  });
  return rowOf(colid, regno);
}

/* ---------- report: the same figures as Cancelled students report, one row for each student ---------- */
async function read(colid, regno) {
  const refunds = await Refunded.find({ colid, regno: regno || { $nin: ['', null] } }).sort({ createdAt: -1, _id: -1 }).lean();
  const users = await User.find({ colid, role: STUDENT, ...(regno ? { regno } : { $or: [{ status1: /^Admission Cancelled$/i }, { regno: { $in: [...new Set(refunds.map(r => r.regno))] } }] }) }).select('colid regno name email phone institution academicyear program programcode regulation semester section status1').sort({ updatedAt: -1, _id: -1 }).lean();
  return cancelledStudentsReport(refunds, users, colid).map(({ id, ...r }) => {
    const last = r.items[0] || {}, status = !r.items.length ? 'No record' : r.netrefund > 0 ? 'Refunded' : NONE;
    return { ...r, _id: r.regno, number: last.cancellationno || '', reason: last.reason || '', remarks: last.remarks || '', bankname: last.bankname || '', status, feeitems: r.feeitem.join(', '), feegroups: r.feegroup.join(', '), refundmodes: r.refundmode.join(', '), refundrefs: r.refundrefno.join(', '), createdbyname: r.createdname.join(', ') };
  });
}
const FIELDS = ['student', 'regno', 'phone', 'email', 'academicyear', 'program', 'programcode', 'semester', 'section', 'regulation', 'institution', 'feegroup', 'feeitem', 'refundmode', 'refundrefno', 'createdname', 'number', 'reason'], STATUS = ['Refunded', NONE, 'No record'], QUICK = ['student', 'regno', 'phone', 'email', 'number', 'refundrefno'];
const list = v => (Array.isArray(v) ? v : [v]).map(text).filter(Boolean);
function filter(rows, b = {}) {
  if (['search', 'from', 'to'].some(k => typeof (b[k] ?? '') !== 'string')) throw fail('The search is not valid');
  const f = b.filters ?? [], num = (v, l) => { if (v === '' || v === undefined || v === null) return null; const n = Number(v); if (typeof v === 'object' || !Number.isFinite(n) || n < 0) throw fail(`${l} must be 0 or more`); return n; };
  if (!Array.isArray(f) || f.length > 15) throw fail('Use at most 15 filters');
  for (const x of f) { if (!x || !FIELDS.includes(x.field)) throw fail('Choose a valid search field'); if (typeof x.value !== 'string' || !x.value.trim()) throw fail('Enter a value for every filter'); if (!['contains', 'is'].includes(x.match ?? 'contains')) throw fail('Choose contains or is exactly'); }
  const min = num(b.min, 'Amount from'), max = num(b.max, 'Amount to'), status = b.status || 'All', field = b.datefield || 'cancelledat', dates = range({ from: b.from, to: b.to });
  if (min !== null && max !== null && min > max) throw fail('Amount from is more than amount to'); if (status !== 'All' && !STATUS.includes(status)) throw fail('Choose a valid status'); if (!['cancelledat', 'refunddate'].includes(field)) throw fail('Choose a valid date');
  const words = text(b.search).slice(0, 100).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8), low = v => v.toLowerCase();
  return rows.filter(r => words.every(w => QUICK.some(k => list(r[k]).some(v => low(v).includes(w)))) && f.every(x => list(r[x.field]).some(v => (x.match === 'is' ? low(v) === low(x.value.trim()) : low(v).includes(low(x.value.trim()))))) && (status === 'All' || r.status === status) && (min === null || r.netrefund >= min) && (max === null || r.netrefund <= max)
    && (!dates || (r[field] && Object.entries(dates).every(([op, d]) => ({ $gte: +new Date(r[field]) >= +d, $gt: +new Date(r[field]) > +d, $lte: +new Date(r[field]) <= +d, $lt: +new Date(r[field]) < +d })[op]))));
}
async function report(colid, b = {}) {
  const rows = filter(await read(colid), b), field = b.datefield || 'cancelledat', sum = (l, k) => r2(l.reduce((t, r) => t + (r[k] || 0), 0)), days = new Map();
  const group = (parts, key, label = key) => { const m = new Map(); for (const [r, amount, paid, kept] of parts) { const k = text(r[key]) || 'Not specified', x = m.get(k) || { key: k, label: text(r[label]) || k, count: 0, amount: 0, paid: 0, kept: 0 }; x.count++; x.amount = r2(x.amount + amount); x.paid = r2(x.paid + paid); x.kept = r2(x.kept + kept); m.set(k, x); } return [...m.values()].sort((a, c) => c.amount - a.amount || c.count - a.count).slice(0, 30); };
  const whole = rows.map(r => [r, r.netrefund, r.paid, r.administrativecharges]), items = rows.flatMap(r => r.items.map(i => [i, i.netrefund, i.paid, i.administrativecharges]));
  for (const r of rows) if (r[field]) { const d = new Date(+new Date(r[field]) + 330 * 60000).toISOString().slice(0, 10), x = days.get(d) || { day: d, count: 0, amount: 0 }; x.count++; x.amount = r2(x.amount + r.netrefund); days.set(d, x); }
  return { limit: 2000, truncated: rows.length > 2000, totals: { count: rows.length, students: rows.length, ...Object.fromEntries(['paid', 'grossrefund', 'administrativecharges', 'netrefund'].map(k => [k, sum(rows, k)])) }, states: Object.fromEntries(STATUS.map(s => { const l = rows.filter(r => r.status === s); return [s, { count: l.length, amount: sum(l, 'netrefund') }]; })),
    daily: [...days.values()].sort((a, c) => a.day.localeCompare(c.day)), groups: { programcode: group(whole, 'programcode', 'program'), feeitem: group(items, 'feeitem'), refundmode: group(items, 'refundmode'), academicyear: group(whole, 'academicyear') }, rows: rows.slice(0, 2000) };
}
async function values(colid, field, term) { if (!FIELDS.includes(field)) throw fail('Choose a valid search field'); const t = text(term).toLowerCase(); return [...new Set((await read(colid)).flatMap(r => list(r[field])))].filter(v => v.toLowerCase().includes(t)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).slice(0, 60); }
async function summary(colid) { const rows = await read(colid); return { students: rows.length, refunded: r2(rows.reduce((t, r) => t + r.netrefund, 0)), kept: r2(rows.reduce((t, r) => t + r.administrativecharges, 0)) }; }

/* ---------- Excel: one row for each fee to refund, or one row without a fee item for no refund ---------- */
const group = async (colid, id, first) => { const { rows: paidfees, ...g } = await load(colid, id); return { ...g, paidfees, want: new Map(), rows: [], first }; };
async function checkUpload(colid, input) {
  if (!Array.isArray(input) || !input.length || input.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload'); if (input.length > 500) throw fail('Upload at most 500 rows at a time');
  const rows = input.map((r, i) => ({ rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(['regno', 'academicyear', 'semester', 'feeitem', 'amount', 'refunddate', 'paymode', 'reference', 'reason'].map(k => [k, text(r[k])])) })), groups = new Map(), low = v => text(v).toLowerCase();
  for (const r of rows) {
    try {
      if (!r.regno) throw fail('Reg no is missing'); const k = low(r.regno);
      if (!groups.has(k)) { const found = await User.find({ colid, role: STUDENT, regno: exact(r.regno) }).select('name').limit(2).lean(); groups.set(k, found.length === 1 ? await group(colid, String(found[0]._id), r) : { bad: found.length ? 'Two students have this reg no' : 'No student has this reg no' }); }
      const g = groups.get(k); if (g.bad) throw fail(g.bad); r.student = g.student.name; g.rows.push(r);
      if (g.cancelled) throw fail('This admission is already cancelled'); if (['refunddate', 'paymode', 'reference', 'reason'].some(f => low(r[f]) !== low(g.first[f]))) throw fail('Write the same date, mode, reference and reason in every row of a student');
      if (!r.feeitem) { if (part(r.amount, 'Refund amount')) throw fail('Write the fee item to refund'); if (g.none || g.want.size) throw fail('A student without a refund needs only one row'); g.none = true; cleanPay(r, 0); continue; }
      if (g.none) throw fail('This student already has a row without a refund');
      const fits = g.paidfees.filter(l => low(l.feeitem) === low(r.feeitem) && (!r.academicyear || low(l.academicyear) === low(r.academicyear)) && (!r.semester || low(l.semester) === low(r.semester)));
      if (!fits.length) throw fail('This student has not paid this fee item'); if (fits.length > 1) throw fail('More than one paid fee fits. Fill the academic year and semester.');
      const p = part(r.amount, 'Refund amount'); if (!p) throw fail('Enter the refund amount'); if (p > paise(fits[0].available)) throw fail(`Only ₹${fits[0].available} can be refunded`); if (g.want.has(fits[0]._id)) throw fail('This fee is repeated in the file');
      cleanPay(r, p); g.want.set(fits[0]._id, p / 100);
    } catch (e) { if (!e.status) throw e; r.error = e.message; }
  }
  const wrong = new Set(rows.filter(r => r.error).map(r => low(r.regno))); for (const r of rows) if (!r.error && wrong.has(low(r.regno))) r.error = 'Another row of this student has an error';
  return { rows, groups };
}
async function upload(actor, input) {
  const { rows, groups } = await checkUpload(Number(actor.colid), input);
  for (const g of groups.values()) { if (g.bad || g.rows.some(r => r.error)) continue; try { await save(actor, { ...g.first, studentid: g.student._id, requestid: crypto.randomBytes(16).toString('hex'), items: g.paidfees.map(l => ({ ledgerid: l._id, amount: g.want.get(l._id) || 0 })) }); g.rows.forEach(r => { r.status = 'Saved'; }); } catch (e) { if (!e.status) console.error('Admission cancellation upload', e.message); g.rows.forEach(r => { r.error = e.status ? e.message : 'This student could not be saved'; }); } }
  return rows.map(r => ({ ...r, status: r.status || 'Not saved' }));
}
module.exports = { MODES, load, save, report, values, summary, filter, checkUpload, upload, studentOf, GONE };
