// Rules of Academic coordinator dashboard 2 > Electives. Only approved enrolments count as assigned.
const { text, key, plural } = require('./staffGuard'), { semKey } = require('./examConductRules');
const MAX = 20, STATUS = ['Active', 'Inactive'], approved = e => /^approved$/i.test(text(e.status)), waiting = e => /^(applied|submitted)$/i.test(text(e.status));
const classKey = r => `${key(r.programcode)}|${semKey(r.semester)}`, validYear = v => { const m = /^(\d{4})-(\d{2})$/.exec(text(v)); return !!m && (Number(m[1]) + 1) % 100 === Number(m[2]); };
// Older enrolments have no kind: a code of the course map is programwise, a code of the open electives is open.
const kindOf = (e, mapped, open) => e.electivekind || (!mapped.has(key(e.coursecode)) && open.has(key(e.coursecode)) ? 'Open' : 'Programwise');
const whole = (v, min, max) => { const t = text(v); return /^\d{1,7}$/.test(t) && Number(t) >= min && Number(t) <= max ? Number(t) : NaN; };
function limitError(v) { return Number.isNaN(whole(v, 1, MAX)) ? `Enter a whole number from 1 to ${MAX}` : ''; }

// Why a student cannot take an elective, or ''. mine: the enrolments of the student in this class and kind. replacing: the one given up.
function refusal({ student, elective, mine, limit, taken, earlier, replacing }) {
  if (!student) return 'This student is not in the class'; if (!text(student.regno)) return 'The student has no reg no';
  if (!elective) return 'This elective is not offered to the class'; if (elective.closed) return `${elective.course} is not open for assignment`;
  const have = mine.filter(e => approved(e) && String(e._id) !== String(replacing || ''));
  if (mine.some(e => approved(e) && key(e.coursecode) === key(elective.coursecode))) return `Already has ${elective.course}`;
  if (!limit) return 'Enter the number of electives for this class first';
  if (have.length >= limit) return `Already has ${have.length} of ${plural(limit, 'elective')}`;
  if (elective.seats > 0 && taken >= elective.seats) return `All ${elective.seats} seats of ${elective.course} are taken`;
  if (earlier) return `Already took ${elective.course} in semester ${earlier}`;
  return '';
}
function cleanOpen(input = {}) {
  const v = { academicyear: text(input.academicyear), course: text(input.course), coursecode: text(input.coursecode), description: text(input.description), status: STATUS.find(s => key(s) === key(input.status)) || (text(input.status) ? '' : 'Active') }, e = {};
  if (!v.academicyear) e.academicyear = 'Choose the academic year'; else if (!validYear(v.academicyear)) e.academicyear = 'Write the year like 2026-27';
  if (!v.course) e.course = 'Enter the course'; else if (v.course.length > 200) e.course = 'Use at most 200 letters';
  if (!v.coursecode) e.coursecode = 'Enter the course code'; else if (v.coursecode.length > 50) e.coursecode = 'Use at most 50 letters'; else if (/^sample/i.test(v.coursecode)) e.coursecode = 'This is the sample row. Enter the real code';
  if (v.description.length > 2000) e.description = 'Use at most 2,000 letters'; if (!v.status) e.status = 'Use Active or Inactive';
  for (const [f, max, l] of [['credits', 50, 'credits'], ['seats', 100000, 'seats']]) { if (!text(input[f])) continue; const n = f === 'credits' && /^\d{1,2}(\.\d{1,2})?$/.test(text(input[f])) && Number(text(input[f])) <= max ? Number(text(input[f])) : whole(input[f], f === 'seats' ? 1 : 0, max); if (Number.isNaN(n)) e[f] = f === 'seats' ? 'Enter a whole number from 1, or leave it empty for no limit' : `Enter the ${l} as a number up to ${max}`; else v[f] = n; }
  return { value: v, errors: e };
}
module.exports = { MAX, approved, waiting, classKey, semKey, kindOf, validYear, whole, limitError, refusal, cleanOpen };
