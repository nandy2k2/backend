// Exam conduct dashboard > Exam fee payment > Mark as paid: the office accepts the exam fee of a student as paid, with or without the
// fee id of a ledger entry. Nothing is written to the student ledger.
const mongoose = require('mongoose'), Mark = require('../Models/examfeemarkds'), Roll = require('../Models/conductexamrollds'), Ledger = require('../Models/ledgerstud'), Form = require('../Models/conductexamformsubmissionds');
const { text, key, fail, invalid, plural } = require('./staffGuard'), { bucket, balanceOf, live } = require('./examPaymentStatus');
const MAX = 1000, keyOf = x => `${key(x.examcode)}|${key(x.regno)}`, idOf = x => `${text(x.examcode)}|${text(x.regno)}`, chunks = (l, n = 500) => { const o = []; for (let i = 0; i < l.length; i += n) o.push(l.slice(i, i + n)); return o; };
const clean = (v, max = MAX) => { const l = [...new Map((Array.isArray(v) ? v : []).filter(x => x && typeof x === 'object').map(x => ({ regno: text(x.regno), examcode: text(x.examcode), ledgerid: text(x.ledgerid), reference: text(x.reference) })).filter(x => x.regno && x.examcode).map(x => [keyOf(x), x])).values()]; if (!l.length) throw fail('Select at least one student'); if (l.length > max) throw fail(`Select at most ${max} students at a time`); return l; };
const open = (colid, academicyear, codes) => Mark.find({ colid, academicyear, examkey: { $in: [...new Set(codes.map(key))] }, active: true }).lean();

// The exam fee entries of these students in the ledger. blocked says why an entry cannot be used for this exam.
async function candidates(colid, academicyear, list) {
  const regnos = [...new Set(list.flatMap(x => [x.regno, x.regno.toUpperCase(), x.regno.toLowerCase()]))], rows = [];
  for (const part of chunks(regnos)) rows.push(...await Ledger.find({ colid, regno: { $in: part }, $or: ['feecategory', 'feeitem', 'feegroup'].map(f => ({ [f]: /exam/i })) }).select('regno feeid feeitem feecategory amount paid concession balance status academicyear semester paiddate programtransferid').lean());
  const use = rows.filter(r => live(r) && !text(r.programtransferid)), formId = r => /^([a-f\d]{24})-/i.exec(text(r.feeid))?.[1]?.toLowerCase(), ids = [...new Set(use.map(formId).filter(Boolean))];
  const [forms, marks] = await Promise.all([ids.length ? Form.find({ colid, _id: { $in: ids } }).select('examcode exam').lean() : [], use.length ? Mark.find({ colid, active: true, ledgerid: { $in: use.map(r => String(r._id)) } }).select('ledgerid examcode academicyear').lean() : []]);
  const form = new Map(forms.map(f => [String(f._id), f])), by = new Map(); for (const r of use) { const k = key(r.regno); if (!by.has(k)) by.set(k, []); by.get(k).push(r); }
  return new Map(list.map(x => [keyOf(x), (by.get(key(x.regno)) || []).map(r => {
    const f = formId(r), own = f && form.get(f), other = marks.find(m => m.ledgerid === String(r._id) && !(key(m.examcode) === key(x.examcode) && m.academicyear === academicyear)), balance = Math.max(0, balanceOf(r)), paid = Number(r.paid) || 0;
    const blocked = f && !own ? 'The exam form of this fee was deleted' : own && key(own.examcode) !== key(x.examcode) ? `This fee is for exam ${text(own.examcode)}` : other ? `Already used for exam ${other.examcode}` : '';
    return { ledgerid: String(r._id), feeid: text(r.feeid) || String(r._id), feeitem: text(r.feeitem) || text(r.feecategory), academicyear: text(r.academicyear), semester: text(r.semester), amount: Number(r.amount) || 0, paid, balance, paiddate: r.paiddate || null, sameyear: key(r.academicyear) === key(academicyear), settled: paid > 0 && balance <= 0.004, blocked };
  }).sort((a, b) => !!a.blocked - !!b.blocked || b.sameyear - a.sameyear || b.settled - a.settled || b.paid - a.paid)]));
}
// Copies open marks to the exam roll, which the older reports and the supervisor sheets read. A real payment on the roll is kept.
async function toRoll(colid, academicyear, codes) {
  const marks = await open(colid, academicyear, codes); if (!marks.length) return 0; const by = new Map(marks.map(m => [`${m.examkey}|${m.regnokey}`, m]));
  const rolls = await Roll.find({ colid, academicyear, examcode: { $in: [...new Set(codes.map(text))] }, paymentstatus: { $nin: ['Paid', 'Waived'] } }).select('examcode regno').lean(), ops = [];
  for (const r of rolls) { const m = by.get(keyOf(r)); if (m) ops.push({ updateOne: { filter: { _id: r._id, colid }, update: { $set: { paymentstatus: 'Paid', ...(m.reference ? { ledgerfeeid: m.reference } : {}) } } } }); }
  for (const part of chunks(ops, 1000)) await Roll.bulkWrite(part, { ordered: false }); return ops.length;
}
// get(x) gives the student with the payment status worked out again on the server.
async function mark({ colid, by, academicyear, rows, note, get }) {
  const list = clean(rows), remark = text(note), errors = {}, now = new Date(), used = new Map(), ops = []; if (remark.length > 300) invalid({ note: 'Use at most 300 characters' });
  const found = await candidates(colid, academicyear, list);
  for (const x of list) {
    const id = idOf(x), s = get(x), all = found.get(keyOf(x)); if (!s) { errors[id] = 'This student is not in this exam'; continue; }
    if (bucket(s.status) !== 'unpaid') { errors[id] = s.status === 'Admission cancelled' ? 'Admission is cancelled' : 'Already paid, or no fee is due'; continue; }
    if (x.reference.length > 100) { errors[id] = 'Use at most 100 characters'; continue; }
    let entry = null;
    if (x.ledgerid) { entry = all.find(r => r.ledgerid === x.ledgerid); if (!entry) { errors[id] = 'This ledger entry was not found for the student'; continue; } }
    else if (x.reference) { const same = all.filter(r => key(r.feeid) === key(x.reference)); entry = same.find(r => !r.blocked) || same[0] || null; } // a typed fee id that is in the student's ledger is linked to that entry
    if (entry?.blocked) { errors[id] = entry.blocked; continue; }
    if (entry) { if (used.has(entry.ledgerid)) { errors[id] = 'This ledger entry is chosen twice'; continue; } used.set(entry.ledgerid, id); }
    const reference = entry ? entry.feeid : x.reference;
    ops.push({ updateOne: { filter: { colid, academicyear, examkey: key(x.examcode), regnokey: key(x.regno) }, upsert: true, update: { $set: { examcode: s.examcode || x.examcode, regno: s.regno, student: s.student, programcode: s.programcode, semester: s.semester, regulation: s.regulation, reference, ledgerid: entry?.ledgerid || '', note: remark, previousstatus: s.status, active: true, markedby: by, markedat: now }, $push: { history: { action: 'Marked as paid', reference, note: remark, by, at: now } } } } });
  }
  if (Object.keys(errors).length) { const n = Object.keys(errors).length; throw fail(n === 1 ? Object.values(errors)[0] : `Check ${plural(n, 'student')}. Nothing was saved`, 400, errors); }
  await Mark.bulkWrite(ops, { ordered: false }); await toRoll(colid, academicyear, list.map(x => x.examcode)); return { message: `${plural(list.length, 'student')} marked as paid`, marked: list.length };
}
async function unmark({ colid, by, academicyear, rows, allowed }) {
  const list = clean(rows, 500), want = new Set(list.map(keyOf)), marks = (await open(colid, academicyear, list.map(x => x.examcode))).filter(m => want.has(`${m.examkey}|${m.regnokey}`) && allowed(m)); if (!marks.length) throw fail('These students are not marked as paid here');
  const now = new Date(); await Mark.updateMany({ _id: { $in: marks.map(m => m._id) }, colid, active: true }, { $set: { active: false }, $push: { history: { action: 'Mark removed', by, at: now } } });
  // The exam roll goes back to what the ledger says.
  const on = new Set(marks.map(m => m.regnokey)), codes = [...new Set(marks.map(m => m.examcode))], regnos = [...new Set((await Roll.find({ colid, academicyear, examcode: { $in: codes } }).select('regno').lean()).map(r => r.regno).filter(r => on.has(key(r))))];
  if (regnos.length) await require('./examRollPayments').reconcile({ colid, academicyear, examcode: { $in: codes }, regno: { $in: regnos } }); return { message: `Paid mark removed from ${plural(marks.length, 'student')}`, removed: marks.length };
}
// For the payment report: the open marks with their ledger entry, if it is still there.
async function forReport(colid, academicyear, codes) {
  const marks = await open(colid, academicyear, codes), ids = marks.map(m => m.ledgerid).filter(i => mongoose.isValidObjectId(i)), rows = ids.length ? await Ledger.find({ colid, _id: { $in: ids } }).select('amount paid concession balance status').lean() : [], by = new Map(rows.map(r => [String(r._id), r]));
  return marks.map(m => ({ ...m, entry: by.get(m.ledgerid) || null }));
}
module.exports = { candidates, mark, unmark, toRoll, forReport, clean, keyOf };
