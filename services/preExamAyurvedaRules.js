// Pre Exam Ayurveda: pure validation and calculation rules (no database access).
const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const text = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const types = ['Paper 1', 'Paper 2', 'Paper 3', 'Paper 4', 'Practical'];
const validDay = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
const validYear = y => { const m = /^(\d{4})-(\d{2})$/.exec(String(y || '')); return !!m && (Number(m[1]) + 1) % 100 === Number(m[2]); };
const r2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();

// Exams created before exam codes existed get the same automatic code when they are read.
const examCode = e => e.examcode || `${String(e.programcode || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()}${String(e.semester || '').replace(/[^A-Za-z0-9]/g, '')}-${String(e.startdate || '').slice(2, 7).replace('-', '')}`;

function cleanExam(input) {
  const e = { examname: text(input.examname, 150), examcode: text(input.examcode, 20).toUpperCase(), academicyear: text(input.academicyear, 9), program: text(input.program, 150), programcode: text(input.programcode, 40), semester: text(input.semester, 20), startdate: text(input.startdate, 10), enddate: text(input.enddate, 10), minattendance: input.minattendance === '' || input.minattendance === undefined || input.minattendance === null ? 75 : Number(input.minattendance) };
  if (e.examname.length < 3) throw fail('Exam name must have at least 3 characters');
  if (e.examcode && !/^[A-Z0-9-]{2,20}$/.test(e.examcode)) throw fail('Exam code must be 2 to 20 letters, numbers or hyphens');
  if (!validYear(e.academicyear)) throw fail('Academic year must look like 2025-26');
  for (const [k, l] of [['program', 'Program'], ['programcode', 'Program code'], ['semester', 'Semester']]) if (!e[k]) throw fail(`${l} is required`);
  if (!validDay(e.startdate)) throw fail('Exam start date must be a valid date');
  if (!validDay(e.enddate)) throw fail('Exam end date must be a valid date');
  if (e.enddate < e.startdate) throw fail('Exam end date cannot be before the start date');
  if (!(e.minattendance >= 0 && e.minattendance <= 100)) throw fail('Minimum attendance must be between 0 and 100');
  return e;
}
// Two exams overlap when they are for the same program code, semester and academic year and their dates overlap.
const examsOverlap = (a, b) => same(a.programcode, b.programcode) && same(a.semester, b.semester) && same(a.academicyear, b.academicyear) && a.startdate <= b.enddate && b.startdate <= a.enddate;

function normTime(v) {
  const s = String(v ?? '').trim();
  if (typeof v === 'number' && v >= 0 && v < 1) { const mins = Math.round(v * 1440); return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`; }
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i.exec(s);
  if (!m) return '';
  let h = Number(m[1]); const min = Number(m[2]);
  if (m[3]) { if (h < 1 || h > 12) return ''; h = (h % 12) + (/pm/i.test(m[3]) ? 12 : 0); }
  if (h > 23 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}
function normDate(v) {
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
  const s = String(v ?? '').trim();
  if (validDay(s)) return s;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) { const d = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; return validDay(d) ? d : ''; }
  return '';
}

// courses: allowed [{course, coursecode}] for the exam. peers: other schedule rows of the same exam.
function cleanSchedule(input, exam, courses, peers) {
  const coursecode = text(input.coursecode, 40), type = text(input.type, 20), examdate = normDate(input.examdate), examtime = normTime(input.examtime);
  const course = courses.find(c => same(c.coursecode, coursecode));
  if (!coursecode) throw fail('Choose a course');
  if (!course) throw fail(`Course ${coursecode} is not a course of ${exam.programcode} semester ${exam.semester}`);
  if (!types.includes(type)) throw fail('Type must be Paper 1, Paper 2, Paper 3, Paper 4 or Practical');
  if (!examdate) throw fail('Exam date must be a valid date');
  if (examdate < exam.startdate || examdate > exam.enddate) throw fail(`Exam date must be between ${exam.startdate} and ${exam.enddate}`);
  if (!examtime) throw fail('Exam time must look like 09:30 or 2:00 PM');
  const percentage = Number(input.percentage);
  if (input.percentage === '' || input.percentage === undefined || !(percentage > 0 && percentage <= 100)) throw fail('Percentage must be more than 0 and at most 100');
  const row = { course: course.course, coursecode: course.coursecode, type, examdate, examtime, percentage: r2(percentage) };
  if (peers.some(p => same(p.coursecode, row.coursecode) && p.type === row.type)) throw fail(`${row.coursecode} ${row.type} is already scheduled in this exam`, 409, { duplicate: true });
  const clash = peers.find(p => p.examdate === row.examdate && p.examtime === row.examtime);
  if (clash) throw fail(`${clash.coursecode} ${clash.type} is already scheduled on ${row.examdate} at ${row.examtime}; students of this exam cannot sit two papers at once`, 409);
  const used = peers.filter(p => same(p.coursecode, row.coursecode)).reduce((t, p) => t + Number(p.percentage || 0), 0);
  if (r2(used + row.percentage) > 100) throw fail(`Percentages for ${row.coursecode} would total ${r2(used + row.percentage)}%; the most is 100%`, 409);
  return row;
}

function attendanceStatus(present, total, min) {
  if (!total) return { present: 0, total: 0, percent: null, status: 'No attendance' };
  const percent = r2((present / total) * 100);
  return { present, total, percent, status: percent >= min ? 'Eligible' : 'Short attendance' };
}

module.exports = { fail, text, types, validDay, validYear, same, r2, examCode, cleanExam, examsOverlap, normTime, normDate, cleanSchedule, attendanceStatus };
