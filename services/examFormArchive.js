// Deletes exam form submissions: takes back the exam fee in the ledger and the exam roll entries, and keeps a full copy in the archive.
// Money already paid goes to the student's credit ledger. The paid entry is closed, not deleted: receipts and collection reports need it.
// Nothing is deleted when attendance, marks or an answer book would be lost. Each student is one transaction: all or nothing.
const mongoose = require('mongoose');
const Submission = require('../Models/conductexamformsubmissionds'), Roll = require('../Models/conductexamrollds'), Ledger = require('../Models/ledgerstud'), Form = require('../Models/conductexamformds'), Archive = require('../Models/examformarchiveds'), State3 = require('../Models/examform3stateds');
const MARKS = [require('../Models/examinationmodel2marksds'), require('../Models/examinationmodel2vivamarksds'), require('../Models/exammodel2componentmarksds')];
const Qr = require('../Models/counterqrpaymentds'), Online = require('../Models/studentonlinepaymentds'), Universal = require('../Models/universalpaymentgatewayds'), Cheque = require('../Models/chequefeespaymentds'), { Pdc, Refund } = require('../Models/feesdeskds'), { Lock, Request } = require('../Models/standaloneFeeRefundds');
const User = require('../Models/user'), C = require('./creditLedger'), { capacity } = require('./feeRefund'), OPEN = ['Submitted', 'In Review', 'Approved', 'Partially Paid'];
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : ''), key = v => text(v).toLowerCase(), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fail = (message, status = 400) => Object.assign(Error(message), { status }), MAX = 200, HOUR = 3600000;
const madeAt = r => new Date(r.createdAt || new mongoose.Types.ObjectId(String(r._id)).getTimestamp()).getTime();
const draft = s => /^draft$/i.test(text(s.status)), codesOf = s => new Set((s.courses || []).map(c => key(c.coursecode)).filter(Boolean));
const same = s => ({ colid: s.colid, regno: s.regno, academicyear: s.academicyear, examcode: s.examcode });

// What deleting one submission would do. going = ids deleted together with it, so a second form of the same student does not count as still there.
async function plan(s, { going = [], session = null } = {}) {
  const id = String(s._id), at = q => (session ? q.session(session) : q);
  const others = await at(Submission.find({ ...same(s), _id: { $nin: [s._id, ...going] } })).select('status courses.coursecode').lean();
  const ledger = await at(Ledger.find({ colid: s.colid, regno: s.regno, feeid: { $regex: `^${id}-` } })).lean();
  const all = await at(Roll.find(same(s))).lean();
  const codes = draft(s) ? new Set() : codesOf(s), still = new Set(others.filter(o => !draft(o)).flatMap(o => [...codesOf(o)]));
  const mine = all.filter(r => text(r.submissionid) === id || text(r.remarks).includes(id) || codes.has(key(r.coursecode))).filter(r => !still.has(key(r.coursecode)));
  const together = going.length ? await at(Submission.find({ ...same(s), _id: { $in: going } })).lean() : [], first = Math.min(madeAt(s), ...together.map(madeAt));
  // An entry older than the form was put on the exam roll by the office. It stays, without the form.
  const remove = mine.filter(r => madeAt(r) >= first), keep = mine.filter(r => madeAt(r) < first), stops = [];
  const paid = ledger.reduce((n, r) => n + (Number(r.paid) || 0), 0), concession = ledger.reduce((n, r) => n + (Number(r.concession) || 0), 0), ids = ledger.map(r => String(r._id));
  const closed = ledger.filter(r => Number(r.paid) > 0); let credit = 0, student = null; for (const r of closed) credit += await capacity(r, session);
  if (closed.length) {
    student = await at(User.findOne({ colid: s.colid, regno: s.regno, role: /^student$/i }).select('_id')).lean(); if (!student && credit) stops.push('The fee is paid, but the student is not in the student list, so the money cannot be moved to credit');
    const refunds = await Promise.all([at(Refund.exists({ colid: s.colid, 'items.ledgerid': { $in: closed.map(r => String(r._id)) }, state: { $in: OPEN } })), at(Request.exists({ colid: s.colid, ledgerid: { $in: closed.map(r => r._id) }, state: { $in: OPEN } }))]);
    if (refunds.some(Boolean)) stops.push('A refund of this fee is in progress. Finish or reject it first');
  }
  if (concession > 0) stops.push(`₹${concession.toLocaleString('en-IN')} concession is given on this fee. Cancel it first`);
  if (ids.length) {
    const recent = new Date(Date.now() - HOUR), waits = await Promise.all([
      at(Qr.exists({ colid: s.colid, 'items.ledgerid': { $in: ids }, $or: [{ status: { $in: ['Paid', 'Review'] } }, { status: 'Waiting', expiresAt: { $gt: new Date() } }] })),
      at(Online.exists({ colid: s.colid, 'ledgeritems.ledgerid': { $in: ids }, paymentstatus: /^(initiated|pending)$/i, createdAt: { $gt: recent } })),
      at(Universal.exists({ colid: s.colid, ledgerid: { $in: ids }, status: { $in: ['INITIATED', 'PENDING'] }, createdAt: { $gt: recent } }))]);
    if (waits.some(Boolean)) stops.push('An online payment is in progress. Try again after an hour');
    const cheques = await Promise.all([at(Cheque.exists({ colid: s.colid, ledgerid: { $in: ids }, status: /^pending$/i })), at(Pdc.exists({ colid: s.colid, 'items.ledgerid': { $in: ids }, status: 'Pending' }))]);
    if (cheques.some(Boolean)) stops.push('A cheque is waiting for this fee. Close it first');
  }
  // An ATKT form sets Attended by itself, so there only a mark by the invigilator counts.
  const present = r => text(r.attendedmark) || (r.attended === 'Yes' && !/^atkt$/i.test(text(s.examtype)));
  if (remove.some(present)) stops.push('Exam attendance is marked');
  if (remove.some(r => text(r.ufm))) stops.push('There is a UFM case');
  if (remove.some(r => text(r.answerbooklink))) stops.push('An answer book is uploaded');
  if (remove.length) {
    const q = { ...same(s), coursecode: { $in: [...new Set(remove.map(r => r.coursecode))] }, createdAt: { $gte: new Date(madeAt(s)) } };
    if ((await Promise.all(MARKS.map(M => at(M.exists(q))))).some(Boolean)) stops.push('Marks are entered');
  }
  return { ledger, closed, credit, student, paid, remove, keep, stops, last: !others.length, fee: ledger.reduce((n, r) => n + (Number(r.amount) || 0), 0), seats: remove.filter(r => text(r.seatno) || text(r.roomseat)).length, codes: remove.filter(r => text(r.shortbarcode)).length };
}

const pick = async (own, ids) => {
  const list = [...new Set(Array.isArray(ids) ? ids : [])];
  if (!list.length || list.some(v => typeof v !== 'string' || !mongoose.isValidObjectId(v))) throw fail('Select at least one submission');
  if (list.length > MAX) throw fail(`Delete at most ${MAX} submissions at a time`);
  const rows = await Submission.find({ ...own, _id: { $in: list } }).sort({ createdAt: -1, _id: -1 }).lean();
  return { rows, missing: list.length - rows.length };
};

async function check(own, ids) {
  const { rows, missing } = await pick(own, ids), out = [];
  for (const s of rows) {
    const p = await plan(s, { going: rows.filter(o => o !== s && key(o.regno) === key(s.regno)).map(o => o._id) });
    out.push({ id: String(s._id), student: s.student, regno: s.regno, status: s.status, fee: p.fee, paid: p.paid, credit: p.credit / 100, ledger: p.ledger.length, roll: p.remove.length, kept: p.keep.length, seats: p.seats, barcodes: p.codes, stops: p.stops });
  }
  return { rows: out, missing };
}

async function removeOne(own, _id, { reason, actor, labels }) {
  const session = await mongoose.startSession(); let done;
  try {
    await session.withTransaction(async () => {
      done = null;
      const s = await Submission.findOne({ ...own, _id }).session(session).lean(); if (!s) throw fail('Already deleted', 409);
      const p = await plan(s, { session }); if (p.stops.length) throw fail(p.stops.join('. '), 409);
      const state3 = p.last ? await State3.findOne(same(s)).session(session).lean() : null;
      const archiveId = new mongoose.Types.ObjectId(), shut = new Set(p.closed.map(r => String(r._id))), drop = p.ledger.filter(r => !shut.has(String(r._id))), at = new Date(); let credit = null;
      for (const id of [...shut].sort()) await Lock.findOneAndUpdate({ colid: s.colid, ledgerid: id }, { $inc: { revision: 1 } }, { upsert: true, new: true, session });
      if (p.credit) {
        const who = await C.studentOf(s.colid, String(p.student._id), session), leadid = await C.leadOf(s.colid, { applicationid: who.admissionapplicationid, email: who.email, phone: who.phone });
        credit = await C.add({ colid: s.colid, ...C.identity(who, leadid), academicyear: s.academicyear, admissionyear: text(who.admissionyear), regulation: text(s.regulation), program: text(s.program), programcode: text(s.programcode), semester: text(s.semester), section: text(s.section), feegroup: 'Exam Fee', feecategory: 'Exam Fee', feeitem: 'Exam fee of a deleted form', feetype: text(s.examtype),
          amount: p.credit / 100, datepaid: C.day(''), paymode: 'Exam form deleted', reference: text(s.examcode), paydetails: `From ${text(s.exam) || text(s.examcode)}`, remarks: reason.slice(0, 300), source: 'Exam form', sourceref: `examform:${s._id}`, collectedby: actor.email, collectedbyname: actor.name }, who, session, false);
      }
      for (const r of p.closed) {
        const done = await Ledger.updateOne({ _id: r._id, colid: s.colid, paid: r.paid, balance: r.balance ?? null }, { $set: { balance: 0, feetransferretired: true, programtransferid: `examform:${archiveId}`, examformarchiveid: String(archiveId) }, $push: { approvalhistory: { action: 'Closed: exam form deleted', transactionid: credit?.creditno || '', user: actor.email, date: at, oldbalance: Number(r.balance) || 0, newbalance: 0, remarks: reason } } }, { session });
        if (done.matchedCount !== 1) throw fail('The records changed just now. Try again', 409);
      }
      await Archive.create([{ _id: archiveId, closed: [...shut], credited: p.credit / 100, creditid: credit ? String(credit._id) : '', creditno: credit?.creditno || '', colid: s.colid, submissionid: String(s._id), academicyear: s.academicyear, examcode: s.examcode, programcode: s.programcode, exam: s.exam, program: s.program, semester: s.semester, section: s.section, student: s.student, regno: s.regno, formid: s.formid, formname: s.formname, submittedat: s.createdAt, totalfee: s.totalfee,
        submission: s, labels: labels[s.formid] || {}, ledger: p.ledger, rolls: p.remove, keptrolls: p.keep, state3, reason, deletedby: actor.email, deletedbyname: actor.name, deletedat: at }], { session });
      const fees = await Ledger.deleteMany({ colid: s.colid, _id: { $in: drop.map(r => r._id) }, paid: { $not: { $gt: 0 } } }, { session }), rolls = await Roll.deleteMany({ colid: s.colid, _id: { $in: p.remove.map(r => r._id) } }, { session });
      if (fees.deletedCount !== drop.length || rolls.deletedCount !== p.remove.length) throw fail('The records changed just now. Try again', 409);
      if (p.keep.length) await Roll.updateMany({ colid: s.colid, _id: { $in: p.keep.map(r => r._id) } }, { $set: { submissionid: '', ledgerfeeid: '', paymentstatus: 'Unlinked', remarks: 'Exam form deleted' } }, { session });
      if (state3) await State3.deleteOne({ _id: state3._id }, { session });
      const gone = await Submission.deleteOne({ _id: s._id, colid: s.colid }, { session }); if (gone.deletedCount !== 1) throw fail('Already deleted', 409);
      done = { s, p };
    });
  } finally { await session.endSession(); }
  // Entries still covered by another form of the student are linked to that form again.
  try { await require('./examRollPayments').reconcile(same(done.s)); } catch (e) { console.error('Examroll payment sync failed after deleting an exam form', String(_id), e.message); }
  return done;
}

async function remove(own, ids, { reason, actor }) {
  const why = text(reason).replace(/\s+/g, ' '); if (why.length < 5) throw fail('Enter the reason (at least 5 characters)'); if (why.length > 500) throw fail('Keep the reason within 500 characters');
  const { rows, missing } = await pick(own, ids), forms = await Form.find({ colid: own.colid, formid: { $in: [...new Set(rows.map(r => r.formid))] } }).select('formid tabs').lean();
  const labels = Object.fromEntries(forms.map(f => [f.formid, Object.fromEntries((f.tabs || []).flatMap(t => (t.fields || []).map(x => [x.fieldname, x.label])))])), left = []; let deleted = 0, ledger = 0, roll = 0, credited = 0;
  for (const s of rows) {
    try { const d = await removeOne(own, s._id, { reason: why, actor, labels }); deleted++; ledger += d.p.ledger.length; roll += d.p.remove.length; credited += d.p.credit; }
    catch (e) { if (!e.status) console.error('Exam form delete failed', String(s._id), e); left.push({ id: String(s._id), student: s.student, regno: s.regno, reason: e.status ? e.message : 'Something went wrong. Nothing was changed for this student' }); }
  }
  if (!deleted) throw Object.assign(fail(left.length ? 'No submission was deleted' : 'These submissions were already deleted', 409), { errors: { left } });
  return { message: `${many(deleted, 'submission')} moved to Archived${credited ? `, ₹${(credited / 100).toLocaleString('en-IN')} moved to credit` : ''}${left.length ? `, ${left.length} not deleted` : ''}`, deleted, ledger, roll, credited: credited / 100, left, missing };
}
async function list(own) {
  const rows = await Archive.find(own).sort({ deletedat: -1 }).limit(5000).lean(); if (!rows.length) return rows;
  const now = await Submission.find({ ...own, status: { $not: /^draft$/i } }).select('regno createdAt').lean(), last = new Map(); for (const s of now) last.set(key(s.regno), Math.max(last.get(key(s.regno)) || 0, madeAt(s)));
  return rows.map(r => ({ ...r, again: (last.get(key(r.regno)) || 0) > new Date(r.deletedat).getTime() }));
}
module.exports = { plan, check, remove, list, count: own => Archive.countDocuments(own), MAX };
