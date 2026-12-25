// Programwise form 2c: the fee of a remedial (supplementary) course is the Supplementary fee in Exam fees for the SELECTED exam
// code and the course code. Semester is never considered, nor the exam where the student failed. The exam name and course name
// choose between entries, but a name that is only written differently never hides the fee: the codes identify the exam and course.
const Fee = require('../Models/conductexamfeeds');
const text = value => String(value ?? '').trim(), key = value => text(value).replace(/\s+/g, ' ').toLowerCase(), same = (a, b) => key(a) === key(b);
const GAP = '[\\s\u00a0\u200b\\-_./]*', code = value => text(value).replace(/[\s\u00a0\u200b\-_./]+/g, '').toLowerCase();
const loose = value => new RegExp(`^${GAP}${[...code(value)].map(c => c.replace(/[^\p{L}\p{N}]/u, '\\$&')).join(GAP)}${GAP}$`, 'i');
// Every entry of these course codes, whatever its exam, year or status, so a missing fee can say where the entry is.
const rowsFor = ({ colid, coursecodes = [] }) => {
  const codes = [...new Map(coursecodes.filter(code).map(c => [code(c), c])).values()];
  return codes.length ? Fee.find({ colid, coursecode: { $in: codes.map(loose) } }).select('academicyear exam examcode programcode semester course coursecode supplementaryfee status').lean() : Promise.resolve([]);
};
const none = feenote => ({ fee: 0, feenote });

function pick(rows, { academicyear, examcode, exam, course, coursecode, programcode }) {
  const coded = code(coursecode) ? rows.filter(row => code(row.coursecode) === code(coursecode)) : [];
  if (!coded.length) return none(`Exam fees has no entry for course code ${text(coursecode)}`);
  const inExam = coded.filter(row => code(row.examcode) === code(examcode) && code(row.academicyear) === code(academicyear));
  if (!inExam.length) {
    const places = [...new Set(coded.map(row => `${text(row.examcode)} (${text(row.academicyear)})`))];
    return none(`Exam fees has this course only for exam code ${places.slice(0, 3).join(', ')}${places.length > 3 ? ' and others' : ''}, not for ${text(examcode)} (${text(academicyear)})`);
  }
  const active = inExam.filter(row => !same(row.status, 'Inactive'));
  if (!active.length) return none('The entry in Exam fees of the selected exam is Inactive');
  let list = active.filter(row => Number(row.supplementaryfee) > 0);
  if (!list.length) return none('The Supplementary fee is 0 in Exam fees of the selected exam');
  // The closest entries win: same spelling of the code, then course name, exam name and the student's program.
  for (const close of [row => same(row.coursecode, coursecode), row => same(row.course, course), row => same(row.exam, exam), row => same(row.programcode, programcode)]) {
    const best = list.filter(close); if (best.length) list = best;
  }
  const fees = [...new Set(list.map(row => Number(row.supplementaryfee)))];
  return fees.length === 1 ? { fee: fees[0], feenote: '' } : none('Exam fees has different supplementary fees for this course in the selected exam');
}
module.exports = { rowsFor, pick };
