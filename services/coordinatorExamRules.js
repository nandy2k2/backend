// Rules of the Online examination section of Academic coordinator dashboard 2. Pure functions, no database.
const X = require('./facultyExamRules'), { moment, BLOOM } = require('./academicCoordinatorRules'), { text, key, round } = X;
const list = v => (Array.isArray(v) ? v : text(v).split(/[,;\n]+/)).map(text).filter(Boolean), uniq = l => [...new Map(l.map(v => [key(v), v])).values()], pct = (n, of) => (of ? round((n / of) * 100) : 0), NONE = 'Not mapped';
const plain = q => text(q.questiontext) || text(q.questionhtml).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || 'Question with pictures or tables';

/* ---------- questions and answers with their course outcomes and Bloom levels ---------- */
const questionsOf = exam => { let n = 0; return (exam.sections || []).flatMap(s => (s.questions || []).map(q => ({ _id: String(q._id), n: ++n, section: text(s.sectionname), type: text(q.questiontype || s.sectiontype), question: plain(q), marks: Number(q.marks || 0), cos: list(q.cos || []), bloom: list(q.bloomlevels || []) }))); };
// The question paper decides the outcomes. The copy kept with the answer is used only when the paper has none.
function answersOf(exam, attempt, questions = questionsOf(exam)) {
  const by = new Map(questions.map(q => [q._id, q])), words = new Map(questions.map(q => [key(q.question), q]));
  return (attempt.answers || []).map(a => { const q = by.get(text(a.questionid)) || words.get(key(plain(a))), cos = q?.cos.length ? q.cos : list(a.cos?.length ? a.cos : a.conumber || a.co || ''), bloom = q?.bloom.length ? q.bloom : list(a.bloomlevels || []); return { _id: String(a._id), questionid: q?._id || text(a.questionid), n: q?.n || 0, section: text(a.sectionname) || q?.section || '', question: q?.question || plain(a), type: text(a.questiontype), answer: text(a.selectedoptiontext) || text(a.answertext), file: text(a.attachmenturl), marks: Number(a.marksobtained || 0), max: Number(a.maxmarks || 0), marked: /^graded$/i.test(a.gradingstatus || '') || /^graded$/i.test(attempt.status || ''), cos: cos.length ? cos : [NONE], bloom: bloom.length ? bloom : [NONE] }; }).sort((x, y) => x.n - y.n);
}
const stateOf = t => (!t.submittime ? 'In progress' : X.toMark(t) ? 'To mark' : 'Marked');
const totalOf = t => Number(t.totalmarks) || (t.answers || []).reduce((n, a) => n + Number(a.maxmarks || 0), 0);

/* ---------- reports ---------- */
const group = (rows, by) => { const m = new Map(); for (const r of rows) { const k = by(r); m.set(k, [...(m.get(k) || []), r]); } return m; };
function activity(exams, attempts, now) {
  const by = group(attempts, t => String(t.examid));
  return exams.map(x => { const l = by.get(String(x._id)) || [], done = l.filter(t => t.submittime), ready = done.filter(t => !X.toMark(t)), state = X.stateOf(x, now); return { _id: String(x._id), examname: x.examname, examcode: x.examcode, program: x.program, programcode: x.programcode, semester: x.semester, course: x.course, coursecode: x.coursecode, owner: text(x.username) || text(x.user), owneremail: text(x.user), starttime: x.starttime, endtime: x.endtime, state, stage: state === 'Ended' ? 'Completed' : state === 'Live' ? 'Ongoing' : 'Pending', questions: questionsOf(x).length, marks: X.totalOf(x), attended: l.length, submitted: done.length, marked: ready.length, tomark: done.length - ready.length, average: ready.length ? round(ready.reduce((n, t) => n + pct(Number(t.marksobtained || 0), totalOf(t)), 0) / ready.length) : null }; });
}
function detail(exam, attempts, now) {
  const questions = questionsOf(exam);
  return { ...activity([exam], attempts, now)[0], questionlist: questions, students: attempts.map(t => { const answers = answersOf(exam, t, questions), total = totalOf(t); return { _id: String(t._id), student: t.student, regno: t.regno, email: t.email, starttime: t.starttime, submittime: t.submittime, state: stateOf(t), marks: Number(t.marksobtained || 0), total, percentage: pct(Number(t.marksobtained || 0), total), answers }; }) };
}
// Marked responses only: an answer that is still waiting for marks would count as 0.
const ready = attempts => attempts.filter(t => t.submittime && !X.toMark(t));
const byName = (a, b) => (a === NONE) - (b === NONE) || a.localeCompare(b, undefined, { numeric: true }), byBloom = (a, b) => (BLOOM.indexOf(a) + 1 || 99) - (BLOOM.indexOf(b) + 1 || 99);
const tidy = b => BLOOM.find(x => key(x) === key(b)) || b;
function outcomes(exams, attempts) {
  const by = new Map(exams.map(x => [String(x._id), { x, questions: questionsOf(x) }])), co = new Map(), bloom = new Map(), cell = new Map(), add = (m, k, a, extra) => { const o = m.get(k) || { questions: new Set(), answers: 0, score: 0, max: 0, ...extra }; o.questions.add(a.questionid || a.question); o.answers++; o.score += a.marks; o.max += a.max; m.set(k, o); }, use = ready(attempts);
  for (const t of use) { const e = by.get(String(t.examid)); if (!e) continue; for (const a of answersOf(e.x, t, e.questions)) { const blooms = a.bloom.map(tidy); for (const b of blooms) add(bloom, b, a, { label: b }); for (const c of a.cos) { const k = `${key(e.x.programcode)}|${key(e.x.coursecode)}|${key(c)}`; add(co, k, a, { label: c, course: e.x.course, coursecode: e.x.coursecode, programcode: e.x.programcode }); for (const b of blooms) add(cell, `${k}|${b}`, a, { co: c, bloom: b, coursecode: e.x.coursecode, programcode: e.x.programcode }); } } }
  const out = m => [...m.values()].map(o => ({ ...o, questions: o.questions.size, score: round(o.score), max: round(o.max), percentage: pct(o.score, o.max) }));
  return { responses: use.length, waiting: attempts.filter(t => X.toMark(t)).length, bloom: out(bloom).sort((a, b) => byBloom(a.label, b.label)), co: out(co).sort((a, b) => text(a.coursecode).localeCompare(text(b.coursecode)) || byName(a.label, b.label)), cells: out(cell) };
}
const LEVELS = [{ name: 'Level 1', min: 0, max: 39.99 }, { name: 'Level 2', min: 40, max: 69.99 }, { name: 'Level 3', min: 70, max: 100 }];
function cleanLevels(input, threshold) {
  const errors = {}, n = text(threshold) === '' ? NaN : Number(threshold); if (!(n >= 0 && n <= 100)) errors.threshold = 'Enter 0 to 100';
  const levels = (Array.isArray(input) ? input : []).slice(0, 11).map(l => ({ name: text(l?.name).slice(0, 40), min: text(l?.min) === '' ? NaN : Number(l.min), max: text(l?.max) === '' ? NaN : Number(l.max) }));
  if (!levels.length || levels.length > 10) errors.levels = 'Enter 1 to 10 levels'; else if (levels.some(l => !l.name)) errors.levels = 'Every level needs a name'; else if (levels.some(l => !(l.min >= 0 && l.max <= 100 && l.min <= l.max))) errors.levels = 'From and to must be 0 to 100, and from cannot be above to'; else if (uniq(levels.map(l => l.name)).length < levels.length) errors.levels = 'Two levels have the same name';
  else { const s = [...levels].sort((a, b) => a.min - b.min), i = s.findIndex((l, k) => k && l.min <= s[k - 1].max); if (i > 0) errors.levels = `${s[i - 1].name} and ${s[i].name} overlap`; else { const g = s.findIndex((l, k) => k && l.min - s[k - 1].max > 0.0101); if (g > 0) errors.levels = `There is a gap between ${s[g - 1].name} and ${s[g].name}`; } }
  return { value: { threshold: n, levels }, errors };
}
const levelOf = (p, levels) => [...levels].sort((a, b) => b.min - a.min).find(l => p >= l.min && p <= l.max + 0.0099)?.name || 'Not attained';
// How many students reached the threshold in an outcome decides its level.
function attainment(exams, attempts, dimension, { threshold = 50, levels = LEVELS } = {}) {
  const by = new Map(exams.map(x => [String(x._id), { x, questions: questionsOf(x) }])), m = new Map(), use = ready(attempts);
  for (const t of use) { const e = by.get(String(t.examid)); if (!e) continue; for (const a of answersOf(e.x, t, e.questions)) for (const o of dimension === 'bloom' ? a.bloom.map(tidy) : a.cos) { if (!a.max) continue; const k = dimension === 'bloom' ? o : `${key(e.x.programcode)}|${key(e.x.coursecode)}|${key(o)}`, row = m.get(k) || { outcome: o, ...(dimension === 'bloom' ? {} : { program: e.x.program, programcode: e.x.programcode, semester: e.x.semester, course: e.x.course, coursecode: e.x.coursecode }), people: new Map(), questions: new Set() }, who = key(t.regno) || key(t.email) || String(t._id), p = row.people.get(who) || { student: t.student, regno: t.regno, score: 0, max: 0 }; p.score += a.marks; p.max += a.max; row.people.set(who, p); row.questions.add(a.questionid || a.question); m.set(k, row); } }
  const rows = [...m.values()].map(({ people, questions, ...r }) => { const students = [...people.values()].map(p => ({ ...p, score: round(p.score), max: round(p.max), percentage: pct(p.score, p.max), reached: pct(p.score, p.max) >= threshold })).sort((a, b) => b.percentage - a.percentage), reached = students.filter(s => s.reached).length, share = pct(reached, students.length); return { ...r, questions: questions.size, count: students.length, reached, share, average: round(students.reduce((n, s) => n + s.percentage, 0) / students.length), level: levelOf(share, levels), students }; });
  return { responses: use.length, waiting: attempts.filter(t => X.toMark(t)).length, threshold, levels, rows: rows.sort((a, b) => text(a.coursecode).localeCompare(text(b.coursecode)) || (dimension === 'bloom' ? byBloom : byName)(a.outcome, b.outcome)) };
}

/* ---------- releasing results ---------- */
const yes = v => (/^(yes|y|true|1|active)$/i.test(text(v)) || text(v) === '' ? 'Yes' : /^(no|n|false|0|inactive|hidden)$/i.test(text(v)) ? 'No' : '');
function cleanRelease(b = {}) {
  // A date without a time means the whole day.
  const at = (v, time) => (text(v) ? moment(/^\d{4}-\d{2}-\d{2}$/.test(text(v)) ? `${text(v)} ${time}` : v) : null), errors = {}, value = { startdate: at(b.startdate, '00:00'), enddate: at(b.enddate, '23:59'), active: yes(b.active), remarks: text(b.remarks) };
  if (text(b.startdate) && !value.startdate) errors.startdate = 'Enter a valid date and time'; if (text(b.enddate) && !value.enddate) errors.enddate = 'Enter a valid date and time'; else if (value.startdate && value.enddate && value.enddate <= value.startdate) errors.enddate = 'The end must be after the start'; if (!value.active) errors.active = 'Use Yes or No'; if (value.remarks.length > 500) errors.remarks = 'Use at most 500 characters'; return { value, errors };
}
const releaseState = (p, now = Date.now()) => (!p ? 'Not released' : yes(p.active) !== 'Yes' ? 'Hidden' : p.startdate && new Date(p.startdate) > now ? 'Scheduled' : p.enddate && new Date(p.enddate) < now ? 'Closed' : 'Visible');

/* ---------- course groups ---------- */
const same = (x, y, fields) => fields.every(f => key(x[f]) === key(y[f])), GROUP = ['academicyear', 'regulation', 'programcode', 'semester', 'coursecode', 'facultyemail', 'groupname'];
const groupId = g => GROUP.map(f => key(g[f])).join('|');
const fits = (exam, g) => same(exam, g, ['academicyear', 'programcode', 'coursecode']) && (!text(exam.semester) || !text(g.semester) || key(exam.semester) === key(g.semester));

/* ---------- Excel ---------- */
const SAMPLE = 'This is a sample row. Enter your own data', isSample = r => /^sample/i.test(text(r.examcode));
// An exam by its code, within the exams open to this coordinator.
function findExam(r, exams) {
  if (isSample(r)) return { error: SAMPLE }; if (!text(r.academicyear)) return { error: 'Enter the academic year' }; if (!text(r.examcode)) return { error: 'Enter the exam code' };
  const l = exams.filter(x => key(x.academicyear) === key(r.academicyear) && key(x.examcode) === key(r.examcode) && (!text(r.coursecode) || key(x.coursecode) === key(r.coursecode)));
  return l.length === 1 ? { exam: l[0] } : { error: l.length ? (text(r.coursecode) ? 'Two exams of this course have this code. Change one of the codes first' : 'More than one exam has this code. Enter the course code too') : 'No exam has this code in that year, or it is not open to you' };
}
const findQuestion = (questions, v) => questions.find(q => String(q.n) === text(v).replace(/^q(uestion)?\s*/i, '').replace(/\.0+$/, ''));
function cleanMapping(r, cos) {
  const errors = {}, value = { cos: uniq(list(r.cos)).map(c => cos.find(o => key(o) === key(c)) || c), bloomlevels: uniq(list(r.bloomlevels)).map(tidy) }, bad = value.cos.filter(c => !cos.some(o => key(o) === key(c))), wrong = value.bloomlevels.filter(b => !BLOOM.includes(b));
  if (bad.length) errors.cos = `${bad.join(', ')} is not a course outcome of this course`; if (wrong.length) errors.bloomlevels = `Use ${BLOOM.join(', ')}`; return { value, errors };
}
function cleanMark(answer, v) { const n = text(v) === '' ? NaN : Number(v), max = Number(answer.maxmarks || 0); return { value: round(n), error: !Number.isFinite(n) || n < 0 ? 'Enter the marks' : n > max ? `At most ${max}` : '' }; }
module.exports = { ...X, BLOOM, NONE, LEVELS, SAMPLE, list, uniq, questionsOf, answersOf, activity, detail, outcomes, cleanLevels, levelOf, attainment, yes, cleanRelease, releaseState, GROUP, groupId, fits, isSample, findExam, findQuestion, cleanMapping, cleanMark, ready, tidy };
