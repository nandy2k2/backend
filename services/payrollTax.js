// Payroll dashboard 2: income tax (old and new regime), PF, ESI, professional tax and the filing documents. No database access here.
const R = require('./payrollRules'), P = require('./professionalTax');
const { text, key, round, num, sum } = R;
const rupee = n => Math.round(round(n)), up = n => Math.ceil(Number((Number(n) || 0).toFixed(4)));

/* ---------- what a salary item is ---------- */
const name = v => key(v).replace(/[._]/g, '');
const isTds = v => /\btds\b|income ?tax/.test(name(v));
const isEsi = v => /\besic?\b|employees?'? state insurance/.test(name(v)) && !/employer/.test(name(v));
const isPf = v => /\be?pf\b|provident fund/.test(name(v)) && !/vpf|voluntary|loan|advance|employer|arrear/.test(name(v));
const { isPt } = P;
const isHra = v => /\bhra\b|house rent/.test(name(v));
const isDa = v => /dearness|^da\b|retaining/.test(name(v));
const kindOf = v => (isTds(v) ? 'TDS' : isEsi(v) ? 'ESI' : isPf(v) ? 'PF' : isPt(v) ? 'PT' : '');

/* ---------- settings ---------- */
const CITIES = ['Mumbai', 'Delhi', 'Kolkata', 'Chennai', 'Bengaluru', 'Hyderabad', 'Pune', 'Ahmedabad'];
const DEFAULTS = {
  ready: false, tds: true, pf: true, esi: true,
  tan: '', pan: '', deductor: '', responsible: '', responsiblepan: '', responsibledesignation: '', deductortype: '1002', pfcode: '', esicode: '',
  pfceilings: [{ from: '2014-09-01', amount: 15000 }, { from: '2026-09-17', amount: 25000 }], pfrate: 12, epsrate: 8.33, edlirate: 0.5, adminrate: 0.5, adminmin: 500, pfbasis: 'Ceiling', halfrule: true,
  esiceiling: 21000, esidisabled: 25000, esirate: 0.75, esiemployer: 3.25, esidaily: 176, esiwages: 'All',
  cities: CITIES, declareopen: true, declareuntil: '', prooffrom: '01', ...P.DEFAULTS
};
const PAN = /^[A-Z]{3}[ABCFGHLJPTK][A-Z]\d{4}[A-Z]$/, TAN = /^[A-Z]{4}\d{5}[A-Z]$/;
function cleanSettings(b) {
  const v = { ready: true }, e = {}, yes = k => b?.[k] === true || /^yes$/i.test(text(b?.[k])), upper = k => text(b?.[k]).replace(/\s/g, '').toUpperCase(), rate = (k, max, label) => { v[k] = round(num(b?.[k])); if (!(num(b?.[k]) >= 0 && num(b?.[k]) <= max)) e[k] = `${label}: enter 0 to ${max}`; };
  for (const k of ['tds', 'pf', 'esi', 'halfrule', 'declareopen']) v[k] = yes(k);
  for (const k of ['deductor', 'responsible', 'responsibledesignation', 'pfcode', 'esicode']) v[k] = text(b?.[k]).slice(0, 120);
  v.tan = upper('tan'); v.pan = upper('pan'); v.responsiblepan = upper('responsiblepan'); v.deductortype = ['1001', '1002', '1003'].includes(text(b?.deductortype)) ? text(b.deductortype) : '1002';
  if (v.tan && !TAN.test(v.tan)) e.tan = 'TAN has 10 characters, like PNEA12345B'; if (v.pan && !PAN.test(v.pan)) e.pan = 'PAN has 10 characters, like AAATA1234C'; if (v.responsiblepan && !PAN.test(v.responsiblepan)) e.responsiblepan = 'PAN has 10 characters, like ABCPA1234C';
  if (v.esicode && !/^\d{17}$/.test(v.esicode.replace(/\D/g, ''))) e.esicode = 'The ESI employer code has 17 digits';
  rate('pfrate', 20, 'PF rate'); rate('epsrate', 12, 'Pension rate'); rate('edlirate', 5, 'EDLI rate'); rate('adminrate', 5, 'Admin charge'); rate('adminmin', 10000, 'Minimum admin charge'); rate('esirate', 10, 'ESI employee rate'); rate('esiemployer', 10, 'ESI employer rate'); rate('esiceiling', 1000000, 'ESI limit'); rate('esidisabled', 1000000, 'ESI limit'); rate('esidaily', 10000, 'Daily wage');
  if (!e.epsrate && !e.pfrate && v.epsrate > v.pfrate) e.epsrate = 'The pension rate cannot be more than the PF rate';
  v.pfbasis = b?.pfbasis === 'Full' ? 'Full' : 'Ceiling'; v.esiwages = b?.esiwages === 'PF' ? 'PF' : 'All';
  const seen = new Set(); v.pfceilings = (Array.isArray(b?.pfceilings) ? b.pfceilings : []).slice(0, 20).map((r, i) => { const from = R.dayOf(r?.from), amount = num(r?.amount); if (!from) e[`ceiling.${i}.from`] = 'Enter the date'; else if (seen.has(from)) e[`ceiling.${i}.from`] = 'This date is already used'; seen.add(from); if (!(amount > 0 && amount <= 1000000)) e[`ceiling.${i}.amount`] = 'Enter the limit'; return { from, amount: round(amount || 0) }; }).sort((x, y) => x.from.localeCompare(y.from));
  if (!v.pfceilings.length) e.pfceilings = 'Add the PF wage limit';
  v.cities = [...new Set((Array.isArray(b?.cities) ? b.cities : []).map(c => text(c).slice(0, 60)).filter(Boolean))].slice(0, 40);
  v.declareuntil = text(b?.declareuntil) ? R.dayOf(b.declareuntil) : ''; if (text(b?.declareuntil) && !v.declareuntil) e.declareuntil = 'Enter a valid date';
  v.prooffrom = /^(0[1-9]|1[0-2])$/.test(text(b?.prooffrom)) ? text(b.prooffrom) : '01';
  return { value: v, errors: e };
}

/* ---------- tax year ---------- */
const taxYearOf = period => { const [y, m] = period.split('-').map(Number), s = m >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
const yearOk = v => { const m = text(v).match(/^(20\d{2})-(\d{2})$/); return !!m && Number(m[2]) === (Number(m[1]) + 1) % 100; };
const monthsOf = ty => { const s = Number(ty.slice(0, 4)); return Array.from({ length: 12 }, (_, i) => `${i < 9 ? s : s + 1}-${String((i + 3) % 12 + 1).padStart(2, '0')}`); };
const quarterOf = p => ({ 4: 1, 5: 1, 6: 1, 7: 2, 8: 2, 9: 2, 10: 3, 11: 3, 12: 3 }[Number(p.slice(5))] || 4);
const quarterMonths = (ty, q) => monthsOf(ty).slice((q - 1) * 3, q * 3);
const nextMonth = p => { const [y, m] = p.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const depositDue = (kind, p, s) => (kind === 'PT' ? P.dueDate(nextMonth(p), s) : kind === 'TDS' ? (p.endsWith('-03') ? `${p.slice(0, 4)}-04-30` : `${nextMonth(p)}-07`) : `${nextMonth(p)}-15`);
const returnDue = (ty, q) => { const s = Number(ty.slice(0, 4)); return [`${s}-07-31`, `${s}-10-31`, `${s + 1}-01-31`, `${s + 1}-05-31`][q - 1]; };
// The Income-tax Act 2025 and its new form numbers apply from tax year 2026-27.
const forms = ty => (Number(ty.slice(0, 4)) >= 2026 ? { statement: 'Form 138', old: '24Q', certificate: 'Form 130', oldcertificate: 'Form 16', claim: 'Form 124', oldclaim: '12BB', section: '392' } : { statement: 'Form 24Q', old: '', certificate: 'Form 16', oldcertificate: '', claim: 'Form 12BB', oldclaim: '', section: '192' });

/* ---------- income tax ---------- */
// Slabs are the same for 2025-26 and 2026-27. A later year uses the last known rates and the screens say so.
const FIRST_YEAR = '2025-26', LAST_YEAR = '2026-27', L = 100000;
const slabTax = (n, slabs) => slabs.reduce((t, [from, rate], i) => { const to = slabs[i + 1]?.[0] ?? Infinity; return n > from ? t + (Math.min(n, to) - from) * rate / 100 : t; }, 0);
const NEW = [[0, 0], [4 * L, 5], [8 * L, 10], [12 * L, 15], [16 * L, 20], [20 * L, 25], [24 * L, 30]];
const oldSlabs = age => (age >= 80 ? [[0, 0], [5 * L, 20], [10 * L, 30]] : [[0, 0], [age >= 60 ? 3 * L : 2.5 * L, 5], [5 * L, 20], [10 * L, 30]]);
const BANDS = [[50 * L, 10], [100 * L, 15], [200 * L, 25], [500 * L, 37]];
function taxOn(income, regime, age = 0) {
  const n = Math.round(Math.max(0, income) / 10) * 10, isNew = regime === 'New', slabs = isNew ? NEW : oldSlabs(age), slab = slabTax(n, slabs); let rebate = 0;
  if (isNew) { if (n <= 12 * L) rebate = Math.min(slab, 60000); else rebate = Math.max(0, slab - (n - 12 * L)); } else if (n <= 5 * L) rebate = Math.min(slab, 12500);
  const base = slab - rebate, rate = x => (isNew ? Math.min(25, x) : x), at = BANDS.filter(([from]) => n > from); let surcharge = 0;
  if (at.length) {
    // Marginal relief: crossing a limit never costs more than the income above that limit.
    const [from, r] = at[at.length - 1], before = at.length > 1 ? rate(at[at.length - 2][1]) : 0, edge = slabTax(from, slabs); surcharge = base * rate(r) / 100;
    surcharge = Math.max(0, Math.min(surcharge, edge * (1 + before / 100) + (n - from) - base));
  }
  const cess = (base + surcharge) * 0.04; return { taxable: n, slab: round(slab), rebate: round(rebate), surcharge: round(surcharge), cess: round(cess), total: Math.round((base + surcharge + cess) / 10) * 10 };
}
// The same slabs one by one, for the working shown on screen and in print.
function slabParts(income, regime, age = 0) {
  const n = Math.round(Math.max(0, income) / 10) * 10, slabs = regime === 'New' ? NEW : oldSlabs(age);
  return slabs.map(([from, rate], i) => { const to = slabs[i + 1]?.[0] ?? null, part = Math.max(0, Math.min(n, to ?? Infinity) - from); return { from, to, rate, income: round(part), tax: round(part * rate / 100) }; }).filter(x => x.income > 0);
}
// Claims allowed only in the old regime. max is the most that can be allowed; 0 means no fixed limit.
const CLAIMS = [
  { key: 'c80', label: '80C: LIC, PPF, ELSS, tuition fees, home loan principal', note: 'Now section 123. Your own PF from salary is added by itself.', max: 150000 },
  { key: 'nps', label: 'NPS, own contribution (80CCD 1B)', note: 'Over and above 80C', max: 50000 },
  { key: 'health', label: 'Health insurance: self, spouse and children (80D)', note: 'Now section 126. Up to 25,000, or 50,000 if a senior citizen is insured', max: 25000, senior: 'healthsenior', seniormax: 50000 },
  { key: 'parents', label: 'Health insurance: parents (80D)', note: 'Up to 25,000, or 50,000 if a parent is a senior citizen', max: 25000, senior: 'parentssenior', seniormax: 50000 },
  { key: 'eduloan', label: 'Interest on education loan (80E)', note: 'Interest only, not the principal', max: 0 },
  { key: 'homeloan', label: 'Interest on home loan, own house', note: 'Lender name and PAN are needed', max: 200000 },
  { key: 'dependant', label: 'Dependant with disability (80DD)', note: '75,000, or 1,25,000 for severe disability', max: 75000, senior: 'dependantsevere', seniormax: 125000 },
  { key: 'self', label: 'Own disability (80U)', note: '75,000, or 1,25,000 for severe disability', max: 75000, senior: 'selfsevere', seniormax: 125000 },
  { key: 'lta', label: 'Leave travel allowance (LTA)', note: 'Travel fare in India, and only if LTA is part of your salary', max: 0 }
];
const capOf = (c, d) => (c.senior && d?.[c.senior] ? c.seniormax : c.max);
const AMOUNT = 99999999;
function cleanDeclaration(b, ty) {
  const e = {}, v = { regime: b?.regime === 'Old' ? 'Old' : 'New', claims: {}, flags: {}, rents: [], lender: text(b?.lender).slice(0, 120), lenderpan: text(b?.lenderpan).replace(/\s/g, '').toUpperCase(), previous: {}, otherincome: 0 }, money = (x, k) => { if (text(x) === '') return 0; const n = num(x); if (!(n >= 0 && n <= AMOUNT)) { e[k] = 'Enter an amount of 0 or more'; return 0; } return round(n); };
  if (!['Old', 'New'].includes(b?.regime)) e.regime = 'Choose the tax regime';
  for (const c of CLAIMS) { v.claims[c.key] = money(b?.claims?.[c.key], `claims.${c.key}`); if (c.senior) v.flags[c.senior] = b?.flags?.[c.senior] === true; }
  if (v.claims.homeloan > 0) { if (!v.lender) e.lender = 'Enter the name of the lender'; if (!PAN.test(v.lenderpan)) e.lenderpan = 'Enter the PAN of the lender'; } else if (v.lenderpan && !PAN.test(v.lenderpan)) e.lenderpan = 'PAN has 10 characters';
  const months = monthsOf(ty), used = new Map(), rents = Array.isArray(b?.rents) ? b.rents : []; if (rents.length > 12) e.rents = 'Add at most 12 rented houses';
  rents.slice(0, 12).forEach((r, i) => {
    const o = { from: text(r?.from), to: text(r?.to), rent: money(r?.rent, `rents.${i}.rent`), city: text(r?.city).slice(0, 60), address: text(r?.address).slice(0, 250), landlord: text(r?.landlord).slice(0, 120), landlordpan: text(r?.landlordpan).replace(/\s/g, '').toUpperCase(), relation: text(r?.relation).slice(0, 60) }, at = (f, m) => { e[`rents.${i}.${f}`] = e[`rents.${i}.${f}`] || m; };
    if (!(o.rent > 0)) at('rent', 'Enter the rent for a month'); if (!months.includes(o.from)) at('from', 'Choose the first month'); if (!months.includes(o.to)) at('to', 'Choose the last month'); else if (o.from > o.to) at('to', 'The last month is before the first month');
    if (!o.city) at('city', 'Enter the city'); if (!o.address) at('address', 'Enter the address'); if (!o.landlord) at('landlord', 'Enter the name of the landlord'); if (o.landlordpan && !PAN.test(o.landlordpan)) at('landlordpan', 'PAN has 10 characters');
    if (months.includes(o.from) && months.includes(o.to)) for (const m of months.filter(x => x >= o.from && x <= o.to)) { if (used.has(m)) at('from', `These months overlap with house ${used.get(m) + 1}`); else used.set(m, i); }
    v.rents.push(o);
  });
  // The PAN of the landlord is needed when the rent paid in the year is above 1,00,000.
  const rentOf = r => r.rent * months.filter(m => m >= r.from && m <= r.to).length, by = new Map(); v.rents.forEach(r => by.set(key(r.landlord), (by.get(key(r.landlord)) || 0) + rentOf(r)));
  v.rents.forEach((r, i) => { if (by.get(key(r.landlord)) > L && !r.landlordpan) e[`rents.${i}.landlordpan`] = e[`rents.${i}.landlordpan`] || 'Needed because the rent is above ₹1,00,000 in the year'; });
  for (const k of ['income', 'pf', 'pt', 'tds']) v.previous[k] = money(b?.previous?.[k], `previous.${k}`); v.previous.employer = text(b?.previous?.employer).slice(0, 120); if (v.previous.income > 0 && !v.previous.employer) e['previous.employer'] = 'Enter the name of the previous employer'; if (!v.previous.income && (v.previous.tds || v.previous.pf || v.previous.pt)) e['previous.income'] = 'Enter the salary paid by the previous employer'; if (v.previous.tds > v.previous.income) e['previous.tds'] = 'More than the salary';
  v.otherincome = money(b?.otherincome, 'otherincome'); return { value: v, errors: e };
}
// Which amounts count: approved ones once HR has checked them. Before the proof month the declared ones are used too.
function claimsInUse(d, period, settings) {
  const none = { regime: 'New', claims: {}, flags: {}, rents: [], previous: {}, otherincome: 0, basis: 'No declaration' }; if (!d || !['Submitted', 'Approved', 'Sent back'].includes(d.status)) return none;
  const o = { regime: d.regime, claims: d.claims || {}, flags: d.flags || {}, rents: d.rents || [], previous: d.previous || {}, otherincome: d.otherincome || 0 };
  if (d.status === 'Approved') return { ...o, claims: { ...o.claims, ...(d.approved || {}) }, rents: d.rentapproved === false ? [] : o.rents, basis: 'Approved' };
  if (d.status === 'Sent back') return { ...o, claims: {}, rents: [], basis: 'Sent back' };
  const months = monthsOf(d.taxyear), proof = months.findIndex(m => m.endsWith(`-${settings.prooffrom}`)); return months.indexOf(period) >= proof ? { ...o, claims: {}, rents: [], basis: 'Proofs not approved' } : { ...o, basis: 'Declared' };
}
// months: [{ period, gross, basic, hra, pf, pt, tds }] for the whole year, paid and still to come.
function annual(months, use, { regime = use.regime, age = 0, settings = DEFAULTS } = {}) {
  const isNew = regime === 'New', add = k => sum(months, m => m[k]), gross = add('gross'), prev = use.previous || {}, city = new Set((settings.cities || []).map(key)), lines = []; let hra = 0;
  if (!isNew) for (const r of use.rents || []) for (const m of months.filter(x => x.period >= r.from && x.period <= r.to)) hra += Math.max(0, Math.min(m.hra, r.rent - m.basic * 0.1, m.basic * (city.has(key(r.city)) ? 0.5 : 0.4)));
  hra = round(hra); const lta = isNew ? 0 : use.claims?.lta || 0, pt = isNew ? 0 : Math.min(2500, round(add('pt') + (prev.pt || 0))), income = round(gross + (prev.income || 0)), std = Math.min(isNew ? 75000 : 50000, Math.max(0, income - hra - lta)), pf = round(add('pf') + (prev.pf || 0));
  lines.push(['Salary from this institution', gross]); if (prev.income) lines.push(['Salary from previous employer', prev.income]); if (hra) lines.push(['HRA not taxed', -hra]); if (lta) lines.push(['LTA not taxed', -lta]); lines.push(['Standard deduction', -std]); if (pt) lines.push(['Professional tax', -pt]); if (use.otherincome) lines.push(['Other income', use.otherincome]);
  if (!isNew) for (const c of CLAIMS) { if (c.key === 'lta') continue; const cap = capOf(c, use.flags), raw = (use.claims?.[c.key] || 0) + (c.key === 'c80' ? pf : 0), n = round(cap ? Math.min(raw, cap) : raw); if (n > 0) lines.push([c.key === 'c80' ? '80C, with own PF' : c.label.replace(/:.*(?=\()/, ' '), -n]); }
  const total = Math.max(0, sum(lines, l => l[1])); return { regime, gross, income, hra, lines, ...taxOn(total, regime, age) };
}
// Tax for one month: the tax of the year less what is already deducted, spread over the months that are left.
function monthTds({ year, deducted, left, pay, pan }) {
  const due = Math.max(0, year.total - deducted), plain = rupee(due / Math.max(1, left)); if (pan || year.total <= 0) return { amount: plain, nopan: false };
  const high = rupee(pay * 0.2); return { amount: Math.max(plain, high), nopan: high > plain };
}
const ageOn = (dob, day) => { const d = R.dayOf(dob); if (!d) return 0; const y = Number(day.slice(0, 4)) - Number(d.slice(0, 4)); return day.slice(5) >= d.slice(5) ? y : y - 1; };

/* ---------- PF and ESI ---------- */
// The PF limit can change inside a month (17 September 2026), so each part of the month uses its own limit.
function ceilingParts(p, list) { const parts = []; for (let d = 1; d <= p.days; d++) { const day = `${p.period}-${String(d).padStart(2, '0')}`, c = list.filter(x => x.from <= day).pop()?.amount ?? list[0]?.amount ?? 0, last = parts[parts.length - 1]; if (last?.amount === c) last.days++; else parts.push({ amount: c, days: 1 }); } return parts; }
const capped = (wage, p, list) => round(ceilingParts(p, list).reduce((t, x) => t + Math.min(wage, x.amount) * x.days / p.days, 0));
// Pay taken back (a lower amount after processing, or the reversal of a paid month) is not taxed. PF, ESI and professional tax are not changed by it.
const backOf = lines => { const l = lines.filter(x => x.type === 'Deduction' && ['Adjustments', 'Salary reversal'].includes(x.group)), of = f => round(l.filter(f).reduce((t, x) => t + x.amount, 0)); return { gross: of(() => true), core: of(x => R.isBasic(x.item) || isDa(x.item)), hra: of(x => isHra(x.item)) }; };
function wagesOf(lines, p, unpaid) {
  const keep = 1 - (unpaid || 0) / p.days, pay = l => l.amount * (l.kind === 'Fixed' ? keep : 1), earn = lines.filter(l => l.type === 'Earning' && !['Reimbursements', 'Deduction adjustments'].includes(l.group)), all = f => round(earn.filter(f).reduce((t, l) => t + pay(l), 0)), full = f => round(earn.filter(f).reduce((t, l) => t + l.amount, 0)), core = l => R.isBasic(l.item) || isDa(l.item);
  return { gross: all(() => true), core: all(core), hra: all(l => isHra(l.item)), rate: full(() => true), corerate: full(core), regular: full(l => l.kind === 'Fixed') };
}
function pfOf(w, who, p, s) {
  if (!s.pf || who.pf === 'No') return null; const half = (core, gross) => (s.halfrule ? Math.max(core, round(gross / 2)) : core), wage = half(w.core, w.gross), rate = half(w.corerate, w.rate), limit = ceilingParts(p, s.pfceilings).pop().amount;
  if (who.pf !== 'Yes' && rate > limit && !who.uan) return null; if (!(wage > 0)) return null;
  const full = (who.pfbasis || s.pfbasis) === 'Full', cap = capped(wage, p, s.pfceilings), epf = rupee(full ? wage : cap), pension = who.eps !== 'No' && !(who.age >= 58), epswage = pension ? rupee(Math.min(epf, cap)) : 0, edliwage = rupee(Math.min(epf, cap)), own = rupee(epf * s.pfrate / 100), employer = own, eps = Math.min(employer, rupee(epswage * s.epsrate / 100)), vpf = rupee(wage * (Number(who.vpf) || 0) / 100);
  return { gross: rupee(w.gross), wages: epf, epswage, edliwage, employee: own + vpf, vpf, employer, eps, diff: employer - eps, edli: round(edliwage * s.edlirate / 100), admin: round(epf * s.adminrate / 100) };
}
function esiOf(w, who, p, s) {
  if (!s.esi || who.esi === 'No') return null; const limit = who.disability ? s.esidisabled : s.esiceiling, pick = (core, gross) => (s.esiwages === 'PF' ? (s.halfrule ? Math.max(core, round(gross / 2)) : core) : gross), wage = up(pick(w.core, w.gross)), regular = s.esiwages === 'PF' ? pick(w.corerate, w.rate) : w.regular;
  // Someone who was covered earlier in April to September, or October to March, stays covered until that half year ends.
  if (!(wage > 0) || (regular > limit && !who.esicovered)) return null; const daysPaid = Math.max(0.5, p.days - (who.unpaid || 0)), exempt = wage / daysPaid <= s.esidaily;
  return { wages: wage, days: Math.ceil(daysPaid), employee: exempt ? 0 : up(wage * s.esirate / 100), employer: up(wage * s.esiemployer / 100), exempt };
}
const halfYear = p => { const m = Number(p.slice(5)), y = Number(p.slice(0, 4)); return m >= 4 && m <= 9 ? [`${y}-04`, `${y}-09`] : m >= 10 ? [`${y}-10`, `${y + 1}-03`] : [`${y - 1}-10`, `${y}-03`]; };

/* ---------- one month for one person ---------- */
// Removes the hand-made PF, ESI and TDS from the fixed salary when the automatic amount takes their place.
// Professional tax has its own settings, so it can be on before the others are.
const auto = s => [...(s?.ready ? ['TDS', 'PF', 'ESI'].filter(k => s[k.toLowerCase()]) : []), ...(P.bySlab(s) ? ['PT'] : [])];
const ptWho = (who, period) => ({ gender: who?.gender, exempt: who?.pt === 'No', period });
const withoutAuto = (list, s) => { const on = auto(s); return on.length ? list.filter(c => c.type !== 'Deduction' || !on.includes(kindOf(c.item))) : list; };
// Figures of a finished salary, also when it was made before the automatic deductions were turned on.
function figuresOf(lines, period, days) {
  const lop = lines.find(l => l.kind === 'Loss of pay')?.amount || 0, fixed = sum(lines.filter(l => l.kind === 'Fixed' && l.type === 'Earning'), l => l.amount), w = wagesOf(lines, { days: 1 }, fixed ? Math.min(1, lop / fixed) : 0), cut = f => sum(lines.filter(l => l.type === 'Deduction' && f(l.item)), l => l.amount);
  const b = backOf(lines); return { period, gross: round(w.gross - b.gross), basic: round(w.core - b.core), hra: round(w.hra - b.hra), pf: round(cut(isPf) + cut(v => /vpf|voluntary provident/.test(name(v)))), pt: cut(isPt), tds: cut(isTds), days };
}
// The months of the tax year up to p, p itself, and the months still to come on the regular salary.
function yearMonths(fixed, { variable = [], unpaiddays = 0, p }, ctx, s) {
  const ty = taxYearOf(p.period), months = monthsOf(ty), at = months.indexOf(p.period), who = { ...ctx.who, age: ageOn(ctx.who.dob, p.end), unpaid: unpaiddays }, done = new Map((ctx.past || []).filter(m => m.period !== p.period && months.includes(m.period)).map(m => [m.period, m])), past = [...done.values()].filter(m => m.period < p.period), opening = ctx.opening || {}, base = R.compute(fixed, { variable, unpaiddays, days: p.days }), w = wagesOf(base.lines, p, unpaiddays), rw = wagesOf(R.compute(fixed, { variable: [], unpaiddays: 0, days: p.days }).lines, p, 0), live = { ...s, pf: auto(s).includes('PF') }, handPf = sum(fixed.filter(c => c.type === 'Deduction' && isPf(c.item)), c => c.amount), own = x => (live.pf ? pfOf(x, who, p, live)?.employee || 0 : handPf), ptOf = list => sum(list.filter(l => l.type === 'Deduction' && isPt(l.item)), l => l.amount);
  const back = backOf(base.lines), now = { period: p.period, gross: round(w.gross - back.gross), basic: round(w.core - back.core), hra: round(w.hra - back.hra), pf: own(w), pt: ptOf(base.lines) || P.amountFor(w.gross, s, ptWho(who, p.period)) }, rest = months.slice(at + 1).map(m => done.get(m) || ({ period: m, gross: rw.gross, basic: rw.core, hra: rw.hra, pf: own(rw), pt: ptOf(fixed) || P.amountFor(rw.gross, s, ptWho(who, m)) }));
  // Amounts paid earlier in the year outside this screen are spread over the months that have no salary here, so that HRA is right.
  const empty = months.slice(0, at).filter(m => !past.some(x => x.period === m)), share = k => round((Number(opening[k]) || 0) / Math.max(1, empty.length)), before = Number(opening.gross) > 0 && empty.length ? empty.map(m => ({ period: m, gross: share('gross'), basic: share('basic'), hra: share('hra'), pf: share('pf'), pt: share('pt') })) : [];
  return { ty, at, list: [...before, ...past, now, ...rest], w, empty: before.length ? [] : empty, left: 12 - at - [...done.keys()].filter(m => m > p.period).length, deducted: round(sum([...done.values()], m => m.tds) + (Number(opening.tds) || 0)) };
}
const endOf = ty => `${Number(ty.slice(0, 4)) + 1}-03-31`;
/* ctx: { settings, who: { pan, uan, dob, pf, pfbasis, eps, vpf, esi, disability }, declaration, past: figures by month, opening, esicovered } */
function statutory(fixed, { variable = [], unpaiddays = 0, p }, ctx) {
  const on = auto(ctx?.settings), s = { ...ctx?.settings, tds: on.includes('TDS'), pf: on.includes('PF'), esi: on.includes('ESI') }; if (!on.length && !P.isOn(s)) return { lines: [], detail: null }; const base = R.compute(fixed, { variable, unpaiddays, days: p.days }), who = { ...ctx.who, age: ageOn(ctx.who.dob, p.end), unpaid: unpaiddays, esicovered: ctx.esicovered }, w = wagesOf(base.lines, p, unpaiddays), lines = [], notes = [], add = (item, amount, remarks) => { if (amount > 0) lines.push({ item, group: 'Statutory deductions', kind: 'Statutory', type: 'Deduction', amount, remarks }); };
  const pf = pfOf(w, who, p, s), esi = esiOf(w, who, p, s); if (pf) { add('PF', pf.employee, `${pf.vpf ? `with voluntary PF ${pf.vpf}, ` : ''}on ${pf.wages}`); if (!who.uan) notes.push('UAN is missing'); } if (esi) { add('ESI', esi.employee, `on ${esi.wages}`); if (!who.esinumber) notes.push('ESI number is missing'); }
  // An amount typed for this month, or kept in the salary structure, is used in place of the slab.
  let pt = null; if (P.isOn(s)) { const typed = P.typedIn(base.lines), amount = typed || P.amountFor(w.gross, s, ptWho(who, p.period)); if (!typed) add(P.ITEM, amount, `${s.ptstate} slab, on ${rupee(w.gross)}`); if (typed || (P.bySlab(s) && who.pt !== 'No')) pt = { wages: rupee(w.gross), amount, manual: typed > 0, state: s.ptstate, gender: P.sexOf(who.gender) }; if (P.bySlab(s) && P.split(s) && who.pt !== 'No' && !P.sexOf(who.gender)) notes.push('Gender is missing, so the professional tax slab of men is used'); }
  let tds = null; const own = variable.find(v => v.type === 'Deduction' && isTds(v.item));
  if (s.tds) {
    const { ty, left, list, empty, deducted: before } = yearMonths(fixed, { variable, unpaiddays, p }, ctx, ctx.settings), use = claimsInUse(ctx.declaration, p.period, s);
    const opts = { age: ageOn(ctx.who.dob, endOf(ty)), settings: s }, year = annual(list, use, opts), other = annual(list, use, { ...opts, regime: use.regime === 'New' ? 'Old' : 'New' }), deducted = round(before + (use.previous?.tds || 0)), m = monthTds({ year, deducted, left, pay: w.gross, pan: who.pan });
    if (!own) add('TDS', m.amount, `${use.regime.toLowerCase()} regime${m.nopan ? ', no PAN' : ''}`); if (!who.pan) notes.push('PAN is missing'); if (empty.length && (!ctx.who.joined || ctx.who.joined < `${empty[empty.length - 1]}-28`)) notes.push(`No salary found for ${empty.length} earlier month${empty.length === 1 ? '' : 's'}`); if (ty > LAST_YEAR) notes.push(`Tax rates of ${LAST_YEAR} are used`); if (use.basis === 'Proofs not approved') notes.push('Tax proofs are not approved');
    tds = { taxyear: ty, amount: own ? own.amount : m.amount, manual: !!own, nopan: m.nopan, regime: use.regime, basis: use.basis, deducted, left, wages: rupee(w.gross), year, other: { regime: other.regime, total: other.total, taxable: other.taxable } };
  }
  return { lines, detail: { pf, esi, pt, tds, notes } };
}
// The PF and ESI share of the institution takes the place of a hand-made one while it is worked out by itself.
const shareKind = v => (/edli|admin/.test(name(v)) ? '' : /\be?pf\b|provident fund/.test(name(v)) ? 'PF' : /\besic?\b|state insurance/.test(name(v)) ? 'ESI' : '');
function employerOf(list, s, detail) { const on = auto(s), own = (list || []).filter(c => !on.includes(shareKind(c.item))), add = (item, amount) => { if (amount > 0) own.push({ item, group: 'Employer contributions', amount, remarks: 'from Tax and PF setup' }); }; add('Employer PF', detail?.pf?.employer); add('Employer ESI', detail?.esi?.employer); return own; }
const compute = (fixed, o, ctx) => { const x = statutory(fixed, o, ctx), c = R.compute(fixed, { variable: o.variable, unpaiddays: o.unpaiddays, days: o.p.days, statutory: x.lines }); const employer = employerOf(c.employer, ctx?.settings, x.detail); return { ...c, employer, ctc: R.monthCtc(c.gross, c.lossofpay, employer), statutory: x.lines, detail: x.detail }; };
// PF and ESI cannot be typed as a variable item while they are automatic; a typed TDS replaces the automatic one.
const variableProblem = (item, type, s, fixed = []) => { const k = type === 'Deduction' ? kindOf(item) : ''; if (k === 'PT' && P.typedIn(fixed) > 0) return 'Professional tax is already in the fixed salary'; return ['PF', 'ESI'].includes(k) && auto(s).includes(k) ? `${k} is worked out by itself. Change it in Employee tax details.` : ''; };

/* ---------- employee numbers ---------- */
const PICKS = { pf: ['Auto', 'Yes', 'No'], pfbasis: ['', 'Ceiling', 'Full'], eps: ['Auto', 'No'], esi: ['Auto', 'No'], pt: ['Auto', 'No'] };
function cleanPerson(b) {
  const digits = k => text(b?.[k]).replace(/[\s-]/g, ''), v = { pan: digits('pan').toUpperCase(), uan: digits('uan'), pfnumber: text(b?.pfnumber).slice(0, 40), esinumber: digits('esinumber'), dob: text(b?.dob) ? R.dayOf(b.dob) : '', vpf: text(b?.vpf) === '' ? 0 : num(b.vpf), disability: b?.disability === true || /^yes$/i.test(text(b?.disability)), opening: {} }, e = {};
  if (v.pan && !PAN.test(v.pan)) e.pan = 'PAN has 10 characters, like ABCPA1234C'; if (v.uan && !/^\d{12}$/.test(v.uan)) e.uan = 'UAN has 12 digits'; if (v.esinumber && !/^\d{10}$/.test(v.esinumber)) e.esinumber = 'The ESI number has 10 digits';
  if (text(b?.dob) && !v.dob) { const d = text(b.dob); if (/^19\d{2}-\d{2}-\d{2}/.test(d)) v.dob = d.slice(0, 10); else { const m = d.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](19\d{2})$/); if (m) v.dob = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; } if (!v.dob || Number.isNaN(+new Date(`${v.dob}T00:00:00Z`)) || new Date(`${v.dob}T00:00:00Z`).toISOString().slice(0, 10) !== v.dob) e.dob = 'Enter a valid date of birth'; } if (v.dob && !e.dob && v.dob > R.today()) e.dob = 'The date of birth is in the future';
  if (!(v.vpf >= 0 && v.vpf <= 88)) e.vpf = 'Enter 0 to 88'; for (const [k, list] of Object.entries(PICKS)) { const x = list.find(o => key(o) === key(b?.[k])); if (x === undefined) e[k] = `Use ${list.filter(Boolean).join(', ')}`; v[k] = x ?? list[0]; if (text(b?.[k]) === '') { delete e[k]; v[k] = list[0]; } }
  for (const k of ['gross', 'basic', 'hra', 'pf', 'pt', 'tds']) { const t = b?.opening?.[k] ?? b?.[`opening${k}`], n = text(t) === '' ? 0 : num(t); if (!(n >= 0 && n <= AMOUNT)) e[`opening.${k}`] = 'Enter an amount of 0 or more'; v.opening[k] = round(n || 0); }
  if (!e['opening.gross']) { if (!v.opening.gross && Object.values(v.opening).some(Boolean)) e['opening.gross'] = 'Enter the total earnings too'; else if (v.opening.basic + v.opening.hra > v.opening.gross) e['opening.basic'] = 'Basic and HRA are more than the total earnings'; else if (v.opening.tds > v.opening.gross) e['opening.tds'] = 'More than the total earnings'; }
  return { value: v, errors: e };
}
function cleanChallan(b, kind) {
  const v = { number: text(b?.number).replace(/\s/g, '').toUpperCase().slice(0, 40), bsr: text(b?.bsr).replace(/\s/g, ''), date: R.dayOf(b?.date), interest: text(b?.interest) === '' ? 0 : num(b.interest), fee: text(b?.fee) === '' ? 0 : num(b.fee) }, e = {};
  if (!v.date) e.date = 'Enter the date'; else if (v.date > R.today()) e.date = 'The date cannot be in the future';
  if (kind === 'TDS') { if (!/^\d{7}$/.test(v.bsr)) e.bsr = 'The BSR code has 7 digits'; if (!/^\d{1,5}$/.test(v.number)) e.number = 'The challan serial number has up to 5 digits'; else v.number = v.number.padStart(5, '0'); } else { v.bsr = ''; if (!/^[A-Z0-9/-]{5,40}$/.test(v.number)) e.number = kind === 'PF' ? 'Enter the TRRN of the challan' : 'Enter the challan number'; }
  for (const k of ['interest', 'fee']) { if (!(v[k] >= 0 && v[k] <= AMOUNT)) e[k] = 'Enter an amount of 0 or more'; v[k] = round(v[k] || 0); } return { value: v, errors: e };
}

/* ---------- filing documents ---------- */
const plainName = v => text(v).normalize('NFKD').replace(/[^A-Za-z .']/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
function pfTotals(rows, s) { const add = f => sum(rows, f), admin = rows.length ? Math.max(Number(s.adminmin) || 0, rupee(add(r => r.detail.wages) * s.adminrate / 100)) : 0, a1 = add(r => r.share + r.detail.diff), a10 = add(r => r.detail.eps), a21 = rupee(add(r => r.detail.edliwage) * s.edlirate / 100); return { a1, a2: admin, a10, a21, total: round(a1 + admin + a10 + a21) }; }
// EPFO monthly return: one line for each member, 11 values, separated by #~#.
function ecr(rows) {
  const errors = [], seen = new Map(), lines = rows.map(r => { const d = r.detail; if (!/^\d{12}$/.test(r.uan || '')) errors.push(`${r.employee}: UAN is missing`); else if (seen.has(r.uan)) errors.push(`${r.employee}: same UAN as ${seen.get(r.uan)}`); seen.set(r.uan, r.employee); if (!plainName(r.employee)) errors.push(`${r.employee}: write the name in English`); return [r.uan, plainName(r.employee), d.gross, d.wages, d.epswage, d.edliwage, r.share, d.eps, d.diff, Math.floor(d.ncp || 0), 0].join('#~#'); });
  return { errors, text: `${lines.join('\r\n')}\r\n` };
}
const ESI_HEAD = ['IP Number \n(10 Digits)', 'IP Name\n( Only alphabets and space )', 'No of Days for which wages paid/payable during the month', 'Total Monthly Wages', ' Reason Code for Zero workings days(numeric only; provide 0 for all other reasons- Click on the link for reference)', ' Last Working Day\n( Format DD/MM/YYYY  or DD-MM-YYYY)'];
function esiFile(rows) { const errors = [], seen = new Map(), out = rows.map(r => { const n = r.esinumber || ''; if (!/^\d{10}$/.test(n)) errors.push(`${r.employee}: ESI number is missing`); else if (seen.has(n)) errors.push(`${r.employee}: same ESI number as ${seen.get(n)}`); seen.set(n, r.employee); return [n, plainName(r.employee).replace(/[.']/g, ''), r.detail.days, r.wages, 0, '']; }); return { errors, aoa: [ESI_HEAD, ...out] }; }

module.exports = { rupee, kindOf, isTds, isPf, isEsi, isPt, isHra, DEFAULTS, CITIES, cleanSettings, taxYearOf, yearOk, monthsOf, quarterOf, quarterMonths, depositDue, returnDue, forms, FIRST_YEAR, LAST_YEAR, taxOn, slabParts, CLAIMS, capOf, cleanDeclaration, claimsInUse, annual, monthTds, ageOn, ceilingParts, capped, wagesOf, pfOf, esiOf, halfYear, auto, withoutAuto, figuresOf, yearMonths, endOf, statutory, employerOf, compute, variableProblem, cleanPerson, cleanChallan, plainName, pfTotals, ecr, esiFile, PAN };
