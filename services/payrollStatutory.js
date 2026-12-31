// Reads everything the tax, PF and ESI rules need for a month. Used by Payroll dashboard 2 and by My salary and tax.
const mongoose = require('mongoose');
const User = require('../Models/user'), HrSalary = require('../Models/hrsalary'), { Slip } = require('../Models/payrolldashboardds'), { Settings, Person, Declaration, Entry } = require('../Models/payrolltaxds');
const Assigned = require('../Models/hrsalstructure'), R = require('./payrollRules'), T = require('./payrollTax');
const { text, key } = R, exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');

const settingsOf = async colid => ({ ...T.DEFAULTS, ...((await Settings.findOne({ colid }).lean())?.values || {}) });
const birth = u => { const v = u.birthdate instanceof Date ? u.birthdate.toISOString().slice(0, 10) : text(u.dob), r = T.cleanPerson({ dob: v }); return r.errors.dob ? '' : r.value.dob; };
// The numbers kept here come first; PAN and date of birth fall back to the user record.
function whoOf(u, p) { const pan = text(u?.pan).toUpperCase(); return { empid: key(u?.email || p?.empid), employee: text(u?.name), joined: R.dayOf(u?.joiningdate), pan: p?.pan || (T.PAN.test(pan) ? pan : ''), dob: p?.dob || (u ? birth(u) : ''), uan: p?.uan || '', pfnumber: p?.pfnumber || '', esinumber: p?.esinumber || '', pf: p?.pf || 'Auto', pfbasis: p?.pfbasis || '', eps: p?.eps || 'Auto', vpf: p?.vpf || 0, esi: p?.esi || 'Auto', pt: p?.pt || 'Auto', gender: text(u?.gender), disability: !!p?.disability }; }
async function contexts(colid, period, empids) {
  const ty = T.taxYearOf(period), months = T.monthsOf(ty), one = empids?.length === 1 ? empids[0] : '', own = one ? { empid: one } : {}, [from] = T.halfYear(period), known = new Map();
  for (const m of months) { const p = R.periodOf(m); for (const a of p.months) for (const b of p.years) known.set(`${key(a)}|${b}`, m); }
  const [settings, users, persons, declared, slips, old, covered] = await Promise.all([
    settingsOf(colid), User.find({ colid, role: { $not: /^student$/i }, ...(one ? { email: exact(one) } : {}) }).select('name email pan dob birthdate joiningdate gender').lean(), Person.find({ colid, ...own }).lean(), Declaration.find({ colid, taxyear: ty, ...own }).lean(),
    Slip.find({ colid, status: 'Processed', period: { $in: months }, ...own }).select('empid period days lines').lean(),
    HrSalary.find({ colid, payrollslipid: { $exists: false }, structure: { $ne: 'HR Expense' }, resignationsettlementid: { $exists: false }, year: { $in: [...new Set(months.flatMap(m => R.periodOf(m).years))] }, ...(one ? { empid: exact(one) } : {}) }).select('empid month year component amount type').lean(),
    Entry.distinct('empid', { colid, kind: 'ESI', period: { $gte: from, $lt: period }, ...own })
  ]);
  const user = new Map(users.map(u => [key(u.email), u])), person = new Map(persons.map(x => [x.empid, x])), decl = new Map(declared.map(x => [x.empid, x])), esi = new Set(covered), past = new Map(), at = (id, m) => { if (!past.has(id)) past.set(id, new Map()); return past.get(id); };
  for (const s of slips) at(s.empid).set(s.period, T.figuresOf(s.lines, s.period, s.days));
  const other = new Map(); for (const r of old) { const m = known.get(`${key(r.month)}|${text(r.year)}`), id = key(r.empid); if (!m || past.get(id)?.has(m)) continue; const k = `${id}|${m}`, c = R.component(r); if (!other.has(k)) other.set(k, { id, m, lines: [] }); other.get(k).lines.push({ ...c, kind: /loss of pay|\blop\b/i.test(c.item) ? 'Loss of pay' : 'Fixed' }); }
  const make = id => { const p = person.get(id), opening = p?.openings?.[ty] || {}, list = [...(past.get(id)?.values() || [])]; if (!(opening.gross > 0)) for (const o of other.values()) if (o.id === id) list.push(T.figuresOf(o.lines, o.m, 30)); return { settings, who: whoOf(user.get(id), p), declaration: decl.get(id) || null, past: list.sort((a, b) => a.period.localeCompare(b.period)), opening, esicovered: esi.has(id) }; }, cache = new Map();
  return { settings, taxyear: ty, of: id => { if (!cache.has(id)) cache.set(id, make(id)); return cache.get(id); } };
}
async function fixedOf(colid, empid, end) { const rows = await Assigned.find({ colid, empid: exact(empid), appraisalReplacedBy: { $exists: false } }).lean(); return R.structureFor(rows, end).rows.map(R.component); }
// The whole tax year in both regimes: finished months as paid, the months to come on the present salary.
async function yearView(colid, empid, taxyear, draft) {
  const months = T.monthsOf(taxyear), done = (await Slip.find({ colid, empid, status: 'Processed', period: { $in: months } }).select('period').lean()).map(s => s.period).sort(), now = R.today().slice(0, 7), last = done[done.length - 1], next = last ? months[months.indexOf(last) + 1] : now < months[0] ? months[0] : now > months[11] ? '' : now, ctx = (await contexts(colid, next || months[11], [empid])).of(empid), s = ctx.settings;
  if (draft) ctx.declaration = { ...draft, taxyear, status: 'Submitted' };
  let list, deducted, empty = [], left = 0;
  if (next) { const p = R.periodOf(next), y = T.yearMonths(T.withoutAuto(await fixedOf(colid, empid, p.end), s), { p }, ctx, s); list = y.list; deducted = y.deducted; empty = y.empty; left = y.left; }
  else { list = ctx.past; const o = ctx.opening; deducted = R.sum(list, m => m.tds) + (Number(o.tds) || 0); if (o.gross > 0) list = [{ ...o, period: months[0] }, ...list]; }
  const use = draft ? T.claimsInUse(ctx.declaration, months[0], s) : T.claimsInUse(ctx.declaration, next || months[11], s), opts = { age: T.ageOn(ctx.who.dob, T.endOf(taxyear)), settings: s }, make = regime => T.annual(list, use, { ...opts, regime }), all = { New: make('New'), Old: make('Old') }, total = R.round(deducted + (use.previous?.tds || 0));
  return { taxyear, regime: use.regime, basis: use.basis, New: all.New, Old: all.Old, better: all.Old.total < all.New.total ? 'Old' : 'New', deducted: total, left, monthly: left ? T.monthTds({ year: all[use.regime], deducted: total, left, pay: 0, pan: true }).amount : 0, months: list, missing: empty.length, laterrates: taxyear > T.LAST_YEAR, who: ctx.who, ctx };
}
async function inChunks(list, n, fn) { const out = []; for (let i = 0; i < list.length; i += n) out.push(...await Promise.all(list.slice(i, i + n).map(fn))); return out; }
module.exports = { settingsOf, whoOf, contexts, fixedOf, yearView, inChunks, exact, mongoose };
