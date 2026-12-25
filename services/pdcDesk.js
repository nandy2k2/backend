// Post-dated cheques. Accepting one never changes the student ledger; marking it as realised does, and makes the fees receipt.
const crypto = require('crypto'), mongoose = require('mongoose'), { Pdc } = require('../Models/feesdeskds'), Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds'), Fees = require('../Models/fees'), User = require('../Models/user'), Program = require('../Models/mprograms');
const C = require('./creditLedger'), F = require('./feesCollection'), { text, fail } = require('./feesDeskReport'), { plainDay, today, cents, requestId, exact } = require('./miscFees'), paise = C.paise;
const oid = v => { if (typeof v !== 'string' || !/^[a-f\d]{24}$/i.test(v)) throw fail('Cheque not found', 404); return v; };
const shown = d => (d ? new Date(+new Date(d) + 330 * 60000).toISOString().slice(0, 10) : ''), plus = (day, n) => new Date(+new Date(day) + n * 86400000).toISOString().slice(0, 10);
const fullStudent = async (colid, id, session) => { await C.studentOf(colid, id, session); const q = User.findOne({ _id: id, colid }); return (session ? q.session(session) : q).lean(); };
const scopeOf = (s, b = {}) => ({ academicyear: text(b.academicyear) || text(s.academicyear), programcode: text(b.programcode) || text(s.programcode), semesters: [...new Set((Array.isArray(b.semesters) && b.semesters.length ? b.semesters : [s.semester]).map(text).filter(Boolean))].slice(0, 20) });
// Unpaid ledger fees of every semester, plus the fee structure of the chosen semesters when they have no ledger entries yet.
async function load(colid, studentid, b = {}, except = null) {
  const s = await fullStudent(colid, studentid), scope = scopeOf(s, b); if (!text(s.regno)) throw fail('This student has no registration number');
  const all = await Ledger.find({ colid, regno: s.regno }).select('academicyear programcode program regulation semester feegroup feecategory feeitem amount paid concession balance duedate feeid').sort({ academicyear: 1, semester: 1, feeitem: 1 }).lean(), rows = [];
  const base = (l, x) => ({ ...Object.fromEntries(['academicyear', 'programcode', 'program', 'regulation', 'semester', 'feegroup', 'feecategory', 'feeitem'].map(k => [k, text(l[k])])), amount: Number(l.amount) || 0, paid: Number(l.paid) || 0, balance: Number(l.balance) || 0, duedate: l.duedate || null, ...x });
  for (const l of all) if (Number(l.balance) > 0) rows.push(base(l, { key: String(l._id), ledgerid: String(l._id), feeid: '', source: 'In ledger' }));
  for (const sem of scope.semesters) {
    if (all.some(l => text(l.academicyear) === scope.academicyear && text(l.semester) === sem && exact(scope.programcode).test(text(l.programcode)) && !/^fine:/.test(l.feeid || ''))) continue;
    for (const f of (await Fees.find({ colid, academicyear: scope.academicyear, programcode: exact(scope.programcode), semester: sem }).lean()).filter(x => F.feeFits(x, s) && Number(x.amount) > 0)) rows.push(base({ ...f, feeitem: f.feeeitem, balance: f.amount, feecategory: f.feecategory, program: f.program || s.program, regulation: f.regulation || s.regulation }, { key: `fee:${f._id}`, ledgerid: '', feeid: String(f._id), source: 'Fee structure' }));
  }
  const given = new Map(), open = await Pdc.find({ colid, studentid: String(s._id), status: 'Pending', ...(except ? { _id: { $ne: except } } : {}) }).lean();
  // A fee structure item may have entered the ledger after its cheque was accepted.
  const byFee = new Map(all.filter(l => l.feeid).map(l => [String(l.feeid), String(l._id)]));
  for (const p of open) for (const i of p.items) { const k = i.ledgerid || byFee.get(i.feeid) || `fee:${i.feeid}`; given.set(k, (given.get(k) || 0) + paise(i.amount)); }
  for (const r of rows) { r.inpdc = (given.get(r.key) || 0) / 100; r.available = Math.max(0, paise(r.balance) - paise(r.inpdc)) / 100; }
  const sum = k => rows.reduce((t, r) => t + paise(r[k]), 0) / 100;
  return { student: s, scope, rows, totals: { amount: sum('amount'), paid: sum('paid'), balance: sum('balance'), inpdc: sum('inpdc'), available: sum('available') }, cheques: open.length };
}
function cleanCheque(c = {}, submitted, label) {
  const v = Object.fromEntries(['chequenumber', 'bankname', 'branch', 'accountholder', 'remarks'].map(k => [k, text(c[k])]));
  if (!/^\d{6,10}$/.test(v.chequenumber)) throw fail(`${label}: enter the cheque number (6 to 10 digits)`);
  if (v.bankname.length < 2) throw fail(`${label}: enter the bank name`); if (Object.values(v).some(x => x.length > 200)) throw fail(`${label}: the text is too long`);
  const chequedate = plainDay(c.chequedate, `cheque date for ${label.toLowerCase()}`); if (chequedate < submitted) throw fail(`${label}: the cheque date is before the submitted date`);
  if (chequedate > new Date(plus(today(), 5 * 366))) throw fail(`${label}: the cheque date is too far ahead`);
  const amount = cents(c.amount, `${label}: the cheque amount`); if (!Array.isArray(c.items) || !c.items.length) throw fail(`${label}: choose the fees this cheque pays`);
  const seen = new Set(), items = c.items.map(i => { const key = text(i?.key); if (seen.has(key)) throw fail(`${label}: a fee is chosen twice`); seen.add(key); return { key, paise: cents(i.amount, `${label}: each fee amount`) }; }), total = items.reduce((t, i) => t + i.paise, 0);
  if (total !== amount) throw fail(`${label}: the fees add up to ₹${total / 100}, but the cheque is for ₹${amount / 100}`);
  return { ...v, chequedate, amount: amount / 100, items };
}
const repeated = (colid, c, except) => Pdc.exists({ colid, chequenumber: c.chequenumber, bankname: exact(c.bankname), status: { $in: ['Pending', 'Realised'] }, ...(except ? { _id: { $ne: except } } : {}) });
const itemOf = (r, p) => ({ ...Object.fromEntries(['ledgerid', 'feeid', 'academicyear', 'semester', 'program', 'programcode', 'regulation', 'feegroup', 'feecategory', 'feeitem', 'balance'].map(k => [k, r[k]])), amount: p / 100 });
// Takes the amounts out of the loaded fees, so two cheques cannot promise more than a fee's balance.
function allocate(rows, cheque, label) { return cheque.items.map(i => { const r = rows.get(i.key); if (!r) throw fail(`${label}: a chosen fee is no longer due. Load the fees again.`, 409); if (i.paise > paise(r.available)) throw fail(`${label}: ${r.feeitem} has only ₹${r.available} left for cheques`, 409); r.available = (paise(r.available) - i.paise) / 100; return itemOf(r, i.paise); }); }
const person = s => ({ student: s.name, studentid: String(s._id), ...Object.fromEntries(['regno', 'phone', 'address', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, text(s[k])])), email: text(s.email) });
async function accept(actor, b = {}) {
  const colid = Number(actor.colid), ref = `${colid}:${requestId(b)}`, submitted = C.day(b.submitteddate);
  if (!Array.isArray(b.cheques) || !b.cheques.length || b.cheques.length > 36) throw fail('Add from 1 to 36 cheques');
  const old = await Pdc.find({ sourceref: { $in: b.cheques.map((_, i) => `${ref}:${i}`) } }).lean(); if (old.length) return old;
  const cheques = b.cheques.map((c, i) => cleanCheque(c, submitted, `Cheque ${i + 1}`)), nos = new Set();
  for (const [i, c] of cheques.entries()) { const k = `${c.chequenumber}|${c.bankname.toLowerCase()}`; if (nos.has(k)) throw fail(`Cheque ${i + 1}: this cheque number is entered twice`); nos.add(k); if (await repeated(colid, c)) throw fail(`Cheque ${i + 1}: cheque ${c.chequenumber} of ${c.bankname} is already recorded`, 409); }
  const { student, rows } = await load(colid, text(b.studentid), b.scope), map = new Map(rows.map(r => [r.key, r])), receiptno = `PDC-${today().replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const docs = cheques.map((c, i) => ({ ...c, colid, sourceref: `${ref}:${i}`, receiptno, ...person(student), items: allocate(map, c, `Cheque ${i + 1}`), submitteddate: submitted, receivedby: actor.email, receivedbyname: actor.name, history: [{ action: 'Accepted', by: actor.email, byname: actor.name, at: new Date() }] }));
  try { return await C.tx(async session => (await Pdc.create(docs, { session, ordered: true })).map(d => d.toObject())); } catch (e) { if (e.code === 11000) throw fail('These cheques were just saved. Open the PDC report.', 409); throw e; }
}
async function edit(actor, id, b = {}) {
  const colid = Number(actor.colid), p = await Pdc.findOne({ _id: oid(id), colid }).lean(); if (!p) throw fail('Cheque not found', 404); if (p.status !== 'Pending') throw fail('Only a pending cheque can be changed', 409);
  const c = cleanCheque(b, p.submitteddate, 'Cheque'); if (await repeated(colid, c, p._id)) throw fail(`Cheque ${c.chequenumber} of ${c.bankname} is already recorded`, 409);
  const { rows } = await load(colid, p.studentid, b.scope || scopeItems(p), p._id), items = allocate(new Map(rows.map(r => [r.key, r])), c, 'Cheque');
  const done = await Pdc.findOneAndUpdate({ _id: p._id, colid, status: 'Pending', rev: Number(b.rev) }, { $set: { ...c, items }, $inc: { rev: 1 }, $push: { history: { action: 'Changed', by: actor.email, byname: actor.name, at: new Date(), was: { chequenumber: p.chequenumber, bankname: p.bankname, chequedate: p.chequedate, amount: p.amount } } } }, { new: true }).lean();
  if (!done) throw fail('This cheque changed. Open it again.', 409); return done;
}
// The semesters of the fee structure items, so they load again when the cheque is changed.
const scopeItems = p => { const f = p.items.filter(i => !i.ledgerid); return f.length ? { academicyear: f[0].academicyear, programcode: f[0].programcode, semesters: [...new Set(f.map(i => i.semester))] } : {}; };
async function ledgerFor(session, p, i, student, actor) {
  if (i.ledgerid) return i.ledgerid;
  const find = () => Ledger.findOne({ colid: p.colid, regno: student.regno, feeid: i.feeid }).select('_id').session(session).lean(), found = await find(); if (found) return String(found._id);
  const scope = { academicyear: i.academicyear, programcode: i.programcode, semester: i.semester }, q = { colid: p.colid, regno: student.regno, academicyear: i.academicyear, programcode: exact(i.programcode), semester: i.semester, feeid: { $not: /^fine:/ } };
  if (!await Ledger.exists(q).session(session)) { // Same as Fees from ledger: the whole semester is added, so the other fees stay due.
    const fees = (await Fees.find({ colid: p.colid, academicyear: i.academicyear, programcode: exact(i.programcode), semester: i.semester }).session(session).lean()).filter(f => F.feeFits(f, student));
    if (fees.length) await Ledger.insertMany(fees.map(f => F.ledgerRow(student, f, scope, f.classdate || new Date(), actor)), { session });
  }
  const now = await find() || await Ledger.findOne({ ...q, feeitem: exact(i.feeitem), feegroup: exact(i.feegroup) }).select('_id').session(session).lean();
  if (!now) throw fail(`${i.feeitem} is not in the student ledger or the fee structure any more. Change the fees of this cheque first.`, 409); return String(now._id);
}
async function realise(actor, id, b = {}) {
  const colid = Number(actor.colid), date = C.day(b.realiseddate), remarks = text(b.remarks); if (remarks.length > 300) throw fail('Remarks can have at most 300 letters'); let changed = [];
  const out = await C.tx(async session => {
    const p = await Pdc.findOne({ _id: oid(id), colid }).session(session).lean(); if (!p) throw fail('Cheque not found', 404); if (p.status !== 'Pending') throw fail(`This cheque is already ${p.status.toLowerCase()}`, 409);
    if (date < p.chequedate) throw fail('The realised date is before the cheque date');
    const student = await fullStudent(colid, p.studentid, session), sums = new Map(); for (const i of p.items) { const l = await ledgerFor(session, p, i, student, actor); sums.set(l, { id: l, feeitem: i.feeitem, paise: (sums.get(l)?.paise || 0) + paise(i.amount) }); }
    const txid = `PDCR-${colid}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
    const r = await C.settle(session, { colid, student, items: [...sums.values()], creditP: 0, actor, txid, pay: { paymode: 'Cheque', cleared: true, action: 'PDC realised', chequenumber: p.chequenumber, reference: '', paydetails: `${p.bankname}${p.branch ? `, ${p.branch}` : ''}; cheque dated ${shown(p.chequedate).split('-').reverse().join('/')}`, paiddate: date, remarks: remarks || p.remarks } });
    await Receipt.updateOne({ colid, transactionid: txid }, { $set: { pdcid: String(p._id) } }, { session });
    const done = await Pdc.findOneAndUpdate({ _id: p._id, status: 'Pending', rev: p.rev }, { $set: { status: 'Realised', realiseddate: date, transactionid: txid, feereceiptno: r.money.receiptno }, $inc: { rev: 1 }, $push: { history: { action: 'Realised', by: actor.email, byname: actor.name, remarks, ref: txid, at: new Date() } } }, { new: true, session }).lean();
    if (!done) throw fail('This cheque changed. Open it again.', 409); changed = r.changed; return done;
  });
  await C.afterLedger(changed); return out;
}
async function close(actor, id, b = {}) {
  const status = ['Bounced', 'Returned'].find(s => s === b.status), reason = text(b.reason), date = C.day(b.date); if (!status) throw fail('Choose bounced or returned'); if (reason.length < 5 || reason.length > 300) throw fail('Write the reason (5 to 300 letters)');
  const p = await Pdc.findOne({ _id: oid(id), colid: Number(actor.colid) }).select('submitteddate chequedate status').lean(); if (!p) throw fail('Cheque not found', 404); if (p.status !== 'Pending') throw fail(`This cheque is already ${p.status.toLowerCase()}`, 409);
  if (date < (status === 'Bounced' ? p.chequedate : p.submitteddate)) throw fail(status === 'Bounced' ? 'A cheque cannot bounce before its date' : 'The date is before the cheque was submitted');
  const done = await Pdc.findOneAndUpdate({ _id: p._id, status: 'Pending' }, { $set: { status, closedreason: reason, closeddate: date }, $inc: { rev: 1 }, $push: { history: { action: status, by: actor.email, byname: actor.name, remarks: reason, at: new Date() } } }, { new: true }).lean(); if (!done) throw fail('This cheque changed. Open it again.', 409); return done;
}
async function get(colid, id) {
  const p = await Pdc.findOne({ _id: oid(id), colid }).lean(); if (!p) throw fail('Cheque not found', 404);
  const [together, institution] = await Promise.all([Pdc.find({ colid, receiptno: p.receiptno }).sort({ chequedate: 1 }).lean(), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]);
  return { data: { ...p, _id: String(p._id) }, together: together.map(({ history, ...x }) => x), institution: institution || {} };
}
const BUCKETS = [['overdue', 'Date has passed'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['dayafter', 'Day after tomorrow'], ['following', 'The following day']];
async function alerts(colid) {
  const t = today(), rows = await Pdc.find({ colid, status: 'Pending', chequedate: { $lt: new Date(plus(t, 4)) } }).select('-history').sort({ chequedate: 1 }).limit(1000).lean(), at = d => { const s = shown(d); return s < t ? 'overdue' : ['today', 'tomorrow', 'dayafter', 'following'][Math.round((new Date(s) - new Date(t)) / 86400000)]; };
  return { today: t, buckets: BUCKETS.map(([key, label], i) => { const list = rows.filter(r => at(r.chequedate) === key); return { key, label, date: i ? plus(t, i - 1) : '', count: list.length, amount: list.reduce((n, r) => n + paise(r.amount), 0) / 100, rows: list }; }) };
}
async function summary(colid) {
  const [g, a] = await Promise.all([Pdc.aggregate([{ $match: { colid } }, { $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]), alerts(colid)]), of = s => { const x = g.find(y => y._id === s); return { count: x?.count || 0, amount: Math.round((x?.amount || 0) * 100) / 100 }; };
  return { pending: of('Pending'), realised: of('Realised'), bounced: of('Bounced'), returned: of('Returned'), alerts: a.buckets.map(({ rows, ...b }) => b) };
}

/* ---------- Excel: one row for each fee; rows with the same cheque number, bank and student are one cheque ---------- */
async function checkUpload(colid, list) {
  if (!Array.isArray(list) || !list.length || list.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload'); if (list.length > 500) throw fail('Upload at most 500 rows at a time');
  const F2 = ['regno', 'chequenumber', 'bankname', 'branch', 'accountholder', 'chequedate', 'submitteddate', 'academicyear', 'semester', 'feeitem', 'amount', 'remarks'], rows = list.map((r, i) => ({ rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(F2.map(k => [k, text(r[k])])) })), low = v => text(v).toLowerCase(), groups = new Map(), people = new Map(), loaded = new Map();
  for (const r of rows) {
    const g = `${low(r.regno)}|${r.chequenumber}|${low(r.bankname)}`; if (!groups.has(g)) groups.set(g, { rows: [], items: [] }); groups.get(g).rows.push(r);
    try {
      if (!r.regno) throw fail('Reg no is missing'); const k = low(r.regno); if (!people.has(k)) people.set(k, await User.find({ colid, role: /^student$/i, regno: exact(r.regno) }).select('name academicyear programcode semester').limit(2).lean());
      const found = people.get(k); if (found.length !== 1) throw fail(found.length ? 'Two students have this reg no' : 'No student has this reg no'); const s = found[0]; r.student = s.name;
      const scope = { academicyear: r.academicyear || s.academicyear, semesters: [r.semester || s.semester] }, lk = `${k}|${scope.academicyear}|${scope.semesters[0]}`; if (!loaded.has(lk)) loaded.set(lk, await load(colid, String(s._id), scope));
      const fits = loaded.get(lk).rows.filter(x => low(x.feeitem) === low(r.feeitem) && low(x.academicyear) === low(scope.academicyear) && low(x.semester) === low(scope.semesters[0])); if (!fits.length) throw fail('This fee is not due for this student in this year and semester'); if (fits.length > 1) throw fail('Two fees have this name. Add this cheque on the screen instead.');
      const p = cents(r.amount, 'Amount'), x = groups.get(g), head = x.rows[0]; for (const f of ['chequedate', 'submitteddate']) if (r[f] !== head[f]) throw fail('The rows of one cheque must have the same dates'); if (x.scope && (x.scope.academicyear !== scope.academicyear || x.scope.semesters[0] !== scope.semesters[0]) && fits[0].feeid) throw fail('One cheque in Excel can use the fee structure of one semester only');
      cleanCheque({ ...head, amount: r.amount, items: [{ key: 'x', amount: r.amount }] }, C.day(r.submitteddate), 'Cheque');
      x.pool = x.pool || (people.get(k).pool ||= new Map()); const left = x.pool.has(fits[0].key) ? x.pool.get(fits[0].key) : paise(fits[0].available); if (p > left) throw fail(`Only ₹${left / 100} is left for cheques`); x.pool.set(fits[0].key, left - p);
      if (x.items.some(i => i.key === fits[0].key)) throw fail('This fee is repeated for the same cheque'); x.items.push({ key: fits[0].key, amount: p / 100 }); x.studentid = String(s._id); if (!x.scope || fits[0].feeid) x.scope = scope; r.amount = p / 100;
    } catch (e) { if (!e.status) throw e; r.error = e.message; }
  }
  for (const x of groups.values()) { const bad = x.rows.some(r => r.error), twice = !bad && await repeated(colid, x.rows[0]); if (bad || twice) x.rows.forEach(r => { r.error = r.error || (twice ? 'This cheque is already recorded' : 'Another row of this cheque has an error'); }); }
  return { rows, groups };
}
async function upload(actor, list) {
  const { rows, groups } = await checkUpload(Number(actor.colid), list);
  for (const x of groups.values()) { const h = x.rows[0]; if (h.error) continue; try { await accept(actor, { studentid: x.studentid, scope: x.scope, submitteddate: h.submitteddate, requestid: crypto.randomBytes(16).toString('hex'), cheques: [{ ...h, amount: x.items.reduce((t, i) => t + paise(i.amount), 0) / 100, items: x.items }] }); x.rows.forEach(r => { r.status = 'Saved'; }); } catch (e) { if (!e.status) console.error('PDC upload', e.message); x.rows.forEach(r => { r.error = e.status ? e.message : 'This cheque could not be saved'; }); } }
  return rows.map(r => ({ ...r, status: r.status || 'Not saved' }));
}
module.exports = { load, accept, edit, realise, close, get, alerts, summary, checkUpload, upload };
