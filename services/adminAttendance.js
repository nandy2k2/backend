// Rules of Timeslot master and Admin attendance (menu Onboarding). Every clean function returns { value, errors }.
const D = require('./onboardingDesk'), { semKey } = require('./examConductRules'), { findProgram } = require('./studentMasters'), { text, key, uniq } = D;
const TYPES = ['Theory', 'Practical', 'Experiential Learning', 'Tutorial', 'Non lecture', 'Modular Assessment', 'Synopsis', 'Dissertation'];
// These types teach a chapter, so the chapter is needed when the course has chapters.
const TAUGHT = ['Theory', 'Practical', 'Experiential Learning', 'Tutorial'];
// "9:30", "09:30 AM", "9 pm", "14.15" or an Excel time (0.5 = 12:00) as "HH:mm"; '' when it is not a time.
function clock(v) {
  const s = text(v).toLowerCase(); if (/^0?\.\d+$/.test(s)) { const m = Math.round(Number(s) * 1440); return m < 1440 ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` : ''; }
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?$/.exec(s); if (!m) return '';
  let h = Number(m[1]); const min = Number(m[2] || 0), half = (m[3] || '')[0]; if (half ? h < 1 || h > 12 : h > 23 || !m[2]) return ''; if (min > 59) return ''; if (half) h = (h % 12) + (half === 'p' ? 12 : 0); return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
const say = t => { const [h, m] = t.split(':').map(Number); return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; }, slotName = (from, to) => `${say(from)} to ${say(to)}`;
function slot(b = {}, m) {
  const e = {}, r = text(b.programcode) || text(b.program) ? findProgram(b, m) : { error: 'Choose the program' }, p = r.program || {}; if (r.error) e.program = r.error;
  const semester = m.semesters.find(s => semKey(s) === semKey(b.semester)) || ''; if (!semester) e.semester = text(b.semester) ? `"${text(b.semester)}" is not in Semester master` : 'Choose the semester';
  const from = clock(b.from), to = clock(b.to); if (!from) e.from = text(b.from) ? 'Enter the start time like 09:00 AM' : 'Enter the start time'; if (!to) e.to = text(b.to) ? 'Enter the end time like 10:00 AM' : 'Enter the end time'; else if (from && to <= from) e.to = 'The end time must be after the start time';
  return { value: { program: p.program || text(b.program), programcode: p.programcode || text(b.programcode), semester: semester || text(b.semester), from: from || text(b.from), to: to || text(b.to), timeslot: from && to ? slotName(from, to) : '', uniquekey: [p.programcode, semester, from, to].map(key).join('|') }, errors: e };
}
const one = (list, v) => list.find(x => key(x) === key(v)) || '';
// b.marks: [{ id, state }] with P (present), A (absent) or N (not in this batch). x: lists of the class; old: the record being edited.
function attendance(b = {}, x, old) {
  const e = {}, type = one(TYPES, b.type); if (!type) e.type = 'Choose the type';
  const date = D.day(b.date) || ''; if (!date) e.date = text(b.date) ? 'This is not a valid date' : 'Enter the attendance date'; else if (date > D.todayIndia()) e.date = 'The date cannot be in the future';
  const wanted = old ? old.section : text(b.section), section = old ? old.section : one(x.sections, wanted); if (!old) { if (!wanted) { if (x.sections.length) e.section = 'Choose the section'; } else if (!section) e.section = `Section ${wanted} was not found for this program and semester`; }
  const practical = type === 'Practical', batch = practical ? one(x.batches, b.batch) || (old && key(old.batch) === key(b.batch) ? old.batch : '') : ''; if (text(b.batch) && !practical) e.batch = 'A batch is only for Practical'; else if (text(b.batch) && !batch) e.batch = `Batch ${text(b.batch)} is not in Practical batch new for this program and semester`;
  const kept = old && key(old.coursecode) === key(b.coursecode) ? { course: old.course, coursecode: old.coursecode } : null, course = x.courses.find(c => key(c.coursecode) === key(b.coursecode)) || kept; if (!course) e.course = text(b.coursecode) ? `${text(b.coursecode)} is not a course of this program and semester` : 'Choose the course';
  const all = course ? x.chapters.filter(c => key(c.coursecode) === key(course.coursecode)) : [], fits = c => key(c.chapter) === key(b.chapter) && (!text(b.module) || key(c.module) === key(b.module)) && (!text(b.unit) || key(c.unit) === key(b.unit)), chapter = text(b.chapter) ? all.find(fits) || (kept && fits(old) ? old : null) : null;
  if (course) { if (text(b.chapter)) { if (!chapter) e.chapter = 'This chapter is not in Syllabus entry new for the course'; } else if (all.length && TAUGHT.includes(type)) e.chapter = 'Choose the chapter'; }
  const mail = key(b.facultyemail), f = x.faculty.get(mail) || (old && key(old.facultyemail) === mail ? { name: old.faculty, email: old.facultyemail } : null); if (!mail) e.faculty = 'Choose the faculty'; else if (!f) e.faculty = `${text(b.facultyemail)} is not a staff user`;
  const wantsSlot = text(b.timeslot), s = x.slots.find(t => key(t.timeslot) === key(wantsSlot)) || (old && key(old.timeslot) === key(wantsSlot) ? { timeslot: old.timeslot, from: old.start, to: old.end } : null); if (!wantsSlot) e.timeslot = 'Choose the time slot'; else if (!s) e.timeslot = `${wantsSlot} is not in Timeslot master for this program and semester`;
  const work = typeof b.work === 'string' ? b.work.trim() : ''; if (work.length > 2000) e.work = 'Use at most 2000 letters'; else if (/^sample/i.test(work)) e.work = 'This is the sample row. Replace it with your own data.';
  // New: every student of the section needs a mark. Edit: every student of the saved record.
  const now = x.students.filter(st => key(st.section) === key(section)), known = new Map([...now.map(st => [String(st._id), { id: String(st._id), name: text(st.name), regno: text(st.regno), rollno: text(st.rollno) }]), ...(old ? old.students.map(st => [st.id, { id: st.id, name: st.name, regno: st.regno, rollno: st.rollno }]) : [])]), must = old ? old.students.map(st => st.id) : now.map(st => String(st._id));
  const marks = new Map((Array.isArray(b.marks) ? b.marks : []).map(m => [text(m?.id), text(m?.state)])), students = [...known.values()].filter(st => ['P', 'A'].includes(marks.get(st.id))).map(st => ({ ...st, present: marks.get(st.id) === 'P' }));
  if (!e.section && (old || section || !x.sections.length)) {
    if (!known.size) e.students = 'There are no students in this section'; else if ([...marks.keys()].some(id => !known.has(id)) || must.some(id => !['P', 'A', 'N'].includes(marks.get(id)))) e.students = 'The student list has changed. Load the class again.';
    else if (!batch && [...marks.values()].includes('N')) e.students = 'A student can be left out only for a practical batch'; else if (!students.length) e.students = 'Mark at least one student';
  }
  const present = students.filter(st => st.present).length;
  return { value: { type, date, section: section || '', batch, course: text(course?.course), coursecode: text(course?.coursecode), unit: text(chapter?.unit), module: text(chapter?.module), chapter: String(chapter?.chapter || '').trim(), faculty: text(f?.name), facultyemail: text(f?.email), timeslot: s?.timeslot || '', start: s?.from || '', end: s?.to || '', work, students, total: students.length, present, absent: students.length - present }, errors: e };
}
const overlaps = (a, b) => a.date === b.date && a.start < b.end && b.start < a.end;
module.exports = { TYPES, TAUGHT, clock, slotName, slot, attendance, overlaps, semKey, uniq, text, key };
