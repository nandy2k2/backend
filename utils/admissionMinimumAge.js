// The Smart admission form (smartform: true) needs a date of birth, and the applicant must be at least 16 today by the date in India.
// Other admission forms do not send the flag and are not affected.
const MIN_AGE = 16;
// Returns the problem to show, or '' when the date of birth is fine.
const birthDateProblem = (body, dateofbirth, now = new Date()) => {
  if (!body?.smartform) return '';
  const dob = String(dateofbirth || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(new Date(dob).getTime())) return 'Date of birth is required. Enter it on the About you step.';
  const [year, ...rest] = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }).split('-');
  return dob > [Number(year) - MIN_AGE, ...rest].join('-') ? `Date of birth: the applicant must be at least ${MIN_AGE} years old` : '';
};
module.exports = { MIN_AGE, birthDateProblem };
