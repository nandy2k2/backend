// Diploma block of the admission forms (field type diplomapanel). Each answer has its own column on the application.
// The applicant form checks the same rules in ep3-main/src/pages/admissionSmartRules.js.
const TYPE = 'diplomapanel';
const LABELS = { diploma_program: 'Diploma program name', diploma_university: 'Diploma university', diploma_college: 'Diploma college name', diploma_year: 'Diploma year of passing', diploma_medium: 'Diploma medium', diploma_result_status: 'Diploma result status', diploma_score_type: 'Diploma score type', diploma_score: 'Diploma score' };
const COLUMNS = Object.keys(LABELS), STATUSES = ['Declared', 'Awaited'], SCORE_TYPES = ['Percentage', 'CGPA', 'Grade'];
const MEDIUMS = ['English', 'Hindi', 'Gujarati', 'Assamese', 'Bengali', 'Bodo', 'Dogri', 'Kannada', 'Kashmiri', 'Konkani', 'Maithili', 'Malayalam', 'Manipuri', 'Marathi', 'Nepali', 'Odia', 'Punjabi', 'Sanskrit', 'Santali', 'Sindhi', 'Tamil', 'Telugu', 'Urdu'];
const text = v => String(v ?? '').trim();

// Only the columns that were sent, so a page without this block never clears saved answers. No score is kept while the result is awaited.
function diplomaFields(body = {}) {
  const out = {};
  for (const k of COLUMNS) if (body[k] !== undefined) out[k] = text(body[k]).slice(0, 200);
  if (out.diploma_result_status === 'Awaited') out.diploma_score_type = out.diploma_score = '';
  return out;
}
// The first problem, or ''. An optional block may be blank, but one that is started must be complete.
function diplomaProblem(data = {}, required, now = new Date()) {
  const v = k => text(data[k]);
  if (!required && !COLUMNS.some(v)) return '';
  for (const k of COLUMNS.slice(0, 6)) if (!v(k)) return `${LABELS[k]} is missing`;
  if (!STATUSES.includes(v('diploma_result_status'))) return 'Choose Declared or Awaited for the diploma result';
  if (!MEDIUMS.includes(v('diploma_medium'))) return 'Choose the diploma medium from the list';
  const declared = v('diploma_result_status') === 'Declared', year = v('diploma_year'), last = now.getFullYear() + (declared ? 0 : 1);
  if (!/^\d{4}$/.test(year) || Number(year) < 1950 || Number(year) > last) return `Choose a diploma year of passing up to ${last}`;
  if (!declared) return '';
  const type = v('diploma_score_type'), score = v('diploma_score');
  if (!SCORE_TYPES.includes(type)) return 'Diploma score type is missing';
  if (!score) return 'Diploma score is missing';
  if (type === 'Grade') return /^(?=.*[A-Za-z])[A-Za-z0-9+\- ]{1,20}$/.test(score) ? '' : 'Enter the diploma grade, for example A+';
  const max = type === 'CGPA' ? 10 : 100;
  return /^\d{1,3}(\.\d{1,2})?$/.test(score) && Number(score) > 0 && Number(score) <= max ? '' : `Enter a diploma ${type === 'CGPA' ? 'CGPA' : 'percentage'} between 0 and ${max}`;
}
async function submittedDiplomaProblem(Field, { colid, formid }, data) {
  const field = await Field.findOne({ colid, formid, type: TYPE, isactive: { $ne: 'No' } }).select('isrequired').lean();
  return field ? diplomaProblem(data, field.isrequired === 'Yes') : '';
}
const blockTaken = (Field, { colid, formid }, type, own) => (type === TYPE ? Field.exists({ colid, formid, ...own, type: TYPE }) : null);
const TAKEN = 'This form already has the Diploma block. It can be added only once';
module.exports = { TYPE, TAKEN, COLUMNS, LABELS, MEDIUMS, diplomaFields, diplomaProblem, submittedDiplomaProblem, blockTaken };
