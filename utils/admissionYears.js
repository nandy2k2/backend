// Academic years an application form offers on its first step, set in the form builder (CRM 2 Form setup).
// One of them is the default. A form without years offers only FALLBACK_YEAR.
const FALLBACK_YEAR = '2027-28', MAX_YEARS = 10;
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const fail = message => Object.assign(new Error(message), { status: 400 });
// 2027-28 or 2027-2028: the second part must be the next year.
const isYear = v => { const m = /^(20\d{2})-(\d{2}|\d{4})$/.exec(text(v)); if (!m) return false; const next = String(Number(m[1]) + 1); return m[2] === (m[2].length === 2 ? next.slice(2) : next); };
// 2027-28 and 2027-2028 are the same year.
const key = v => (isYear(v) ? text(v).slice(0, 4) : text(v).toLowerCase());

// known: years already in Program master, accepted as they are written there.
function cleanYears(list, chosen, known = []) {
  if (!Array.isArray(list)) throw fail('Academic years must be a list');
  const years = [], seen = new Set();
  for (const raw of list) {
    const year = text(raw); if (!year) continue;
    if (!isYear(year) && !known.includes(year)) throw fail(`"${year.slice(0, 30)}" is not an academic year. Write it like 2027-28.`);
    if (seen.has(key(year))) throw fail(`Academic year ${year} is added twice`);
    seen.add(key(year)); years.push(year);
  }
  if (years.length > MAX_YEARS) throw fail(`A form can have at most ${MAX_YEARS} academic years`);
  const first = text(chosen);
  if (first && !years.includes(first)) throw fail(`The default academic year ${first} is not in the list of years`);
  return { academicyears: years.sort(), defaultacademicyear: years.length ? first || years[0] : '' };
}
function yearsOf(form) {
  const years = (form?.academicyears || []).map(text).filter(Boolean);
  if (!years.length) return { years: [FALLBACK_YEAR], defaultyear: FALLBACK_YEAR };
  return { years, defaultyear: years.includes(form.defaultacademicyear) ? form.defaultacademicyear : years[0] };
}
async function yearProblem(Form, { colid, formid, academicyear }) {
  const { years } = yearsOf(await Form.findOne({ colid, formid: text(formid) || 'default' }).select('academicyears defaultacademicyear').lean());
  return years.includes(text(academicyear)) ? '' : `Applications for ${text(academicyear) || 'this academic year'} are not open on this form. Choose ${years.join(' or ')} in the first step.`;
}
module.exports = { FALLBACK_YEAR, MAX_YEARS, isYear, cleanYears, yearsOf, yearProblem };
