// Reg no rules of Enrollment, one for a program (or all programs) and an academic year (or every year).
// The next number is always one more than the highest already used by a student or lead with the same letters around it.
const { RegnoRule: Rule } = require('../Models/crm2enrollmentds'), Program = require('../Models/mprograms'), User = require('../Models/user'), { Lead } = require('../Models/crm2ds');
const { text, key, exact, fail, invalid, natural, plural } = require('./staffGuard');
const TOKENS = ['NO', 'YYYY', 'YY', 'AYS', 'PROGRAM'], REGNO = /^[A-Za-z0-9][A-Za-z0-9\-/_.]{2,39}$/, esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const yes = v => (v === undefined || v === '' || v === true || /^(yes|y|true|active)$/i.test(text(v)) ? true : v === false || /^(no|n|false|inactive)$/i.test(text(v)) ? false : null);
const scopeKey = r => `${key(r.programcode) || '*'}|${key(r.academicyear) || '*'}`;
const startYear = y => (/\d{4}/.exec(text(y)) || [''])[0];
const values = (academicyear, programcode) => { const y = startYear(academicyear); return { YYYY: y, YY: y.slice(2), AYS: y ? `${y.slice(2)}-${String((Number(y) + 1) % 100).padStart(2, '0')}` : '', PROGRAM: text(programcode).replace(/[^A-Za-z0-9]/g, '').toUpperCase() }; };
const fill = (format, v, no) => format.replace(/\{([^{}]*)\}/g, (_, k) => (k === 'NO' ? no : v[k] ?? ''));
const formatError = f => {
  const t = [...f.matchAll(/\{([^{}]*)\}/g)].map(m => m[1]), odd = t.find(k => !TOKENS.includes(k));
  if (!f) return 'Enter the format'; if (f.length > 60) return 'Use at most 60 letters'; if (odd !== undefined) return `{${odd}} is not known`;
  if (!/^[A-Za-z0-9\-/_.]*$/.test(f.replace(/\{[^{}]*\}/g, ''))) return 'Use only letters, numbers and - / _ . without spaces';
  if (t.filter(k => k === 'NO').length !== 1) return 'Add the running number {NO} once';
  return /^[-/_.]/.test(f) ? 'Start with a letter or number' : '';
};
const sample = r => { const y = r.academicyear || '2026-27', no = String(r.start || 1).padStart(r.digits, '0'); return fill(r.format, values(y, r.programcode || 'BCOM'), no); };
function check(b, programs, others, id) {
  const e = {}, v = { academicyear: text(b.academicyear), programcode: text(b.programcode), program: '', format: text(b.format), digits: Number(text(b.digits) || 4), start: Number(text(b.start) || 1), active: yes(b.active) };
  if (/^all$/i.test(v.programcode)) v.programcode = ''; if (/^all$/i.test(v.academicyear)) v.academicyear = '';
  if (v.academicyear) { const hit = programs.find(p => key(p.year) === key(v.academicyear)); if (hit) v.academicyear = text(hit.year); else e.academicyear = `${v.academicyear} has no programs in Program master`; }
  if (v.programcode) { const hit = programs.find(p => key(p.programcode) === key(v.programcode) && (!v.academicyear || key(p.year) === key(v.academicyear))); if (hit) { v.programcode = text(hit.programcode); v.program = text(hit.program || hit.name); } else e.programcode = `${v.programcode} is not in Program master${v.academicyear ? ` for ${v.academicyear}` : ''}`; } else v.program = '';
  const f = formatError(v.format); if (f) e.format = f;
  if (!Number.isInteger(v.digits) || v.digits < 1 || v.digits > 8) e.digits = 'Choose 1 to 8 digits';
  if (!Number.isInteger(v.start) || v.start < 1) e.start = 'Enter a whole number from 1'; else if (!e.digits && String(v.start).length > v.digits) e.start = `At most ${v.digits} digits`;
  if (v.active === null) e.active = 'Write Yes or No';
  if (!e.format && !e.digits && !e.start && !REGNO.test(sample(v))) e.format = 'The reg no must have 3 to 40 letters';
  v.scopekey = scopeKey(v); if (!e.programcode && !e.academicyear && others.some(o => String(o._id) !== String(id || '') && o.scopekey === v.scopekey)) e.programcode = 'A rule for this program and academic year already exists. Change that one instead.';
  return { v, e };
}
const programsOf = colid => Program.find({ colid }).select('year program name programcode').lean();
// The rule for a program: its own for the year, its own for every year, then the ones for all programs.
const pick = (rules, academicyear, programcode) => { const live = rules.filter(r => r.active), y = key(academicyear), p = key(programcode); return [`${p}|${y}`, `${p}|*`, `*|${y}`, '*|*'].map(k => live.find(r => r.scopekey === k)).find(Boolean) || null; };
const STANDARD = { format: '{PROGRAM}{YYYY}{NO}', digits: 4, start: 1, standard: true };
async function next(colid, academicyear, programcode, rules) {
  const r = pick(rules || await Rule.find({ colid, active: true }).lean(), academicyear, programcode) || STANDARD, v = values(academicyear, programcode);
  // Exactly the same number of digits, so 26001 of another series is not read as part of this one.
  const rx = new RegExp(`^${r.format.split(/(\{[^{}]*\})/).map(x => (x === '{NO}' ? `(\\d{${r.digits}})` : esc(fill(x, v, '')))).join('')}$`, 'i');
  const used = (await Promise.all([User, Lead].map(M => M.find({ colid, regno: rx }).select('regno').lean()))).flat().map(x => Number(rx.exec(text(x.regno))[1])), n = Math.max(r.start - 1, ...(used.length ? [used.reduce((a, b) => Math.max(a, b), 0)] : [])) + 1;
  if (String(n).length > r.digits) throw fail(`All numbers of ${r.digits} digits are used for this program. Increase the digits in Reg no setup.`, 409, { regno: 'All numbers are used' });
  const regno = fill(r.format, v, String(n).padStart(r.digits, '0')); if (!REGNO.test(regno)) throw fail(`The reg no ${regno} is not valid. Correct its format in Reg no setup.`, 409, { regno: 'Correct the format in Reg no setup' });
  return { regno, rule: r.standard ? 'Standard format, because this program has no rule' : `${r.programcode || 'All programs'}, ${r.academicyear || 'every year'}`, standard: !!r.standard };
}
async function taken(colid, regno, leadid) { const q = { colid, regno: exact(regno) }; return !!(await User.exists(q) || await Lead.exists({ ...q, ...(leadid ? { _id: { $ne: leadid } } : {}) })); }
async function list(colid) {
  const [rules, programs] = await Promise.all([Rule.find({ colid }).lean(), programsOf(colid)]), years = [...new Set(programs.map(p => text(p.year)).filter(Boolean))].sort(natural).reverse(), seen = new Map();
  for (const p of programs) { const k = `${key(p.programcode)}|${key(p.year)}`; if (text(p.programcode) && text(p.year) && !seen.has(k)) seen.set(k, { academicyear: text(p.year), program: text(p.program || p.name), programcode: text(p.programcode) }); }
  const rows = rules.map(r => ({ ...r, _id: String(r._id), sample: sample(r) })).sort((a, b) => natural(a.programcode, b.programcode) || natural(b.academicyear, a.academicyear)), all = [...seen.values()].sort((a, b) => natural(a.program, b.program));
  return { rows, years, programs: all, missing: all.filter(p => p.academicyear === years[0] && !pick(rules, p.academicyear, p.programcode)) };
}
async function save(actor, b = {}) {
  const colid = actor.colid, id = text(b.id), [programs, others] = await Promise.all([programsOf(colid), Rule.find({ colid }).select('scopekey').lean()]); if (id && !others.some(o => String(o._id) === id)) throw fail('This rule was deleted. Refresh the page.', 404);
  // Several programs can be given the same format at once.
  const codes = !id && Array.isArray(b.programcodes) && b.programcodes.length ? [...new Set(b.programcodes.map(text))] : [b.programcode], rows = codes.map(programcode => check({ ...b, programcode }, programs, others, id)), bad = rows.filter(r => Object.keys(r.e).length);
  if (bad.length) { if (rows.length > 1) for (const r of bad) if (r.e.programcode) r.e.programcode = `${r.v.programcode}: ${r.e.programcode}`; invalid(bad[0].e); }
  if (id) await Rule.updateOne({ _id: id, colid }, { $set: { ...rows[0].v, updatedby: actor.email } }, { runValidators: true }); else await Rule.insertMany(rows.map(r => ({ ...r.v, colid, createdby: actor.email, createdbyname: actor.name })));
  return { message: id ? 'Changes saved' : `${plural(rows.length, 'rule')} added` };
}
async function remove(colid, ids) { const r = await Rule.deleteMany({ colid, _id: { $in: ids } }); return { message: `${plural(r.deletedCount, 'rule')} deleted. Reg nos already given do not change.` }; }
async function checkRows(colid, input) {
  const [programs, others] = await Promise.all([programsOf(colid), Rule.find({ colid }).select('scopekey').lean()]), seen = new Map();
  return input.map((r, i) => { const { v, e } = check(r, programs, others), rowNumber = Number(r.rowNumber) || i + 2; let error = Object.values(e)[0] || ''; if (!error && seen.has(v.scopekey)) error = `Same program and year as row ${seen.get(v.scopekey)}`; if (!error) seen.set(v.scopekey, rowNumber); return { ...v, rowNumber, sample: error ? '' : sample(v), error }; });
}
async function upload(actor, input) {
  const out = []; for (const { error, sample: s, ...r } of await checkRows(actor.colid, input)) { let problem = error; const { rowNumber, ...v } = r; if (!problem) try { await Rule.create({ ...v, colid: actor.colid, createdby: actor.email, createdbyname: actor.name }); } catch (e) { problem = e.code === 11000 ? 'Already added' : 'Could not be saved'; } out.push({ ...v, sample: s, rowNumber, status: problem ? 'Not saved' : 'Saved', error: problem }); } return out;
}
module.exports = { TOKENS, REGNO, values, fill, formatError, sample, pick, next, taken, list, save, remove, checkRows, upload };
