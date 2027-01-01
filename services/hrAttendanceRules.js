// Attendance arithmetic of HR Attendance dashboard new. No database access here. Times are HH:mm, dates are YYYY-MM-DD.
const { text, key, dayOf, num, round } = require('./payrollRules'), { add, half, bool, number, dates, shown } = require('./hrLeaveRules');
const WEEK = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'], MARKS = ['Present', 'Half day', 'Absent', 'On duty'], KINDS = ['Holiday', 'Restricted holiday', 'Vacation', 'Half vacation'];
const mins = t => (/^\d\d:\d\d$/.test(t || '') ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) : null), clock = m => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`;
// 9:5, 09.05, 9:05 AM and Excel fractions all become HH:mm.
function timeOf(v) {
  if (v === undefined || v === null || text(v) === '') return ''; const t = text(v); if (/^0?\.\d+$/.test(t) || t === '0') return clock(Math.round(Number(t) * 1440));
  const m = t.match(/^(\d{1,2})[:.](\d{1,2})(?::\d{1,2})?\s*(am|pm)?$/i); if (!m) return null; let h = Number(m[1]); const n = Number(m[2]); if (m[3]) { if (h < 1 || h > 12) return null; h = h % 12 + (/pm/i.test(m[3]) ? 12 : 0); } return h < 24 && n < 60 ? `${String(h).padStart(2, '0')}:${String(n).padStart(2, '0')}` : null;
}
const DEFAULT = { name: 'Standard policy', mode: 'None', offs: [{ day: 0, weeks: [] }], vacation: 'Day off', halfvacation: 'Half day is enough', missing: 'Half day', deduct: false, absentrate: 1, unset: true };
const weekOfMonth = d => Math.ceil(Number(d.slice(8)) / 7), dow = d => new Date(`${d}T00:00:00Z`).getUTCDay();
const weeklyOff = (policy, date) => (policy.offs || []).some(o => o.day === dow(date) && (!o.weeks?.length || o.weeks.includes(weekOfMonth(date)))), night = p => p.mode === 'Shift' && mins(p.end) !== null && mins(p.end) <= mins(p.start);
// '' on a working day. A half vacation is a working day with half the hours, unless the policy says otherwise.
function offOf(policy, date, holidays) {
  const own = holidays.filter(h => h.from <= date && h.to >= date); if (own.some(h => h.type === 'Holiday')) return 'Holiday'; if (weeklyOff(policy, date)) return 'Weekly off';
  if (own.some(h => h.type === 'Vacation') && policy.vacation !== 'Working day') return 'Vacation'; if (own.some(h => h.type === 'Half vacation') && policy.halfvacation === 'Day off') return 'Vacation'; return '';
}
const worked = (p, a, b) => { const x = mins(a), y = mins(b); if (x === null || y === null) return 0; const m = y >= x ? y - x : night(p) ? y + 1440 - x : 0; return Math.max(0, m - (m > 300 ? p.breakmins || 0 : 0)); };
/* One day. punch: { in, out, mark }. leave: { days, unpaid, name }. */
function dayResult({ policy: p, date, today, punch, off, halfday, leave, joined, left }) {
  const r = { date, in: punch?.in || '', out: punch?.out || '', source: punch?.source || '', remark: punch?.remark || '', hours: 0, late: 0, early: 0, absent: 0, unpaid: 0, comp: 0, off: off || '', leave: leave?.name || '', status: '' };
  if ((joined && date < joined) || (left && date > left)) return { ...r, status: 'Not employed' };
  const m = worked(p, r.in, r.out), any = !!(r.in || r.out || punch?.mark); r.hours = round(m / 60); const full = (p.fullhours || 0) * 60, part = (p.halfhours || 0) * 60;
  if (off && !(leave && leave.days > 0 && !any)) { if (any && punch?.mark !== 'Absent') { r.status = 'Worked on day off'; if (p.compoff && r.source !== 'Login') r.comp = punch?.mark === 'Present' || (p.compfull && m >= p.compfull * 60) ? 1 : punch?.mark === 'Half day' || (p.comphalf && m >= p.comphalf * 60) ? 0.5 : 0; } else r.status = off; return r; }
  const lv = leave?.days || 0; if (lv >= 1) return { ...r, status: leave.unpaid >= 1 ? 'Unpaid leave' : 'Leave', unpaid: leave.unpaid || 0 };
  if (date > today) return { ...r, status: lv ? 'Half leave' : 'Coming' };
  const need = 1 - lv, done = (got, status) => { const gap = Math.max(0, need - Math.min(need, got)); return { ...r, status: lv ? (gap ? 'Half leave, absent' : 'Half leave') : status, absent: gap, unpaid: lv ? leave.unpaid || 0 : 0 }; };
  if (punch?.mark) { r.marked = true; return punch.mark === 'Absent' ? done(0, 'Absent') : punch.mark === 'Half day' ? done(0.5, 'Half day') : done(1, punch.mark); }
  if (p.mode === 'None') return done(1, 'Present');
  if (!any) return date === today ? { ...r, status: 'Not in yet' } : done(0, 'Absent');
  if (p.mode === 'Shift' && !halfday && !lv) { const s = mins(p.start), i = mins(r.in), z = mins(p.end), o = mins(r.out), n = night(p), base = x => (n && x < s - 360 ? x + 1440 : x); if (i !== null) { const d = base(i) - s; if (d > (p.lategrace || 0)) r.late = d; } if (o !== null) { const d = (n ? z + 1440 : z) - base(o); if (d > (p.earlygrace || 0)) r.early = d; } }
  if (!r.in || !r.out) { if (date === today) return { ...r, status: 'In office' }; r.missing = true; return done(p.missing === 'Present' ? 1 : p.missing === 'Absent' ? 0 : 0.5, p.missing === 'Present' ? 'Present' : p.missing === 'Absent' ? 'Absent' : 'Half day'); }
  if (halfday) return done(!part || m >= part ? 1 : 0, !part || m >= part ? 'Present' : 'Absent'); if (lv) return done(!part || m >= part ? need : 0, 'Half leave');
  let got = full && m < full ? (!part || m >= part ? 0.5 : 0) : 1; if (date === today && got < 1) return { ...r, status: 'In office' };
  if (got === 1 && ((p.latehalf && r.late >= p.latehalf) || (p.earlyhalf && r.early >= p.earlyhalf))) { got = 0.5; r.cut = true; } return done(got, got === 1 ? 'Present' : got ? 'Half day' : 'Absent');
}
/* The month of one employee, and what is taken from the salary. */
function month(list, p) {
  const n = { present: 0, half: 0, absent: 0, off: 0, holiday: 0, vacation: 0, leave: 0, unpaid: 0, late: 0, early: 0, missing: 0, comp: 0, hours: 0, sandwich: 0, notemployed: 0, records: 0 }, days = list.map(d => ({ ...d })), work = d => !d.off && !['Not employed', 'Coming', 'Not in yet', 'In office'].includes(d.status);
  // Days off between two absent days count as absent when the policy has the sandwich rule.
  if (p.sandwich) for (let i = 0; i < days.length; i++) { if (!days[i].off || days[i].status === 'Worked on day off') continue; let a = i, b = i; while (a >= 0 && days[a].off) a--; while (b < days.length && days[b].off) b++; if (days[a]?.status === 'Absent' && days[b]?.status === 'Absent' && !days.slice(a + 1, b).some(d => d.status === 'Worked on day off')) { days[i].sandwich = true; n.sandwich += 1; } }
  for (const d of days) {
    if (d.in || d.out || d.marked) n.records += 1; n.hours += d.hours; n.comp += d.comp; if (d.missing) n.missing += 1; n.unpaid += d.unpaid;
    if (d.status === 'Weekly off') n.off += 1; else if (d.status === 'Holiday') n.holiday += 1; else if (d.status === 'Vacation') n.vacation += 1; else if (d.status === 'Worked on day off') n.off += 1; else if (d.status === 'Not employed') n.notemployed += 1;
    else if (/leave/i.test(d.status)) n.leave += /^Half/.test(d.status) ? 0.5 : 1;
    if (work(d) || /^Half leave/.test(d.status)) { n.absent += d.absent; if (!/^(Leave|Unpaid leave)$/.test(d.status)) n.present += Math.max(0, (/^Half leave/.test(d.status) ? 0.5 : 1) - d.absent); if (d.status === 'Half day') n.half += 1; }
    if (d.status === 'In office') n.present += 1; if (d.late && !d.cut) n.late += 1; if (d.early && !d.cut) n.early += 1;
  }
  const why = [], put = (what, days_, note) => { if (days_ > 0) why.push({ what, days: round(days_), note }); }, rate = p.absentrate || 1, units = (c, free, every, each) => (every > 0 && each > 0 ? Math.floor(Math.max(0, c - (free || 0)) / every) * each : 0);
  if (p.deduct) { put('Absent', n.absent * rate, `${round(n.absent)} days${rate !== 1 ? ` at ${rate} times` : ''}`); put('Days off between absent days', n.sandwich, `${n.sandwich} days`); put('Late arrival', units(n.late, p.latefree, p.lateevery, p.latedays), `${n.late} times late, ${p.latefree || 0} allowed`); put('Early leaving', units(n.early, p.earlyfree, p.earlyevery, p.earlydays), `${n.early} times early, ${p.earlyfree || 0} allowed`); }
  put('Unpaid leave', n.unpaid, `${n.unpaid} days approved`); const cut = Math.min(days.length, half(why.reduce((t, w) => t + w.days, 0))), fine = p.deduct ? round(Math.max(0, n.late - (p.latefree || 0)) * (p.latefine || 0)) : 0;
  if (fine) why.push({ what: 'Late fine', days: 0, amount: fine, note: `${Math.max(0, n.late - (p.latefree || 0))} times` }); for (const k of Object.keys(n)) n[k] = round(n[k]); return { days, count: n, cut, fine, why };
}

/* ---------- forms and files ---------- */
function policy(b = {}, others = []) {
  const e = {}, v = { name: text(b.name).slice(0, 80), mode: ['Shift', 'Hours', 'None'].includes(b.mode) ? b.mode : '', start: timeOf(b.start) || '', end: timeOf(b.end) || '', missing: ['Present', 'Half day', 'Absent'].includes(b.missing) ? b.missing : 'Half day', vacation: b.vacation === 'Working day' ? 'Working day' : 'Day off', halfvacation: ['Day off', 'Working day'].includes(b.halfvacation) ? b.halfvacation : 'Half day is enough' };
  if (!v.name) e.name = 'Enter the policy name'; else if (others.some(o => key(o.name) === key(v.name))) e.name = 'Another policy has this name'; if (!v.mode) e.mode = 'Choose how the day is checked';
  for (const k of ['sandwich', 'deduct', 'compoff', 'compauto', 'login', 'face']) v[k] = bool(b[k]); const n = (k, o) => { v[k] = number(e, k, b[k], o); }; for (const k of ['lategrace', 'latehalf', 'earlygrace', 'earlyhalf']) n(k, { max: 600, label: 'minutes' }); n('breakmins', { max: 240, label: 'minutes' }); for (const k of ['latefree', 'lateevery', 'earlyfree', 'earlyevery']) n(k, { max: 31 }); for (const k of ['latedays', 'earlydays']) n(k, { max: 5, half: true, label: 'days' }); n('latefine', { max: 100000, label: 'an amount' }); n('compvalid', { max: 730, label: 'days' });
  for (const k of ['fullhours', 'halfhours', 'comphalf', 'compfull']) { const x = text(b[k]) === '' ? 0 : num(b[k]); if (!(x >= 0 && x <= 24)) e[k] = 'Enter 0 to 24 hours'; v[k] = round(x || 0); } v.absentrate = text(b.absentrate) === '' ? 1 : num(b.absentrate); if (!(v.absentrate >= 0.5 && v.absentrate <= 3)) e.absentrate = 'Enter 0.5 to 3'; else v.absentrate = round(v.absentrate);
  if (v.mode === 'Shift') { if (!v.start) e.start = 'Enter the start time'; if (!v.end) e.end = 'Enter the end time'; else if (v.end === v.start) e.end = 'The end is the same as the start'; else if (v.start) { const long = (mins(v.end) - mins(v.start) + 1440) % 1440 / 60; if (v.fullhours > long) e.fullhours = `The shift has only ${round(long)} hours`; } } else { v.start = ''; v.end = ''; }
  if (v.mode === 'Hours' && !(v.fullhours > 0)) e.fullhours = e.fullhours || 'Enter the hours of a full day'; if (v.fullhours && v.halfhours >= v.fullhours) e.halfhours = e.halfhours || 'This must be less than the full day'; if (v.latehalf && v.latehalf <= v.lategrace) e.latehalf = e.latehalf || 'This must be more than the grace minutes'; if (v.earlyhalf && v.earlyhalf <= v.earlygrace) e.earlyhalf = e.earlyhalf || 'This must be more than the grace minutes';
  if (v.lateevery && !v.latedays) e.latedays = e.latedays || 'Enter the days to cut'; if (!v.lateevery && v.latedays) e.lateevery = e.lateevery || 'Enter after how many times'; if (v.earlyevery && !v.earlydays) e.earlydays = e.earlydays || 'Enter the days to cut'; if (!v.earlyevery && v.earlydays) e.earlyevery = e.earlyevery || 'Enter after how many times';
  if (v.compoff) { if (!(v.compfull > 0)) e.compfull = e.compfull || 'Enter the hours for a full day'; else if (v.comphalf >= v.compfull) e.comphalf = e.comphalf || 'This must be less than the full day'; if (!v.compvalid) e.compvalid = e.compvalid || 'Enter in how many days it must be used'; }
  const seen = new Set(); v.offs = (Array.isArray(b.offs) ? b.offs : []).map(o => ({ day: Number(o?.day), weeks: [...new Set((Array.isArray(o?.weeks) ? o.weeks : []).map(Number))].filter(w => w >= 1 && w <= 5).sort() })).filter(o => Number.isInteger(o.day) && o.day >= 0 && o.day <= 6 && !seen.has(o.day) && seen.add(o.day)); if (v.offs.filter(o => !o.weeks.length).length === 7) e.offs = 'At least one day must be a working day'; return { value: v, errors: e };
}
function holiday(b = {}, { others = [], departments = [] } = {}) {
  const e = {}, v = { name: text(b.name).slice(0, 100), type: KINDS.find(k => key(k) === key(b.type || 'Holiday')) || '', from: dayOf(b.from), to: text(b.to) ? dayOf(b.to) : dayOf(b.from), note: text(b.note).slice(0, 300) }, list = (Array.isArray(b.departments) ? b.departments : text(b.departments).split(/[,;]/)).map(text).filter(x => x && !/^all$/i.test(x)), found = list.map(d => departments.find(x => key(x) === key(d))); v.departments = [...new Set(found.filter(Boolean))];
  if (!v.name) e.name = 'Enter the name'; if (!v.type) e.type = `Use ${KINDS.join(', ')}`; if (!v.from) e.from = 'Enter a valid first day'; if (!v.to) e.to = 'Enter a valid last day'; else if (v.from && v.to < v.from) e.to = 'The last day is before the first day'; else if (v.from && dates(v.from, v.to).length > 120) e.to = 'One entry can have at most 120 days'; if (found.some(x => !x)) e.departments = `Unknown department: ${list.filter((_, i) => !found[i]).join(', ')}`;
  const meets = o => !o.departments?.length || !v.departments.length || o.departments.some(d => v.departments.some(x => key(x) === key(d))), clash = !e.from && !e.to && others.find(o => o.from <= v.to && o.to >= v.from && meets(o) && o.type === v.type); if (clash) e.from = `${clash.name} (${shown(clash.from)}${clash.to !== clash.from ? ` to ${shown(clash.to)}` : ''}) is already on these dates`; return { value: v, errors: e };
}
// One cell of the monthly sheet: 09:05-17:30, 09:05, P, HD, A or OD.
function cellOf(v) {
  const t = text(v); if (!t || t === '-') return null; const mark = { p: 'Present', present: 'Present', hd: 'Half day', 'half day': 'Half day', '1/2': 'Half day', a: 'Absent', ab: 'Absent', absent: 'Absent', od: 'On duty', 'on duty': 'On duty' }[key(t)]; if (mark) return { mark }; if (/^(wo|h|l|off|holiday|leave)$/i.test(t)) return null;
  const parts = t.split(/\s*(?:-|–|to|,|;|\/|\n)\s*/i).filter(Boolean), times = parts.map(timeOf); if (!times.length || times.length > 2 || times.some(x => !x)) return { error: `"${t}" is not a time. Write 09:05-17:30, P, HD, A or OD` }; return { in: times[0], out: times[1] || '' };
}
// A reading after midnight belongs to the night shift that started the day before.
const placed = (p, date, at) => (night(p) && mins(at) <= mins(p.end) + 240 && mins(at) < mins(p.start) - 120 ? add(date, -1) : date);
function merge(day, at, p) { if (!day?.in && !day?.out) return { in: at, out: '' }; const n = night(p), f = t => (n && mins(t) < mins(p.start) - 360 ? mins(t) + 1440 : mins(t)), all = [day.in, day.out, at].filter(Boolean).sort((a, b) => f(a) - f(b)), first = all[0], last = all[all.length - 1]; return { in: first, out: last === first ? '' : last }; }
module.exports = { WEEK, MARKS, KINDS, DEFAULT, mins, clock, timeOf, night, weeklyOff, offOf, worked, dayResult, month, policy, holiday, cellOf, placed, merge, weekOfMonth };
