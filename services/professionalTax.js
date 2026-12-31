// Payroll dashboard 2: professional tax. The slab, the amount for a month and the settings. No database access here.
const R = require('./payrollRules');
const { text, key, round, num, sum } = R;
const isPt = v => /prof(ession(al)?)? ?tax|\bp ?tax\b|^pt$/.test(key(v).replace(/[._]/g, ''));
const ITEM = 'Professional tax', GROUP = 'Statutory deductions', YEAR_MAX = 2500; // Article 276: no state can take more in a year.
const row = (from, amount, special = '', who = 'All') => ({ from, amount, special, who });
// Starting points only. States change these, so every row can be edited and the screen asks to check them.
const STATES = [
  { name: 'Maharashtra', month: '02', day: 31, slabs: [row(7501, 175, '', 'Men'), row(10001, 200, 300, 'Men'), row(25001, 200, 300, 'Women')] },
  { name: 'Karnataka', month: '02', day: 20, slabs: [row(25000, 200, 300)] },
  { name: 'Gujarat', month: '', day: 15, slabs: [row(12000, 200)] },
  { name: 'West Bengal', month: '', day: 21, slabs: [row(10001, 110), row(15001, 130), row(25001, 150), row(40001, 200)] },
  { name: 'Andhra Pradesh', month: '', day: 10, slabs: [row(15001, 150), row(20001, 200)] },
  { name: 'Telangana', month: '', day: 10, slabs: [row(15001, 150), row(20001, 200)] },
  { name: 'Madhya Pradesh', month: '03', day: 10, slabs: [row(18751, 125), row(25001, 167, 163), row(33334, 208, 212)] }
];
// Slab: worked out from the earnings of the month. Typed: the amount in the salary structure, or typed as a deduction, is used.
const DEFAULTS = { pt: false, ptmode: 'Slab', ptstate: '', ptnumber: '', ptmonth: '', ptday: 15, ptslabs: [] };
const pickSettings = s => Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, s?.[k] ?? DEFAULTS[k]]));
const isOn = s => !!s?.pt, bySlab = s => isOn(s) && s.ptmode !== 'Typed';
const sexOf = v => (/^(f|w)/i.test(text(v)) ? 'Women' : /^m/i.test(text(v)) ? 'Men' : '');
function cleanSettings(b) {
  const e = {}, v = { pt: b?.pt === true, ptmode: b?.ptmode === 'Typed' ? 'Typed' : 'Slab', ptstate: text(b?.ptstate).slice(0, 60), ptnumber: text(b?.ptnumber).toUpperCase().slice(0, 40), ptmonth: /^(0[1-9]|1[0-2])$/.test(text(b?.ptmonth)) ? text(b.ptmonth) : '', ptday: num(b?.ptday) }, seen = new Set();
  if (!(Number.isInteger(v.ptday) && v.ptday >= 1 && v.ptday <= 31)) e.ptday = 'Enter a day from 1 to 31';
  if (v.pt && !v.ptstate) e.ptstate = 'Choose or type the state';
  const rows = Array.isArray(b?.ptslabs) ? b.ptslabs : []; if (rows.length > 30) e.ptslabs = 'Add at most 30 slabs'; if (v.pt && v.ptmode === 'Slab' && !rows.length) e.ptslabs = 'Add at least one slab';
  v.ptslabs = rows.slice(0, 30).map((r, i) => {
    const from = num(r?.from), amount = num(r?.amount), own = v.ptmonth && text(r?.special) !== '', special = own ? num(r.special) : '', who = ['Men', 'Women'].includes(r?.who) ? r.who : 'All', at = (f, m) => { e[`${i}.${f}`] = e[`${i}.${f}`] || m; };
    if (!(from >= 0 && from <= 99999999)) at('from', 'Enter the monthly earnings'); else for (const w of who === 'All' ? ['Men', 'Women'] : [who]) { if (seen.has(`${w}|${from}`)) at('from', 'Another slab starts here for the same people'); seen.add(`${w}|${from}`); }
    if (!(amount >= 0 && amount <= YEAR_MAX)) at('amount', `Enter 0 to ${YEAR_MAX}`); if (own && !(special >= 0 && special <= YEAR_MAX)) at('special', `Enter 0 to ${YEAR_MAX}`);
    if (amount * 11 + (own ? special : amount) > YEAR_MAX) at('amount', `More than ${YEAR_MAX} in a year`);
    return { from: round(from || 0), amount: round(amount || 0), special: own ? round(special || 0) : '', who };
  }).sort((x, y) => x.who.localeCompare(y.who) || x.from - y.from);
  return { value: v, errors: e };
}
// When men and women have different slabs and the gender is not known, the slab of men is used and the screen says so.
const split = s => (s?.ptslabs || []).some(r => r.who !== 'All');
function amountFor(wage, s, { gender, exempt, period } = {}) {
  if (!bySlab(s) || exempt || !(wage > 0)) return 0; const who = sexOf(gender) || 'Men', n = Math.ceil(round(wage));
  const slab = (s.ptslabs || []).filter(r => (r.who === 'All' || r.who === who) && r.from <= n).sort((x, y) => y.from - x.from)[0]; if (!slab) return 0;
  return s.ptmonth && String(period || '').slice(5) === s.ptmonth && slab.special !== '' && slab.special !== undefined ? slab.special : slab.amount;
}
const isCut = c => c.type === 'Deduction' && isPt(c.item), typedIn = list => sum(list.filter(isCut), c => c.amount);
const wageOf = list => sum(list.filter(c => c.type === 'Earning' && c.group !== 'Reimbursements'), c => c.amount);
// A salary structure as it will be deducted in a usual month: a typed amount gives way to the slab.
function withPt(list, s, who) { if (!bySlab(s)) return list; const rest = list.filter(c => !isCut(c)), amount = amountFor(wageOf(rest), s, who); return amount > 0 ? [...rest, { item: ITEM, type: 'Deduction', group: GROUP, percent: 0, amount, auto: true }] : rest; }
const dueDate = (nextMonth, s) => { const p = R.periodOf(nextMonth); return `${nextMonth}-${String(Math.min(p.days, Number(s?.ptday) || 15)).padStart(2, '0')}`; };
module.exports = { ITEM, GROUP, STATES, DEFAULTS, YEAR_MAX, isPt, isOn, bySlab, sexOf, split, pickSettings, cleanSettings, amountFor, typedIn, withPt, dueDate };
