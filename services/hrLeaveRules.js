// Leave arithmetic of HR Leave dashboard new. No database access here. Dates are YYYY-MM-DD.
const { text, key, dayOf, num } = require('./payrollRules');
const DAY = 86400000, ms = d => Date.parse(`${d}T00:00:00Z`), add = (d, n) => new Date(ms(d) + n * DAY).toISOString().slice(0, 10), span = (a, b) => Math.round((ms(b) - ms(a)) / DAY), half = n => Math.floor(Number(n) * 2 + 1e-6) / 2;
const dates = (from, to) => Array.from({ length: Math.max(0, span(from, to) + 1) }, (_, i) => add(from, i)), shown = d => (d ? `${d.slice(8)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const days = n => `${n} ${n === 1 ? 'day' : 'days'}`;

/* ---------- leave year ---------- */
const yearOf = (date, start = '01') => { const y = Number(date.slice(0, 4)), s = date.slice(5, 7) >= start ? y : y - 1; return start === '01' ? String(s) : `${s}-${String(s + 1).slice(2)}`; };
const yearRange = (year, start = '01') => { const y = Number(String(year).slice(0, 4)), from = `${y}-${start}-01`, next = `${y + 1}-${start}-01`; return { from, to: add(next, -1) }; };
const nextYear = (year, start) => yearOf(add(yearRange(year, start).to, 1), start), yearOk = (v, start) => /^20\d\d(-\d\d)?$/.test(text(v)) && yearOf(yearRange(text(v), start).from, start) === text(v);

/* ---------- days of one leave ---------- */
// off(date) gives '' for a working day, or the reason it is not one. Days off inside the leave count only when the category says so.
function count(cat, { from, to, fromhalf = '', tohalf = '' }, off) {
  const all = dates(from, to).map(date => ({ date, off: off(date) })), work = all.map((d, i) => (d.off ? -1 : i)).filter(i => i >= 0), first = work[0], last = work[work.length - 1];
  const detail = all.map((d, i) => {
    if (!d.off) { const h = d.date === from && fromhalf ? fromhalf : d.date === to && tohalf ? tohalf : ''; return { date: d.date, days: h ? 0.5 : 1, note: h }; }
    const inside = work.length > 0 && i > first && i < last, rule = d.off === 'Weekly off' ? cat.weekoffbetween : cat.holidaybetween, on = work.length > 0 && rule && (inside || cat.edges);
    return { date: d.date, days: on ? 1 : 0, note: on ? `${d.off}, counted` : d.off };
  });
  return { days: detail.reduce((t, d) => t + d.days, 0), detail };
}

/* ---------- balance ---------- */
// What the category gives by a date. Quota of the designation first, then the days of the category.
function entitlement(cat, quota, { year, start, joined, at }) {
  if (cat.compoff) return 0; const r = yearRange(year, start), total = quota ?? cat.days ?? 0, begin = joined && joined > r.from && cat.prorate ? joined : r.from; if (!total || begin > r.to || at < r.from) return 0;
  const month = d => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)), until = at > r.to ? r.to : at, months = month(r.to) - month(begin) + 1;
  return cat.credit === 'Monthly' ? half(total * Math.max(0, Math.min(12, month(until) - month(begin) + 1)) / 12) : half(total * months / 12);
}
// Each use takes the days that end first. over: days used without any balance.
function consume(credits, uses) {
  const pool = credits.filter(c => c.days > 0).map(c => ({ ...c, left: c.days })).sort((a, b) => (a.expires || '9999').localeCompare(b.expires || '9999')), debts = credits.filter(c => c.days < 0).map(c => ({ from: c.from, days: -c.days })); let over = 0;
  for (const u of [...debts, ...uses].sort((a, b) => a.from.localeCompare(b.from))) { let need = u.days; for (const c of pool) { if (need <= 0) break; if (c.left <= 0 || c.from > u.from || (c.expires && c.expires < u.from)) continue; const n = Math.min(c.left, need); c.left -= n; need -= n; } over += Math.max(0, need); }
  return { pool, over };
}
function balance(credits, uses, at) {
  const { pool, over } = consume(credits, uses), left = f => pool.filter(f).reduce((t, c) => t + c.left, 0);
  const soon = pool.filter(c => c.left > 0 && c.expires && c.expires >= at && c.kind !== 'Entitlement').sort((a, b) => a.expires.localeCompare(b.expires));
  return { available: left(c => c.from <= at && (!c.expires || c.expires >= at)) - over, lapsed: left(c => c.expires && c.expires < at), over, expiring: soon.map(c => ({ days: c.left, on: c.expires, kind: c.kind })) };
}
// How much of the year's unused leave goes to the next year.
function carry(cat, unused, year, start) { const range = yearRange(nextYear(year, start), start), n = half(Math.max(0, unused)), carried = cat.carry ? Math.min(n, half(cat.carrymax)) : 0; let expires = range.to; if (/^\d\d-\d\d$/.test(cat.carryupto || '')) { const own = `${range.from.slice(0, 4)}-${cat.carryupto}`, next = `${range.to.slice(0, 4)}-${cat.carryupto}`; expires = own >= range.from ? own : next <= range.to ? next : range.to; } return { unused: n, carried, lapsed: n - carried, from: range.from, expires }; }

/* ---------- checks of an application ---------- */
const clubKey = (a, b) => [String(a), String(b)].sort();
// x: { cat, cats, quota, settings, clubs, others (pending and approved), credits, today, joined, gender, hr, off, files }
function check(b, x) {
  const e = {}, warnings = [], { cat, today } = x, v = { from: dayOf(b.from), to: dayOf(b.to), fromhalf: text(b.fromhalf), tohalf: text(b.tohalf), reason: text(b.reason).slice(0, 500), contact: text(b.contact).slice(0, 100), substitute: text(b.substitute).slice(0, 120) };
  if (!cat || !cat.active) e.categoryid = 'Choose the leave category'; if (!v.from) e.from = 'Enter the first day'; if (!v.to) e.to = 'Enter the last day'; else if (v.from && v.to < v.from) e.to = 'The last day is before the first day'; else if (v.from && span(v.from, v.to) > 365) e.to = 'Apply for at most one year at a time';
  if (v.reason.length < 5) e.reason = 'Enter the reason (at least 5 letters)'; if (!['', 'First half', 'Second half'].includes(v.fromhalf)) e.fromhalf = 'Choose first or second half'; if (!['', 'First half'].includes(v.tohalf)) e.tohalf = 'The last day can only be a first half';
  if (!e.from && !e.to) { if (v.from === v.to) v.tohalf = ''; else if (v.fromhalf === 'First half') e.fromhalf = 'A longer leave can only start with a second half'; }
  if (Object.keys(e).length) return { value: v, errors: e, warnings, days: 0, detail: [] };
  const start = x.settings.yearstart, year = yearOf(v.from, start), { days: n, detail } = count(cat, v, x.off); v.year = year;
  if (yearOf(v.to, start) !== year) e.to = `This crosses the leave year, which ends on ${shown(yearRange(year, start).to)}. Apply for each year separately`;
  if (x.joined && v.from < x.joined) e.from = `The joining date is ${shown(x.joined)}`; if (!n) e.from = e.from || 'There is no working day in these dates';
  if ((cat.gender === 'Women' && !/^(f|w)/i.test(x.gender || '')) || (cat.gender === 'Men' && !/^m/i.test(x.gender || ''))) e.categoryid = `${cat.name} is only for ${cat.gender.toLowerCase()}${x.gender ? '' : '. The gender is missing in the employee record'}`;
  if (cat.service > 0 && (!x.joined || span(x.joined, v.from) < cat.service)) e.categoryid = e.categoryid || (x.joined ? `${cat.name} is allowed after ${days(cat.service)} of service` : `${cat.name} needs a joining date in the employee record`);
  if (!cat.half && (v.fromhalf || v.tohalf)) e.fromhalf = `${cat.name} cannot be taken for half a day`;
  if (!x.hr && cat.notice > 0 && v.from >= today && span(today, v.from) < cat.notice) e.from = e.from || `Apply at least ${days(cat.notice)} before`; if (!x.hr && v.from < today && span(v.from, today) > cat.backdate) e.from = e.from || (cat.backdate ? `You can apply at most ${days(cat.backdate)} after the leave` : 'This leave cannot be applied for after it is taken');
  if (cat.mindays > 0 && n < cat.mindays) e.to = e.to || `Take at least ${days(cat.mindays)} at a time`;
  const clash = x.others.find(o => o.from <= v.to && o.to >= v.from && !(o.from === o.to && v.from === v.to && o.fromhalf && v.fromhalf && o.fromhalf !== v.fromhalf)); if (clash) e.from = e.from || `${clash.category} from ${shown(clash.from)} to ${shown(clash.to)} is already ${clash.status.toLowerCase()}`;
  // Leaves that touch each other: the same category adds up, another category needs the clubbing rule.
  const near = (a, b) => { const gap = dates(add(a, 1), add(b, -1)); return a < b && (!gap.length || (x.settings.clubgap && gap.length < 16 && gap.every(d => x.off(d)))); }; let run = n, grew = true, lo = v.from, hi = v.to; const left = x.others.filter(o => o !== clash);
  while (grew) { grew = false; for (const o of left) { if (o.used || !(near(o.to, lo) || near(hi, o.from))) continue; if (String(o.categoryid) === String(cat._id)) { run += o.days; lo = o.from < lo ? o.from : lo; hi = o.to > hi ? o.to : hi; o.used = grew = true; } else { const [a, c] = clubKey(cat._id, o.categoryid), rule = x.clubs.find(r => r.a === a && r.b === c), ok = rule ? rule.allow : x.settings.clubdefault !== 'Block'; if (!ok) e.categoryid = e.categoryid || `${cat.name} cannot be joined with ${o.category} (${shown(o.from)} to ${shown(o.to)})`; } } } left.forEach(o => delete o.used);
  const max = x.quota?.maxdays || cat.maxdays; if (max > 0 && run > max) e.to = e.to || (run > n ? `At most ${days(max)} together. This leave joins another ${cat.name}, and makes ${days(run)}` : `At most ${days(max)} at a time`);
  if (cat.document && n > (cat.docafter || 0) && !x.files) e.files = `Add a supporting document${cat.docafter ? ` for more than ${days(cat.docafter)}` : ''}`;
  if (cat.paid && !Object.keys(e).length) { const before = consume(x.credits, x.uses).over, after = consume(x.credits, [...x.uses, { from: v.from, days: n }]).over, short = after - before; if (short > 0) e.to = `The balance is short by ${days(short)}`; }
  if (!cat.paid) warnings.push('This is unpaid leave. It reduces the salary of the month.'); if (detail.some(d => /counted/.test(d.note))) warnings.push(`${days(detail.filter(d => /counted/.test(d.note)).length)} off inside the leave ${detail.filter(d => /counted/.test(d.note)).length === 1 ? 'is' : 'are'} counted`);
  return { value: v, errors: e, warnings, days: n, detail };
}

/* ---------- setup forms ---------- */
const bool = v => v === true || /^(yes|true|1)$/i.test(text(v)), COLORS = ['#2563eb', '#059669', '#d97706', '#db2777', '#7c3aed', '#0891b2', '#dc2626', '#4d7c0f'];
function number(e, k, v, { max = 366, half: h, label = 'a number' } = {}) { if (text(v) === '') return 0; const n = num(v); if (!(n >= 0 && n <= max) || !Number.isInteger(n * (h ? 2 : 1))) { e[k] = `Enter ${label} from 0 to ${max}${h ? ', in full or half days' : ''}`; return 0; } return n; }
function category(b = {}, others = []) {
  const e = {}, v = { name: text(b.name).slice(0, 60), code: text(b.code).toUpperCase().slice(0, 8), color: /^#[0-9a-f]{6}$/i.test(text(b.color)) ? text(b.color) : COLORS[others.length % COLORS.length], note: text(b.note).slice(0, 300) };
  if (!v.name) e.name = 'Enter the category name'; else if (others.some(o => key(o.name) === key(v.name))) e.name = 'This category already exists'; if (!v.code) e.code = 'Enter a short code, like CL'; else if (!/^[A-Z0-9]+$/.test(v.code)) e.code = 'Use only letters and numbers'; else if (others.some(o => o.code === v.code)) e.code = 'This code is already used';
  v.gender = ['All', 'Women', 'Men'].find(g => key(g) === key(b.gender || 'All')) || ''; if (!v.gender) e.gender = 'Choose All, Women or Men'; v.credit = ['Yearly', 'Monthly'].find(g => key(g) === key(b.credit || 'Yearly')) || ''; if (!v.credit) e.credit = 'Choose Yearly or Monthly';
  for (const k of ['paid', 'compoff', 'active', 'prorate', 'half', 'document', 'weekoffbetween', 'holidaybetween', 'edges', 'carry']) v[k] = bool(b[k]); for (const k of ['days', 'mindays', 'maxdays', 'docafter', 'carrymax']) v[k] = number(e, k, b[k], { half: true, label: 'days' }); for (const k of ['notice', 'backdate']) v[k] = number(e, k, b[k], { label: 'days' }); v.service = number(e, 'service', b.service, { max: 7300, label: 'days' });
  if (v.maxdays && v.mindays > v.maxdays) e.mindays = 'This is more than the most days at a time'; if (!v.half && !Number.isInteger(v.mindays)) e.mindays = 'Half days are not allowed for this category'; v.carryupto = text(b.carryupto); if (v.carryupto && (!/^\d\d-\d\d$/.test(v.carryupto) || !dayOf(`2025-${v.carryupto}`))) e.carryupto = 'Choose a valid day and month'; if (v.carry && !(v.carrymax > 0)) e.carrymax = e.carrymax || 'Enter how many days can be carried';
  if (v.compoff) { if (!v.paid) e.paid = 'Comp off is paid leave'; if (v.carry) e.carry = 'Comp off has its own last date in the comp off policy'; if (v.days) e.days = 'Comp off is earned by working on a day off. Leave this at 0'; if (others.some(o => o.compoff)) e.compoff = 'There is already a comp off category'; } if (!v.paid && v.carry) e.carry = 'Unpaid leave is not carried forward'; if (v.paid && !v.compoff && !v.days && !e.days && text(b.days) === '') e.days = 'Enter the days of a year';
  return { value: v, errors: e };
}
module.exports = { DAY, add, span, half, dates, shown, days, yearOf, yearRange, nextYear, yearOk, count, entitlement, consume, balance, carry, clubKey, check, category, bool, number };
