// The masters behind a student's institution, program, years, regulation, semester and section.
// Used by the student form, the student Excel upload, the student profile and Section master.
const Program = require('../Models/mprograms'), Semester = require('../Models/semestermasterds'), Regulation = require('../Models/regulationmasterds');
const Institution = require('../Models/academicmasterinstitutionds'), OldInstitution = require('../Models/institutions'), Section = require('../Models/sectionmasterds'), Category = require('../Models/studentcategoryds');
const text = v => (typeof v === 'string' || typeof v === 'number' ? String(v).trim().replace(/\s+/g, ' ') : ''), key = v => text(v).toLowerCase();
const natural = (a, b) => a.localeCompare(b, undefined, { numeric: true });
const uniq = list => { const m = new Map(); for (const v of list) { const t = text(v); if (t && !/^na$/i.test(t) && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort(natural); };
const ON = { status: { $not: /^inactive$/i } };
// The same program in several academic years is one choice. If a code was renamed, only the names of its latest year are offered.
function programList(rows) {
  const m = new Map(), names = new Map(), latest = new Map();
  for (const p of [...rows].sort((a, b) => natural(text(b.year), text(a.year)))) { const v = { program: text(p.program || p.name), programcode: text(p.programcode) }, k = `${key(v.programcode)}|${key(v.program)}`; if (!v.program || !v.programcode) continue; const year = text(p.year), c = key(v.programcode); if (!latest.has(c)) latest.set(c, year); if (latest.get(c) === year && !m.has(k)) m.set(k, v); }
  for (const p of m.values()) names.set(key(p.program), (names.get(key(p.program)) || 0) + 1);
  return [...m.values()].map(p => ({ ...p, label: names.get(key(p.program)) > 1 ? `${p.program} (${p.programcode})` : p.program })).sort((a, b) => natural(a.label, b.label));
}
// The current academic year (from June) and the 4 before it are always offered, with every year in Program master. New years are written like the newest one there.
const PAST_YEARS = 4, startOf = y => (/^(\d{4})(\s*[-\/]\s*(\d{4}|\d{2}))?$/.exec(y) || [])[1];
function yearList(years, now = new Date()) {
  const own = uniq(years).reverse(), have = new Set(own.map(startOf).filter(Boolean)), like = /^\d{4}(\s*[-\/]\s*)(\d{4}|\d{2})$/.exec(own.find(y => startOf(y) && y.length > 4) || '2026-27');
  const india = new Date(now.getTime() + 330 * 60000), current = india.getUTCFullYear() - (india.getUTCMonth() < 5 ? 1 : 0), more = [];
  for (let y = current; y >= current - PAST_YEARS; y--) if (!have.has(String(y))) more.push(`${y}${like[1]}${String(y + 1).slice(-like[2].length)}`);
  return uniq([...own, ...more]).reverse();
}
async function load(colid) {
  const [programs, semesters, regulations, own, old, sections, categories] = await Promise.all([
    Program.find({ colid }).select('year program name programcode').lean(), Semester.find({ colid, ...ON }).distinct('semester'), Regulation.find({ colid, isactive: { $ne: 'No' } }).distinct('regulation'),
    Institution.find({ colid, ...ON }).distinct('institution'), OldInstitution.distinct('institutionname', { colid }), Section.find({ colid, active: 'Yes' }).select('programcode semester section').lean(), Category.find({ colid, active: 'Yes' }).distinct('category')]);
  return {
    programs: programList(programs), academicyears: yearList(programs.map(p => p.year)), semesters: uniq(semesters), regulations: uniq(regulations),
    categories: uniq(categories), institutions: uniq(own.length ? own : old), sections: sections.map(({ programcode, semester, section }) => ({ programcode, semester, section })).sort((a, b) => natural(a.programcode, b.programcode) || natural(a.semester, b.semester) || natural(a.section, b.section))
  };
}
const FIELDS = ['institution', 'program', 'programcode', 'admissionyear', 'academicyear', 'regulation', 'semester', 'section', 'category'];
const PLAIN = [['institution', 'institutions', 'Institution', 'Institution master'], ['admissionyear', 'academicyears', 'Admission year', 'the year list'], ['academicyear', 'academicyears', 'Academic year', 'the year list'], ['regulation', 'regulations', 'Regulation', 'Regulation master'], ['semester', 'semesters', 'Semester', 'Semester master'], ['category', 'categories', 'Category', 'Category master']];
const sectionsOf = (m, programcode, semester) => m.sections.filter(s => key(s.programcode) === key(programcode) && key(s.semester) === key(semester)).map(s => s.section);
function findProgram(v, m) {
  const code = key(v.programcode), name = key(v.program), found = m.programs.filter(p => (!code || key(p.programcode) === code) && (!name || key(p.program) === name || key(p.label) === name));
  if (!found.length) return { error: `Program "${[text(v.program), text(v.programcode)].filter(Boolean).join(', ')}" is not in Program master` };
  return found.length > 1 ? { error: 'More than one program matches. Choose the program and its code.' } : { program: found[0] };
}
// Values in the spelling of the master, and one message for each field that is not in its master.
// only: check these fields alone (an edit); a changed program or semester always checks the section too.
function check(input, m, only = FIELDS) {
  const v = { ...input }, errors = {}, want = new Set(only), moved = want.has('program') || want.has('programcode') || want.has('semester');
  if ((want.has('program') || want.has('programcode')) && (text(v.program) || text(v.programcode))) { const r = findProgram(v, m); if (r.error) errors.program = r.error; else Object.assign(v, { program: r.program.program, programcode: r.program.programcode }); }
  for (const [f, list, label, master] of PLAIN) if (want.has(f) && text(v[f])) { const hit = m[list].find(x => key(x) === key(v[f])); if (hit) v[f] = hit; else errors[f] = `${label} "${text(v[f])}" is not in ${master}`; }
  if ((want.has('section') || moved) && !errors.program && !errors.semester && text(v.section)) { const hit = sectionsOf(m, v.programcode, v.semester).find(x => key(x) === key(v.section)); if (hit) v.section = hit; else errors.section = `Section "${text(v.section)}" is not in Section master for ${text(v.programcode)}, semester ${text(v.semester)}`; }
  return { value: v, errors };
}
module.exports = { load, check, findProgram, sectionsOf, programList, yearList, FIELDS, text, key, natural, uniq };
