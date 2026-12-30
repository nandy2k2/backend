// Several examiners for one component: where each examiner's marks are kept, and combining and processing them.
// Used by Marks entry dashboard and by the Pharmacy marks processing pages, so both always give the same result.
const mongoose = require('mongoose');
const Assign = require('../Models/pharmamarkassignds'), Entry = require('../Models/pharmamarkentryds'), Own = require('../Models/marksexaminerentryds'), Rule = require('../Models/marksprocessruleds'), Roll = require('../Models/conductexamrollds'), CourseMap = require('../Models/pharmamarkcoursemapds'), Structure = require('../Models/pharmamarkstructureds'), Result = require('../Models/pharmamarkresultds'), RemedialResult = require('../Models/pharmamarkresultremedialds');
const pm = require('./pharmacyMarks'), C = require('./marksCombineRules');
const courseOf = r => ({ colid: r.colid, academicyear: r.academicyear, examcode: r.examcode, programcode: r.programcode, coursecode: r.coursecode });
const modeFilter = mode => (pm.modeOf(mode) === 'Remedial' ? { mode: 'Remedial' } : { mode: { $ne: 'Remedial' } });
const ResultOf = mode => (pm.modeOf(mode) === 'Remedial' ? RemedialResult : Result), numbered = r => r.examinerno != null, isExtra = r => r.purpose === 'Deviation';
// Marks of one assignment: its own records when there are several examiners, otherwise the shared marks.
const marksOf = r => (numbered(r) ? { Model: Own, filter: { colid: r.colid, assignmentid: r._id } } : { Model: Entry, filter: courseOf(r) });
// Only students with attended Yes on the exam roll. A student without attendance who already has marks (entered before attendance was needed) stays, unless marked absent.
async function studentsOf(r) {
  const roll = await Roll.find(courseOf(r)).select('regno student attended attendedmark').limit(5000).lean(), open = roll.filter(x => x.attended !== 'Yes' && x.attendedmark !== 'Absent'), have = new Set(open.length ? (await Promise.all([Entry, Own].map(M => M.distinct('regno', courseOf(r))))).flat() : []);
  const list = pm.rollStudents(roll.filter(x => x.attended === 'Yes' || (x.attendedmark !== 'Absent' && have.has(x.regno))));
  if (!r.regnos?.length) return list; const only = new Set(r.regnos); return list.filter(s => only.has(s.regno));
}
const sameSubs = (a, b) => a.subcomponentids.some(id => b.subcomponentids.includes(id));

// A second examiner joins: marks already entered by the only examiner become the marks of examiner 1.
async function split(plain, no, orphans) {
  const session = await mongoose.startSession();
  try { await session.withTransaction(async () => {
    const r = await Assign.findOneAndUpdate({ _id: plain._id, colid: plain.colid, examinerno: null }, { $set: { examinerno: no } }, { session, new: true }).lean(); if (!r) return;
    const q = { ...courseOf(r), subcomponentid: { $in: r.subcomponentids } }, own = (await Entry.find(q).session(session).lean()).filter(e => String(e.assignmentid || '') === String(r._id) || orphans(e));
    if (!own.length) return;
    await Own.insertMany(own.map(e => ({ ...courseOf(r), assignmentid: r._id, structureid: e.structureid, componentcode: e.componentcode, mode: e.mode, subcomponentid: e.subcomponentid, subcomponent: e.subcomponent, regno: e.regno, student: e.student, questions: e.questions, total: e.total, fullmarks: e.fullmarks, user: e.user })), { session });
    await Entry.deleteMany({ _id: { $in: own.map(e => e._id) }, colid: r.colid }, { session });
  }); } finally { await session.endSession(); }
}
// Adds examiners to one component. people: [{ email, name }]. Throws with a message when something does not fit.
async function addExaminers({ base, people, dates, extra, regnos, by }) {
  const near = (await Assign.find({ ...courseOf(base), componentcode: base.componentcode, ...modeFilter(base.mode) }).sort({ createdAt: 1 }).lean()).filter(x => sameSubs(x, base));
  for (const p of people) { const old = near.find(x => x.useremail === p.email); if (old) pm.fail(`${p.name} is already examiner ${old.examinerno || 1} for this component`, 409); }
  if (near.length + people.length > 10) pm.fail('A component can have at most 10 examiners');
  const several = near.length + people.length > 1, plain = near.filter(x => !numbered(x)); let no = Math.max(0, ...near.map(x => x.examinerno || 0));
  if (several) for (const x of plain) { const ids = new Set(plain.map(y => String(y._id))), first = x === plain[0]; await split(x, ++no, e => first && !ids.has(String(e.assignmentid || ''))); }
  const rows = people.map(p => ({ ...base, ...dates, useremail: p.email, username: p.name, examinerno: several ? ++no : null, status: 'Active', user: by, ...(extra ? { purpose: 'Deviation', regnos } : {}) }));
  return Assign.insertMany(rows);
}

const ruleFilter = (r, mode) => ({ ...courseOf(r), mode: pm.modeOf(mode) });
const ruleOf = async (r, mode) => { const x = await Rule.findOne(ruleFilter(r, mode)).lean(); return x ? { ...C.DEFAULT, ...x, saved: true } : { ...C.DEFAULT }; };
const acceptKey = (regno, sub) => `${regno}|${sub}`;
// Every student of one course with the marks of each examiner. assigns: all assignments of the course in this mode.
function board({ structure, students, assigns, own, shared, rule }) {
  const total = new Map(own.map(e => [`${e.assignmentid}|${e.subcomponentid}|${e.regno}`, e.total])), common = new Map(shared.map(e => [`${e.subcomponentid}|${e.regno}`, e.total])), began = new Set(own.map(e => String(e.assignmentid))), accepted = new Set(rule.accepted || []), subs = [];
  for (const { component, sub, mode } of pm.allSubs(structure)) {
    const id = String(sub._id), l = assigns.filter(x => x.subcomponentids.includes(id) && (x.status === 'Active' || began.has(String(x._id)) || !numbered(x))).sort((a, b) => (a.examinerno || 1) - (b.examinerno || 1)); if (!l.length) continue;
    subs.push({ id, mode, code: component.code, component: pm.compLabel(component), name: sub.name, fullmarks: sub.fullmarks, several: l.some(numbered), list: l.map(x => ({ id: String(x._id), no: x.examinerno || 1, name: x.username || x.useremail, extra: isExtra(x), only: x.regnos?.length ? new Set(x.regnos) : null })) });
  }
  const rows = students.map(s => ({ ...s, subs: Object.fromEntries(subs.map(u => {
    if (!u.several) { const t = common.get(`${u.id}|${s.regno}`) ?? null; return [u.id, { marks: { [u.list[0].id]: t }, state: t == null ? 'waiting' : 'ok', diff: null, over: false, value: t, from: [u.list[0].no] }]; }
    const mine = u.list.filter(x => !x.only || x.only.has(s.regno)).map(x => ({ id: x.id, no: x.no, extra: x.extra, total: total.get(`${x.id}|${u.id}|${s.regno}`) ?? null })), d = C.decide(mine, u.fullmarks, rule, accepted.has(acceptKey(s.regno, u.id)));
    return [u.id, { marks: Object.fromEntries(mine.map(x => [x.id, x.total])), ...d }];
  })) }));
  return { subs: subs.map(u => ({ ...u, list: u.list.map(({ only, ...x }) => ({ ...x, students: only ? only.size : students.length })) })), rows };
}
const tally = b => { const t = { waiting: 0, over: 0, third: 0, ok: 0 }; for (const r of b.rows) for (const c of Object.values(r.subs)) t[c.state]++; return t; };
async function courseBoard(r, mode, structure, rule) {
  const assigns = await Assign.find({ ...courseOf(r), ...modeFilter(mode) }).lean(), [students, own, shared, saved] = await Promise.all([studentsOf({ ...r, regnos: null }), Own.find({ colid: r.colid, assignmentid: { $in: assigns.map(x => x._id) } }).select('assignmentid subcomponentid regno total').lean(), Entry.find(courseOf(r)).select('subcomponentid regno total').lean(), rule || ruleOf(r, mode)]);
  return { assigns, rule: saved, ...board({ structure, students, assigns, own, shared, rule: saved }) };
}
// Writes the combined mark of every student, and takes away a combined mark that no longer holds.
async function writeCombined(r, mode, structure, by) {
  if (!(await Assign.find({ ...courseOf(r), ...modeFilter(mode) }).lean()).some(numbered)) return { several: false };
  const b = await courseBoard(r, mode, structure), several = b.subs.filter(u => u.several); if (!several.length) return { ...tally(b), several: false };
  if (!b.rule.saved && several.some(u => u.list.length > 1)) return { ...tally(b), several: true, norule: true };
  const own = await Own.find({ colid: r.colid, assignmentid: { $in: b.assigns.map(x => x._id) } }).select('assignmentid subcomponentid regno questions').lean(), asked = new Map(own.map(e => [`${e.assignmentid}|${e.subcomponentid}|${e.regno}`, e.questions || []])), ops = [];
  for (const s of b.rows) for (const u of several) {
    const c = s.subs[u.id], filter = { ...courseOf(r), subcomponentid: u.id, regno: s.regno }; if (c.state !== 'ok') { ops.push({ deleteOne: { filter } }); continue; }
    const lists = u.list.filter(x => c.from.includes(x.no)).map(x => asked.get(`${x.id}|${u.id}|${s.regno}`)).filter(Boolean), n = Math.max(0, ...lists.map(l => l.length)), questions = Array.from({ length: n }, (_, i) => { const v = lists.map(l => l[i]).filter(x => x != null); return v.length ? C.round2(v.reduce((t, x) => t + x, 0) / lists.length) : null; });
    ops.push({ updateOne: { filter, upsert: true, update: { $set: { questions, total: c.value, fullmarks: u.fullmarks, student: s.student, regulation: r.regulation, program: r.program, semester: r.semester, course: r.course, exam: r.exam, structureid: structure._id, componentcode: u.code, mode: u.mode, subcomponent: u.name, user: by } } } });
  }
  for (let i = 0; i < ops.length; i += 1000) await Entry.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  return { ...tally(b), several: true };
}
// Combines and processes each course once. courses: one assignment of each course.
async function processCourses(actor, assigns, mode) {
  const courses = new Map(), Model = ResultOf(mode), blocked = [], pending = []; let processed = 0;
  for (const r of assigns) { const k = [r.examcode, r.programcode, r.coursecode].join('|'); if (!courses.has(k)) courses.set(k, r); }
  for (const r of courses.values()) {
    const name = r.course || r.coursecode, map = await CourseMap.findOne({ colid: actor.colid, academicyear: r.academicyear, regulation: r.regulation, programcode: r.programcode, semester: r.semester, coursecode: r.coursecode }).lean();
    const s = await Structure.findOne({ colid: actor.colid, _id: map?.structureid || r.structureid }).lean(); if (!s) { blocked.push(`${name}: structure not found`); continue; }
    const issues = pm.structureIssues(s); if (issues.length) { blocked.push(`${name} (${s.name}): ${issues.join('; ')}`); continue; }
    let stop = false; for (const m of pm.modeOf(mode) === 'Remedial' ? ['Regular', 'Remedial'] : ['Regular']) { const w = await writeCombined(r, m, s, actor.email); if (w.norule) { blocked.push(`${name}: it has several examiners. Choose how to combine their ${m.toLowerCase()} marks in Marks entry dashboard > Marks processing`); stop = true; break; } if (w.several && (w.over || w.third)) pending.push({ course: name, coursecode: r.coursecode, over: w.over, third: w.third }); } if (stop) continue;
    const byStudent = {}; for (const e of await Entry.find({ ...courseOf(r), structureid: s._id }).select('regno subcomponentid total').lean()) { byStudent[e.regno] = byStudent[e.regno] || {}; byStudent[e.regno][e.subcomponentid] = e; }
    // Remedial results are only for students with at least one remedial mark in this course.
    const remedialIds = new Set(pm.allSubs(s).filter(x => x.mode === 'Remedial').map(x => String(x.sub._id))), students = (await studentsOf({ ...r, regnos: null })).filter(st => pm.modeOf(mode) !== 'Remedial' || Object.keys(byStudent[st.regno] || {}).some(id => remedialIds.has(id)));
    if (!students.length && pm.modeOf(mode) !== 'Remedial') { blocked.push(`${name}: no student has attendance Yes. Mark Exam attendance in Exam conduct dashboard`); continue; }
    const away = (await Roll.find({ ...courseOf(r), attendedmark: 'Absent' }).select('regno').lean()).map(x => x.regno).filter(x => !students.some(st => st.regno === x)); if (away.length) await Model.deleteMany({ ...courseOf(r), regno: { $in: away } }); // a result made before the student was marked absent
    const ops = students.map(st => ({ updateOne: { filter: { ...courseOf(r), regno: st.regno }, upsert: true, update: { $set: { ...pm.processStudent(s, byStudent[st.regno] || {}, mode), regulation: r.regulation, program: r.program, semester: r.semester, course: r.course, exam: r.exam, structureid: s._id, structure: s.name, student: st.student, processedby: actor.email, processedat: new Date() } } } }));
    for (let i = 0; i < ops.length; i += 1000) await Model.bulkWrite(ops.slice(i, i + 1000), { ordered: false }); processed += ops.length;
  }
  return { processed, blocked, pending };
}
module.exports = { courseOf, modeFilter, ResultOf, numbered, isExtra, marksOf, studentsOf, sameSubs, addExaminers, ruleFilter, ruleOf, acceptKey, board, tally, courseBoard, writeCombined, processCourses };
