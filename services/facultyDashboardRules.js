// Rules of Dashboard > Faculty dashboard 3: which classes belong to a teacher, whether attendance is taken, and what a new
// class or a mark may contain. Pure functions, no database.
const { text, key } = require('./onboardingRules');
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const KINDS = ['Theory', 'Practical', 'Tutorial', 'Clinical'], TYPES = ['Regular', 'Supplementary'];
// The date and time as the teacher sees them; classdate and classtime may hold the UTC values.
const dateOf = c => text(c.localclassdate || c.classdate), timeOf = c => text(c.localclasstime || c.classtime);
function minutes(v) {
  const m = text(v).toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/); if (!m) return null;
  let h = Number(m[1]); const n = Number(m[2] || 0); if (m[3] === 'pm' && h < 12) h += 12; if (m[3] === 'am' && h === 12) h = 0; return h > 23 || n > 59 ? null : h * 60 + n;
}
// Start and end of a class in minutes of the day. "10:00-11:00" and "10:00" with a duration are both used.
function span(c) {
  const t = timeOf(c), from = minutes(t), end = t.includes('-') ? minutes(t.split('-').slice(1).join('-')) : null; if (from === null) return null;
  return { from, to: end !== null && end > from ? end : from + (Number(c.durationminutes) || 60) };
}
// The same match as My classes: the class has no other teacher, and its course is in the teacher's workload.
const isMine = (c, scope, email) => (!text(c.facultyemail) || key(c.facultyemail) === key(email)) && scope.some(s => s.academicyear === key(c.academicyear) && s.programcode === key(c.programcode) && s.semester === key(c.semester) && s.coursecode === key(c.coursecode) && (!s.regulation || !text(c.regulation) || s.regulation === key(c.regulation)) && (!s.subject || !text(c.major) || s.subject === key(c.major)));
const clockOf = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
// others: active classes on the same day (any teacher). Clashes of the teacher, the room and the students are refused.
function cleanClass(input = {}, { course = {}, others = [], email = '', taken = false, old = null } = {}) {
  const errors = {}, value = { classdate: text(input.classdate), classtime: text(input.classtime).slice(0, 5), section: text(input.section), classgroup: text(input.classgroup), roomno: text(input.roomno), period: text(input.period), module: text(input.module), topic: text(input.topic), workcompleted: text(input.workcompleted), onlineclasslink: text(input.onlineclasslink) };
  const from = /^\d{2}:\d{2}$/.test(value.classtime) ? minutes(value.classtime) : null, n = Number(input.durationminutes);
  if (!isDate(value.classdate)) errors.classdate = 'Choose the date'; if (from === null) errors.classtime = 'Choose the start time';
  if (!Number.isInteger(n) || n < 10 || n > 480) errors.durationminutes = 'Enter 10 to 480 minutes'; else if (from !== null && from + n > 1440) errors.durationminutes = 'The class must end on the same day';
  value.durationminutes = n; value.lecturetype = KINDS.find(k => key(k) === key(input.lecturetype || 'Theory')) || ''; if (!value.lecturetype) errors.lecturetype = `Choose ${KINDS.join(', ')}`;
  if (!value.topic) errors.topic = 'Enter the topic'; for (const f of ['topic', 'module', 'workcompleted']) if (value[f].length > 2000) errors[f] = 'Use at most 2,000 characters';
  if (value.onlineclasslink) { try { if (!/^https?:$/.test(new URL(value.onlineclasslink).protocol)) throw 0; } catch { errors.onlineclasslink = 'Enter a full link that starts with https://'; } }
  value.onlineenabled = value.onlineclasslink ? 'Yes' : 'No';
  if (taken && old) for (const [f, was] of [['classdate', dateOf(old)], ['classtime', clockOf(span(old)?.from || 0)], ['section', text(old.section)], ['classgroup', text(old.classgroup)]]) if (key(value[f]) !== key(was)) errors[f] = 'Attendance is taken, so this cannot be changed';
  if (!errors.classdate && !errors.classtime && !errors.durationminutes) for (const o of others) {
    const s = span(o); if (!s || dateOf(o) !== value.classdate || s.from >= from + n || s.to <= from) continue;
    const what = `${text(o.course) || o.coursecode} from ${clockOf(s.from)} to ${clockOf(s.to)}`;
    if (key(o.facultyemail) === key(email)) { errors.classtime = `You already have ${what}`; break; }
    if (value.roomno && key(o.roomno) === key(value.roomno)) { errors.roomno = `This room is used for ${what}`; break; }
    const same = key(o.programcode) === key(course.programcode) && key(o.semester) === key(course.semester) && key(o.academicyear) === key(course.academicyear) && (!text(o.major) || !text(course.subject) || key(o.major) === key(course.subject));
    if (same && value.section && key(o.section) === key(value.section) && !(value.classgroup && text(o.classgroup) && key(o.classgroup) !== key(value.classgroup))) { errors.section = `This section has ${what}`; break; }
  }
  return { value, errors };
}
function cleanMark(input, full) {
  const raw = text(input), n = Number(raw); if (raw === '' || !Number.isFinite(n) || n < 0) return { error: 'Enter the marks' };
  if (full > 0 && n > full) return { error: `Enter at most ${full}` }; return { value: Math.round(n * 100) / 100 };
}
module.exports = { text, key, KINDS, TYPES, dateOf, timeOf, minutes, span, isMine, clockOf, cleanClass, cleanMark, isDate };
