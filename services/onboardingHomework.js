// Rules of Homework assign, Check homework, Question paper entry and Question bank entry. Every function returns { value, errors }.
const crypto = require('crypto'), { text, key, uniq, day, dayOf, todayIndia } = require('./onboardingDesk');
const EXAMS = ['Internal exam', 'University exam'], MARKS = [1, 2, 3, 4, 5, 7, 10, 15].map(n => `${n} mark${n === 1 ? '' : 's'}`), LONG = 5000, REMARK = 1000, FILES = 5, FILE_LIMIT = 15 * 1024 * 1024;
const long = v => (typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '');
const dateOf = (e, field, v, label) => { const d = day(v); if (!d) e[field] = d === null ? `${label} is not a valid date` : `Enter the ${label.toLowerCase()}`; return d || ''; };
const taskError = v => (!v ? 'Enter the homework' : v.length > LONG ? 'Use at most 5,000 letters' : '');
// The same homework cannot be given twice to a student for a course on one date.
const taskKey = (studentid, coursecode, assigndate, homework) => [studentid, key(coursecode), assigndate, crypto.createHash('sha1').update(key(homework.replace(/\s+/g, ' '))).digest('hex')].join('|');
const courseOf = (e, b, courses) => { const c = courses.find(x => key(x.coursecode) === key(b.coursecode)); if (!c) e.course = text(b.coursecode) ? `${text(b.coursecode)} is not a course of this program and semester` : 'Choose the course'; return { course: text(c?.course), coursecode: text(c?.coursecode) }; };
// ctx: { courses, students } of the class. rows: { id, homework } of the selected students. Row errors are named `<id>.homework`.
function homework(b = {}, ctx) {
  const e = {}, value = { ...courseOf(e, b, ctx.courses), assigndate: dateOf(e, 'assigndate', b.assigndate, 'Assignment date'), duedate: dateOf(e, 'duedate', b.duedate, 'Due date'), homework: long(b.homework).slice(0, LONG) };
  if (!e.assigndate && !e.duedate) { if (value.duedate < value.assigndate) e.duedate = 'Due date must not be before the assignment date'; else if (value.duedate < todayIndia()) e.duedate = 'Due date must not be in the past'; }
  const byId = new Map(ctx.students.map(s => [String(s._id), s])), rows = Array.isArray(b.rows) ? b.rows : [], seen = new Set(), students = [];
  if (!rows.length) e.rows = 'Select at least one student'; else if (rows.length > 1000) e.rows = 'Select at most 1,000 students';
  else for (const r of rows) { const id = text(r?.id), s = byId.get(id), task = long(r?.homework), bad = taskError(task); if (!s) { e.rows = 'A selected student is no longer in this class. Refresh the page.'; continue; } if (seen.has(id)) { e.rows = `${text(s.name)} is selected twice`; continue; } seen.add(id); if (bad) e[`${id}.homework`] = bad; students.push({ studentid: id, student: text(s.name), regno: text(s.regno), rollno: text(s.rollno), section: text(s.section), homework: task, uniquekey: taskKey(id, value.coursecode, value.assigndate, task) }); }
  return { value, students, errors: e };
}
// kind: { field, list, label } of the question paper or question bank page.
function entry(b = {}, ctx, kind) {
  const e = {}, value = { ...courseOf(e, b, ctx.courses), submissiondate: dateOf(e, 'submissiondate', b.submissiondate, 'Submission date'), note: long(b.note) };
  if (value.submissiondate > todayIndia()) e.submissiondate = 'Submission date cannot be in the future'; if (value.note.length > REMARK) e.note = 'Use at most 1,000 letters';
  const plain = v => key(v).replace(/s$/, ''), type = kind.list.find(t => plain(t) === plain(b[kind.field]) || (/^\d+$/.test(text(b[kind.field])) && t.split(' ')[0] === text(b[kind.field]))) || ''; if (!type) e[kind.field] = `Choose the ${kind.label}`; value[kind.field] = type;
  return { value, errors: e };
}
// Late means after the last day of the homework, so a longer due date also corrects old submissions.
const statusOf = (r, duedate, today = todayIndia()) => (r.submittedat ? (dayOf(r.submittedat) > duedate ? 'Late' : 'Submitted') : duedate < today ? 'Overdue' : 'Pending');
const open = r => !r.submittedat || !r.remark || !!r.resubmit;
const fileView = f => ({ _id: String(f._id), filename: f.filename, mime: f.mime, size: f.size });
module.exports = { EXAMS, MARKS, LONG, REMARK, FILES, FILE_LIMIT, long, text, key, uniq, homework, entry, taskError, taskKey, statusOf, open, fileView };
