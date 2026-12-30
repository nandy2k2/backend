// UFM (unfair means) cases of the exam roll. Used by the Invigilator dashboard and by the UFM step of the Exam conduct dashboard, so both make the same case and the same approval.
const Roll = require('../Models/conductexamrollds'), Case = require('../Models/conductexamunfairmeansds'), { UfmLevel } = require('../Models/examinvigilatords'), { Counter } = require('../Models/bookingrequestds');
const { text, key, plural, invalid, fail } = require('./staffGuard'), I = require('./invigilationRules'), { locked } = require('./bookingCalendar');
const LIVE = ['Pending', 'Returned', 'Approved'], NOFLAG = { ufm: '', ufmreason: '', ufmdetails: '', ufmby: '' };
const me = a => ({ byname: text(a.name) || a.email, byemail: key(a.email), at: new Date() }), markOf = e => e.attendedmark || (e.attended === 'Yes' ? 'Present' : '');
const COPY = ['academicyear', 'exam', 'examcode', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode', 'examdate', 'student', 'regno', 'email'];
// list: [{ id, e: exam roll entry, campus, building, room, seat, incidenttype, details }]. Makes one case for each and flags the exam roll. The student was in the exam, so attendance becomes Yes.
const flag = (a, list) => locked(`${a.colid}|ufm`, async () => {
  const same = await Case.find({ colid: a.colid, rollid: { $in: list.map(o => o.id) }, approval: { $in: LIVE } }).select('student').lean(); if (same.length) invalid({ ids: `${same.map(c => c.student).slice(0, 3).join(', ')} already ${same.length === 1 ? 'has' : 'have'} a UFM case for this paper` });
  const steps = I.stepsFor(await UfmLevel.find({ colid: a.colid }).lean()), w = me(a), last = (await Counter.findOneAndUpdate({ _id: `${a.colid}|ufm` }, { $inc: { n: list.length } }, { upsert: true, new: true })).n;
  await Case.insertMany(list.map((o, i) => ({ colid: a.colid, ...Object.fromEntries(COPY.map(f => [f, text(o.e[f])])), slot: text(o.e.examslot), campus: text(o.campus), building: text(o.building), room: text(o.room), seat: text(o.seat), rollid: o.id, caseno: `UFM-${String(last - list.length + i + 1).padStart(5, '0')}`, invigilator: w.byname, invigilatoremail: w.byemail, incidenttype: o.incidenttype, details: o.details, status: 'Reported', approval: 'Pending', step: 0, steps, history: [{ what: 'Reported', ...w, remarks: '' }], user: a.email })));
  await Roll.bulkWrite(list.map(o => ({ updateOne: { filter: { _id: o.id, colid: a.colid }, update: { $set: { ufm: 'Flagged', ufmreason: o.incidenttype, ufmdetails: o.details, ufmby: w.byname, ufmat: w.at, ...(markOf(o.e) === 'Present' ? {} : { attended: 'Yes', attendedmark: 'Present', attendedby: w.byname, attendedat: w.at }) } } } })), { ordered: false });
  return `${plural(list.length, 'UFM case')} reported${steps.length ? '' : '. No approver is set yet, so the case waits for the examination office'}`;
});
// Takes the flag away while no level has decided yet. The case stays in the records as Withdrawn.
async function unflag(a, entries, remarks) {
  const cases = await Case.find({ colid: a.colid, rollid: { $in: entries.map(e => String(e._id)) }, approval: { $in: LIVE } }).lean(), bad = cases.find(c => !I.OPEN.includes(c.approval) || c.step > 0); if (bad) throw fail(`${bad.student}: ${bad.caseno || 'the case'} was already decided at a level, so the flag cannot be removed here`, 409);
  const sure = entries.find(e => e.ufm === 'Confirmed'); if (sure) throw fail(`${text(sure.student)}: the UFM case is already approved, so the flag cannot be removed`, 409);
  const free = new Set(entries.map(e => String(e._id))); for (const c of cases) { const r = await Case.updateOne({ _id: c._id, colid: a.colid, approval: c.approval, step: 0 }, { $set: { approval: 'Withdrawn', status: 'Withdrawn' }, $push: { history: { what: 'Withdrawn', ...me(a), remarks } } }); if (!r.modifiedCount) free.delete(c.rollid); }
  if (!free.size) throw fail('Someone else has just changed these cases. Refresh the list.', 409); await Roll.updateMany({ _id: { $in: [...free] }, colid: a.colid, ufm: 'Flagged' }, { $set: NOFLAG, $unset: { ufmat: 1 } }); return free.size;
}
module.exports = { flag, unflag, markOf, me, LIVE, NOFLAG };
