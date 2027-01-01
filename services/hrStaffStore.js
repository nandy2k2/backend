// Shared reads of HR Leave dashboard new and HR Attendance dashboard new: employees, policies, holidays, balances and months.
const User = require('../Models/user'), M = require('../Models/hrstaffds'), L = require('./hrLeaveRules'), A = require('./hrAttendanceRules'), R = require('./payrollRules'), { dateOf } = require('./employeeRecord');
const { text, key } = R, { uniq, fail } = require('./staffGuard'), NOT = /^(student|parent|all|sysadmin|alumni|vendor)$/i, FIELDS = 'name email department designation role phone status excluded joiningdate gender biometricid isresigned lastworkingday isretired actualretirementdate regno photo';
const person = u => { const left = /^yes$/i.test(text(u.isresigned)) || /^yes$/i.test(text(u.isretired)) ? dateOf(u.lastworkingday) || dateOf(u.actualretirementdate) : dateOf(u.lastworkingday); return { empid: key(u.email), id: String(u._id), employee: text(u.name), department: text(u.department), designation: text(u.designation), role: text(u.role), mobile: text(u.phone), regno: text(u.regno), gender: text(u.gender), biometricid: text(u.biometricid), joined: R.dayOf(u.joiningdate), left, active: Number(u.status) !== 0 && !/^yes$/i.test(text(u.excluded)) }; };
const people = async (colid, empid) => (await User.find({ colid, role: { $not: NOT }, ...(empid ? { email: new RegExp(`^${empid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } : {}) }).select(FIELDS).sort({ name: 1 }).lean()).filter(u => text(u.email)).map(person);
const DEFAULTS = { yearstart: '01', clubdefault: 'Allow', clubgap: true, facematch: 90 }, settings = async colid => ({ ...DEFAULTS, ...(await M.Setting.findOne({ colid }).lean() || {}) });
const log = (a, part, action, detail) => M.Log.create({ colid: a.colid, part, action, detail: text(detail).slice(0, 500), user: a.email, name: a.name }).catch(e => console.error('HR log', e));
const SCOPES = ['Employee', 'Designation', 'Department', 'All'], match = { Employee: u => u.empid, Designation: u => key(u.designation), Department: u => key(u.department), All: () => '' };
// The closest rule wins: employee, then designation, then department, then everybody.
const closest = (rows, u, date) => { for (const s of SCOPES) { const own = rows.filter(r => r.scope === s && r.key === match[s](u) && (!date || !r.from || r.from <= date)); if (own.length) return own.sort((a, b) => (b.from || '').localeCompare(a.from || ''))[0]; } return null; };
const masters = list => ({ departments: uniq(list.map(u => u.department)), designations: uniq(list.map(u => u.designation)), roles: uniq(list.map(u => u.role)) });
// Where a rule applies: shared by the approval hierarchy and the attendance policies.
function scopeOf(b, list) { const e = {}, scope = SCOPES.find(s => key(s) === key(b.scope)) || ''; let value = ''; if (!scope) e.scope = 'Choose where this applies'; else if (scope !== 'All') { const v = key(b.value), m = masters(list); if (scope === 'Employee') { const u = list.find(x => x.empid === v); value = u ? u.empid : ''; } else value = m[scope === 'Department' ? 'departments' : 'designations'].find(x => key(x) === v) || ''; if (!value) e.value = text(b.value) ? `${text(b.value)} was not found` : `Choose the ${scope.toLowerCase()}`; } return { scope, value, key: key(value), errors: e }; }

/* ---------- policy and days off ---------- */
async function calendar(colid, from, to) {
  const [policies, links, holidays] = await Promise.all([M.Policy.find({ colid }).lean(), M.PolicyFor.find({ colid }).lean(), M.Holiday.find({ colid, from: { $lte: to }, to: { $gte: from } }).sort({ from: 1 }).lean()]), by = new Map(policies.map(p => [String(p._id), p]));
  const policyOf = (u, date) => by.get(String(closest(links.filter(l => by.has(l.policyid)), u, date)?.policyid)) || A.DEFAULT, mine = u => holidays.filter(h => !h.departments?.length || h.departments.some(d => key(d) === key(u.department)));
  return { policies, links, holidays, policyOf, mine, off: u => { const own = mine(u), memo = new Map(); return date => { if (!memo.has(date)) memo.set(date, A.offOf(policyOf(u, date), date, own)); return memo.get(date); }; } };
}

/* ---------- leave balances ---------- */
async function leaveSetup(colid) { const [cats, quotas, clubs, chains, set] = await Promise.all([M.Category.find({ colid }).sort({ createdAt: 1 }).lean(), M.Quota.find({ colid }).lean(), M.Club.find({ colid }).lean(), M.Chain.find({ colid }).lean(), settings(colid)]); return { cats: cats.map(c => ({ ...c, _id: String(c._id) })), quotas, clubs, chains, settings: set }; }
const quotaOf = (setup, cat, u) => setup.quotas.find(q => q.categoryid === cat._id && q.key === key(u.designation));
async function movements(colid, setup, year, empid) {
  const r = L.yearRange(year, setup.settings.yearstart), one = empid ? { empid } : {}, comp = setup.cats.filter(c => c.compoff).map(c => c._id);
  const [credits, apps, comps] = await Promise.all([M.Credit.find({ colid, year, ...one }).lean(), M.Application.find({ colid, ...one, status: { $in: ['Pending', 'Approved'] }, $or: [{ from: { $lte: r.to }, to: { $gte: r.from } }, { categoryid: { $in: comp } }] }).select('-files.data').lean(), comp.length ? M.Request.find({ colid, kind: 'Comp off', status: 'Approved', days: { $gt: 0 }, ...one }).lean() : []]), group = list => { const m = new Map(); for (const x of list) { if (!m.has(x.empid)) m.set(x.empid, []); m.get(x.empid).push(x); } return m; };
  return { range: r, credits: group(credits), apps: group(apps), comps: group(comps) };
}
// All credits and uses of one category, as the balance arithmetic needs them.
function account(setup, mv, u, cat, year, at, skip) {
  const q = quotaOf(setup, cat, u), given = L.entitlement(cat, q?.days, { year, start: setup.settings.yearstart, joined: u.joined, at }), own = (mv.credits.get(u.empid) || []).filter(c => c.categoryid === cat._id), apps = (mv.apps.get(u.empid) || []).filter(a => a.categoryid === cat._id && String(a._id) !== skip && (cat.compoff || a.year === year));
  const credits = cat.compoff ? [...(mv.comps.get(u.empid) || []).map(c => ({ kind: 'Comp off', days: c.days, from: c.date, expires: c.expires })), ...own.map(c => ({ kind: c.kind, days: c.days, from: c.from, expires: c.expires }))] : [{ kind: 'Entitlement', days: given, from: mv.range.from, expires: mv.range.to }, ...own.map(c => ({ kind: c.kind, days: c.days, from: c.from || mv.range.from, expires: c.expires || mv.range.to }))];
  return { quota: q, given, own, apps, credits, uses: apps.map(a => ({ from: a.from, days: a.days })) };
}
const total = (list, f) => list.reduce((t, x) => t + (f(x) || 0), 0);
function balanceRow(setup, mv, u, cat, year, at) {
  const x = account(setup, mv, u, cat, year, at), b = L.balance(x.credits, x.uses, at), sum = k => total(x.own.filter(c => c.kind === k), c => c.days), taken = total(x.apps.filter(a => a.status === 'Approved'), a => a.days), pending = total(x.apps.filter(a => a.status === 'Pending'), a => a.days);
  return { categoryid: cat._id, name: cat.name, code: cat.code, color: cat.color, paid: cat.paid, compoff: cat.compoff, given: cat.compoff ? total(x.credits.filter(c => c.kind === 'Comp off'), c => c.days) : x.given, carried: sum('Carry forward'), opening: sum('Opening'), adjusted: sum('Adjustment'), taken, pending, available: cat.paid ? b.available : null, lapsed: b.lapsed, expiring: b.expiring };
}
const allowed = (cat, u) => cat.active && (cat.gender === 'All' || (cat.gender === 'Women' ? /^(f|w)/i : /^m/i).test(u.gender));
async function balances(colid, list, year, at, setup) { const s = setup || await leaveSetup(colid), mv = await movements(colid, s, year, list.length === 1 ? list[0].empid : ''); const r = mv.range, when = at < r.from ? r.from : at > r.to ? r.to : at; return list.map(u => ({ ...u, balances: s.cats.filter(c => allowed(c, u)).map(c => balanceRow(s, mv, u, c, year, when)) })); }
const chainOf = (setup, u) => { const c = closest(setup.chains, u); return { chain: c, steps: (c?.steps || []).filter(s => key(s.email) !== u.empid) }; };

/* ---------- attendance of a range ---------- */
async function attendance(colid, from, to, list) {
  const today = R.today(), one = list.length === 1 ? { empid: list[0].empid } : {}, [cal, days, apps] = await Promise.all([calendar(colid, from, to), M.Day.find({ colid, ...one, date: { $gte: from, $lte: to } }).lean(), M.Application.find({ colid, ...one, status: 'Approved', from: { $lte: to }, to: { $gte: from } }).select('empid category paid detail').lean()]), punches = new Map(days.map(d => [`${d.empid}|${d.date}`, d])), leaves = new Map();
  for (const a of apps) for (const d of a.detail || []) if (d.days > 0 && d.date >= from && d.date <= to) { const k = `${a.empid}|${d.date}`, o = leaves.get(k) || { days: 0, unpaid: 0, name: '' }; o.days += d.days; if (!a.paid) o.unpaid += d.days; o.name = o.name && o.name !== a.category ? `${o.name}, ${a.category}` : a.category; leaves.set(k, o); }
  const all = L.dates(from, to), rows = list.map(u => { const off = cal.off(u), half = cal.mine(u).filter(h => h.type === 'Half vacation'), base = cal.policyOf(u, to < today ? to : today); return { ...u, policy: base.name, unset: !!base.unset, ...A.month(all.map(date => { const p = cal.policyOf(u, date); return A.dayResult({ policy: p, date, today, punch: punches.get(`${u.empid}|${date}`), off: off(date), halfday: p.halfvacation === 'Half day is enough' && half.some(h => h.from <= date && h.to >= date), leave: leaves.get(`${u.empid}|${date}`), joined: u.joined, left: u.left }); }), base) }; });
  // A working day on which nobody has a record is probably a missing file, not a strike.
  const empty = all.filter(d => d < today && rows.some(r => r.days.some(x => x.date === d && x.absent > 0)) && !days.some(x => x.date === d)); return { rows, cal, today, empty };
}
// Comp off comes from the attendance itself: work on a day off makes a request, or a credit when the policy approves it automatically.
async function syncComp(a, pairs) {
  const by = new Map(); for (const [empid, date] of pairs) { if (!by.has(empid)) by.set(empid, new Set()); by.get(empid).add(date); } if (!by.size) return;
  const list = (await people(a.colid)).filter(u => by.has(u.empid)), every = [...by.values()].flatMap(s => [...s]).sort(); if (!list.length) return; const from = every[0], to = every[every.length - 1], { rows, cal } = await attendance(a.colid, from, to, list), old = new Map((await M.Request.find({ colid: a.colid, kind: 'Comp off', empid: { $in: list.map(u => u.empid) }, date: { $gte: from, $lte: to } }).lean()).map(r => [`${r.empid}|${r.date}`, r]));
  for (const u of rows) for (const d of u.days) {
    if (!by.get(u.empid).has(d.date)) continue; const o = old.get(`${u.empid}|${d.date}`), p = cal.policyOf(u, d.date), auto = r => r.status === 'Pending' || r.by === 'Policy'; if (o && !auto(o)) continue;
    if (!d.comp) { if (o) await M.Request.deleteOne({ _id: o._id, $or: [{ status: 'Pending' }, { by: 'Policy' }] }); continue; }
    const set = { employee: u.employee, department: u.department, days: d.comp, reason: `Worked ${d.in || ''}${d.out ? ` to ${d.out}` : ''} on ${d.off.toLowerCase()}`, expires: L.add(d.date, p.compvalid || 90), ...(p.compauto ? { status: 'Approved', by: 'Policy', at: new Date() } : { status: 'Pending', by: '' }), user: a.email };
    await M.Request.updateOne({ colid: a.colid, kind: 'Comp off', empid: u.empid, date: d.date }, { $set: set }, { upsert: true });
  }
}
// rows: { empid, date, in, out, mark, remark }. merge adds one reading to the day; otherwise the day is replaced.
async function saveDays(a, rows, source) {
  const ops = rows.map(r => ({ updateOne: { filter: { colid: a.colid, empid: r.empid, date: r.date }, update: r.clear ? { $set: { in: '', out: '', mark: '', remark: text(r.remark), source: '', user: a.email } } : { $set: { in: r.in || '', out: r.out || '', mark: r.mark || '', remark: text(r.remark).slice(0, 200), source, user: a.email }, $push: { punches: { $each: [r.in, r.out].filter(Boolean).map(at => ({ at, source })), $slice: -20 } } }, upsert: true } })); for (let i = 0; i < ops.length; i += 1000) await M.Day.bulkWrite(ops.slice(i, i + 1000), { ordered: false }); await syncComp(a, rows.map(r => [r.empid, r.date]));
}
// One reading from a face check or a login. A day entered by HR is not changed.
async function reading(a, u, source, onlyOut) {
  const { locked } = require('./ledgerFromStructure'), now = new Date(Date.now() + 330 * 60000).toISOString(), at = now.slice(11, 16), today = now.slice(0, 10), cal = await calendar(a.colid, L.add(today, -1), today), p = cal.policyOf(u, today), date = A.placed(p, today, at);
  return locked(`${a.colid}|hrday|${u.empid}`, async () => { const d = await M.Day.findOne({ colid: a.colid, empid: u.empid, date }).lean(); if (d?.mark || d?.source === 'Manual' || d?.source === 'Correction') return { date, at, kept: true, in: d.in, out: d.out }; if (source === 'Login' && d?.source && d.source !== 'Login') return { date, at, kept: true, in: d.in, out: d.out }; if (onlyOut && !d?.in) return { date, at, kept: true }; const m = A.merge(d, at, p); await M.Day.updateOne({ colid: a.colid, empid: u.empid, date }, { $set: { ...m, source: d?.source && d.source !== 'Login' && source === 'Login' ? d.source : source, user: a.email }, $push: { punches: { $each: [{ at, source }], $slice: -20 } } }, { upsert: true }); if (cal.off(u)(date)) await syncComp(a, [[u.empid, date]]); return { date, at, ...m, policy: p }; });
}
module.exports = { M, L, A, R, text, key, fail, uniq, person, people, settings, log, closest, masters, scopeOf, calendar, leaveSetup, quotaOf, movements, account, balances, allowed, chainOf, attendance, syncComp, saveDays, reading, SCOPES };
