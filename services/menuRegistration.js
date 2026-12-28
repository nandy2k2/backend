// Rules of Menu Students > Registration.
const { text, key } = require('./onboardingDesk'), { semKey } = require('./examConductRules'), F = require('./menuFees'), L = require('./ledgerFromStructure'), C = require('./feesCollection');
const GENDERS = ['Male', 'Female', 'Other'], EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/, SAMPLE = 'This is the sample row. Replace it with your own data.';
// 98765 43210, +91 98765-43210 and 09876543210 are the same mobile. '' when empty, null when it is not a mobile.
function mobile(v) { const s = text(v).replace(/[\s()-]/g, ''); if (!s) return ''; const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(s); return m ? m[1] : null; }
const startYear = v => Number((/\d{4}/.exec(text(v)) || [0])[0]);
function student(b = {}) {
  const e = {}, v = { name: text(b.name), gender: GENDERS.find(g => key(g) === key(b.gender)) || F.genderOf(b.gender), city: text(b.city), address: text(b.address), regno: text(b.regno), email: text(b.email).toLowerCase(), feecategory: text(b.feecategory), regulation: text(b.regulation) };
  if (!v.name) e.name = 'Enter the student name'; else if (/^sample\b/i.test(v.name)) e.name = SAMPLE; else if (v.name.length > 120) e.name = 'Use at most 120 letters'; else if (!/\p{L}/u.test(v.name)) e.name = 'Enter a name with letters';
  if (!v.gender) e.gender = 'Choose the gender'; if (v.city.length > 80) e.city = 'Use at most 80 letters'; if (v.address.length > 500) e.address = 'Use at most 500 letters';
  for (const [f, need] of [['phone', true], ['fathermobile'], ['mothermobile']]) { const m = mobile(b[f]); if (m === null) e[f] = 'Enter a 10 digit mobile no'; else if (!m && need) e[f] = 'Enter the student mobile no'; v[f] = m || ''; }
  if (v.regno && !/^[\w./-]{2,40}$/.test(v.regno)) e.regno = 'Use 2 to 40 letters, numbers, / . or -'; else if (/^na$/i.test(v.regno)) e.regno = 'Leave this empty to make the reg no automatically'; if (v.email && (!EMAIL.test(v.email) || v.email.length > 120)) e.email = 'Enter a valid email';
  return { value: v, errors: e };
}
const yearError = (enroll, year) => (startYear(enroll) && startYear(year) && startYear(enroll) > startYear(year) ? 'The enroll year cannot be after the A/C year' : '');
/* The fees of one class for every fee type. Fees entry (Menu Master) is used first; when it has no fees for a type, the fee configuration is used.
   entries, heads: Fees entry. config: the fee configuration rows of this class. */
function feeTypes({ semester, gender, feecategory, regulation, entries, heads, config }) {
  const names = new Map(F.QUOTAS.map(q => [key(q), q])); for (const f of config) if (L.plain(f.quota) && !names.has(key(f.quota))) names.set(key(f.quota), text(f.quota));
  return [...names.values()].map(type => {
    const own = entries.filter(e => key(e.quota) === key(type)); let p = null;
    if (own.length) p = F.plan({ student: { gender, quota: type }, semester, entries: own, heads, ledger: [], inclass: true });
    const mine = p ? [...p.create, ...p.optional] : []; if (mine.length) return { type, source: 'Fees entry', nogender: p.nogender, asks: [], fees: mine.map(f => ({ id: f.id, feeitem: f.feeshead, feetype: f.feetype, amount: f.amount, optional: f.feetype === 'Optional' })), total: F.sum(p.create.map(f => f.amount)) };
    const c = L.choose(config, { gender: key(gender) === 'other' ? '' : gender, quota: type, feecategory, regulation }, { gender: true, quota: true }), asks = new Map();
    for (const x of c.conflicts) for (const f of x.by) if (['feecategory', 'regulation'].includes(f)) asks.set(f, [...new Set(config.map(r => text(r[f])).filter(v => L.plain(v)))].sort());
    const blocked = c.conflicts.find(x => !x.by.some(f => asks.has(f)));
    return { type, source: c.fees.length || c.conflicts.length ? 'Fee configuration' : '', asks: [...asks].map(([field, options]) => ({ field, options })), problem: blocked ? `${blocked.feeitem} has more than one amount. Correct it in the fee configuration.` : '', fees: c.fees.map(f => ({ id: String(f._id), feeitem: text(f.feeeitem), feetype: text(f.feetype), amount: C.money(f.amount), optional: false })), total: F.sum(c.fees.map(f => f.amount)) };
  });
}
// The fees to put in the ledger: everything except the optional fees that were not chosen.
const chosen = (t, add) => t.fees.filter(f => !f.optional || add.includes(f.id));
const prefixOf = (enroll, code) => `${String(startYear(enroll) || new Date().getFullYear()).slice(-2)}${(text(code).toUpperCase().replace(/[^A-Z0-9]/g, '') || 'REG').slice(0, 12)}`;
module.exports = { GENDERS, SAMPLE, mobile, startYear, student, yearError, feeTypes, chosen, prefixOf, semKey };
