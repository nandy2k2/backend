// Exam conduct dashboard: rules for the exam timetable, seat numbers and short codes. Pure functions, no database.
const { text, key, natural, plural } = require('./staffGuard'), { toDate, show } = require('./examConductRules');

/* ---------- time of an exam ---------- */
const pad = n => String(n).padStart(2, '0'), minutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
// "10:00 AM", "10.30 am", "14:00" and Excel's part of a day become 24 hour time.
function toTime(v) {
  const t = text(v); if (/^0?\.\d+$/.test(t)) { const m = Math.round(Number(t) * 1440); return m < 1440 ? `${pad(Math.floor(m / 60))}:${pad(m % 60)}` : ''; }
  const m = /^(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*(?:m\.?)?$/i.exec(t); if (!m || (!m[2] && !m[3])) return ''; let h = Number(m[1]); const min = Number(m[2] || 0); if (min > 59 || h > 23 || (m[3] && (h < 1 || h > 12))) return '';
  if (m[3]) h = (h % 12) + (/p/i.test(m[3]) ? 12 : 0); return `${pad(h)}:${pad(min)}`;
}
const clock = t => { const h = Number(t.slice(0, 2)); return `${h % 12 || 12}:${t.slice(3)} ${h < 12 ? 'AM' : 'PM'}`; };
const slotText = (start, end) => `${clock(start)} - ${clock(end)}`; // the form used by the other examination pages
function parseSlot(v) { const l = text(v).split(/\s*(?:-|–|—|\bto\b)\s*/i); if (l.length !== 2) return null; const start = toTime(l[0]), end = toTime(l[1]); return start && end && start < end ? { start, end } : null; }
function together(a, b) { if (a.date !== b.date) return false; if (a.start && b.start) return minutes(a.start) < minutes(b.end) && minutes(b.start) < minutes(a.end); return key(a.slot) === key(b.slot); }

/* ---------- which courses share students ---------- */
// With students on the exam roll of both courses the roll decides; otherwise two compulsory courses of a class share its students.
function shares(a, b) {
  if (a.id === b.id) return 0; const x = a.regnos, y = b.regnos; if (x?.size && y?.size) { const [s, l] = x.size < y.size ? [x, y] : [y, x]; let n = 0; for (const r of s) if (l.has(r)) n++; return n; }
  return a.class === b.class && !a.elective && !b.elective && key(a.coursecode) !== key(b.coursecode) ? -1 : 0;
}
const shareTable = list => { const m = new Map(); return (a, b) => { const k = a.id < b.id ? `${a.id}\n${b.id}` : `${b.id}\n${a.id}`; if (!m.has(k)) m.set(k, shares(a, b)); return m.get(k); }; };
const clashText = (a, b, n) => `${n > 0 ? plural(n, 'student has', 'students have') : 'The same class has'} ${b.course} (${b.coursecode}${key(a.examcode) === key(b.examcode) ? '' : `, ${b.examcode}`}) at this time`;
const holidayOf = (c, date, holidays) => holidays.find(h => h.date === date && [['programcode', c.programcode], ['regulation', c.regulation]].every(([f, v]) => !key(h[f]) || key(h[f]) === key(v)) && (!key(h.semester) || key(h.semester) === key(c.semester) || h.semkey === c.semkey));
const sunday = d => new Date(`${d}T00:00:00Z`).getUTCDay() === 0;

// Checks a whole timetable. rows: courses with date, start and end; others: courses outside the list that already have a date.
function checkTimetable(rows, others, holidays) {
  const errors = {}, warnings = [], set = rows.filter(r => r.date), share = shareTable(), set2 = new Map(); for (const r of [...set, ...others]) { if (!set2.has(r.date)) set2.set(r.date, []); set2.get(r.date).push(r); }
  for (const r of set) {
    if (r.from && r.date < r.from || r.to && r.date > r.to) { errors[`${r.id}.date`] = `The exam runs from ${show(r.from)} to ${show(r.to)}`; continue; }
    for (const o of set2.get(r.date)) { if (o === r || !together(r, o)) continue; const n = share(r, o); if (n) { errors[`${r.id}.date`] = clashText(r, o, n); break; } }
    const h = holidayOf(r, r.date, holidays); if (h) warnings.push(`${r.course} (${r.coursecode}) is on ${show(r.date)}, a holiday${h.name ? `: ${h.name}` : ''}`); else if (sunday(r.date)) warnings.push(`${r.course} (${r.coursecode}) is on ${show(r.date)}, a Sunday`);
  }
  return { errors, warnings };
}
// What the screen sent for one course.
function cleanEntry(x) {
  const e = {}, blank = !text(x.date) && !text(x.start) && !text(x.end), v = { date: toDate(x.date), start: toTime(x.start), end: toTime(x.end) }; if (blank) return { clear: true, errors: e };
  if (!text(x.date)) e.date = 'Enter the exam date'; else if (!v.date) e.date = 'Enter a valid date'; if (!text(x.start)) e.start = 'Enter the start time'; else if (!v.start) e.start = 'Enter a valid time'; if (!text(x.end)) e.end = 'Enter the end time'; else if (!v.end) e.end = 'Enter a valid time'; else if (v.start && v.end <= v.start) e.end = 'Must be after the start time';
  return { ...v, slot: v.start && v.end ? slotText(v.start, v.end) : '', errors: e };
}
// Dates, days and slots the user allows for an automatic or AI timetable.
function cleanPlan(b) {
  const e = {}, from = toDate(b.from), to = toDate(b.to), days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))], gap = Number(b.gap || 0), perday = Number(b.perday || 1), slots = [];
  if (!from) e.from = 'Enter the first date'; if (!to) e.to = 'Enter the last date'; else if (from && to < from) e.to = 'Must be on or after the first date'; else if (from && (new Date(to) - new Date(from)) / 864e5 > 200) e.to = 'Choose at most 200 days';
  if (!days.length) e.days = 'Choose at least one day'; if (!Number.isInteger(gap) || gap < 0 || gap > 15) e.gap = 'Enter 0 to 15'; if (!Number.isInteger(perday) || perday < 1 || perday > 4) e.perday = 'Enter 1 to 4'; const list = Array.isArray(b.slots) ? b.slots.slice(0, 6) : []; if (!list.length) e.slots = 'Add at least one time';
  list.forEach((s, i) => { const start = toTime(s?.start), end = toTime(s?.end); if (!start) e[`slots.${i}.start`] = 'Enter the start time'; if (!end) e[`slots.${i}.end`] = 'Enter the end time'; else if (start && end <= start) e[`slots.${i}.end`] = 'Must be after the start time'; if (start && end && start < end) { if (slots.some(o => o.start === start && o.end === end)) e[`slots.${i}.start`] = 'This time is repeated'; slots.push({ start, end, slot: slotText(start, end) }); } });
  return { value: { from, to, days, gap, perday, slots }, errors: e };
}
const daysOf = p => { const out = []; for (let d = new Date(`${p.from}T00:00:00Z`); d.toISOString().slice(0, 10) <= p.to; d.setUTCDate(d.getUTCDate() + 1)) if (p.days.includes(d.getUTCDay())) out.push(d.toISOString().slice(0, 10)); return out; };
const apart = (a, b) => Math.abs(new Date(a) - new Date(b)) / 864e5;

// Gives every course the earliest date and time without a clash. The same course code of several programs is held together where possible.
// fixed: courses that keep their time; wishes: what the AI proposed, used where it is allowed.
function makeTimetable(courses, fixed, holidays, p, wishes = new Map()) {
  const placed = [...fixed], share = shareTable(), dates = daysOf(p), out = new Map(), every = dates.flatMap(date => p.slots.map(s => ({ date, ...s })));
  const why = (c, at) => {
    if (c.from && at.date < c.from || c.to && at.date > c.to) return 'outside the exam dates'; if (holidayOf(c, at.date, holidays)) return 'a holiday'; let day = 0;
    for (const o of placed) { if (o.id === c.id || !share(c, o)) continue; if (together({ ...c, ...at }, o)) return `at the same time as ${o.coursecode}`; if (o.date === at.date) { if (++day >= p.perday) return `${o.coursecode} is on the same day`; } else if (p.gap && apart(o.date, at.date) <= p.gap) return `too close to ${o.coursecode}`; } return '';
  };
  const place = (l, at, by, note = '') => { for (const c of l) { const x = { ...c, ...at }; placed.push(x); out.set(c.id, { id: c.id, ...at, by, note }); } }, left = [];
  for (const c of courses) { const w = wishes.get(c.id); if (!w) { left.push(c); continue; } const reason = !dates.includes(w.date) || !p.slots.some(s => s.slot === w.slot) ? 'not one of your dates and times' : why(c, w); if (reason) left.push({ ...c, moved: `AI chose ${show(w.date)}, ${reason}` }); else place([c], { date: w.date, start: w.start, end: w.end, slot: w.slot }, 'ai', w.note); }
  const units = new Map(); for (const c of left) { const k = `${key(c.coursecode)}|${c.from}|${c.to}`; if (!units.has(k)) units.set(k, []); units.get(k).push(c); }
  const weight = l => l.reduce((n, c) => n + courses.filter(o => share(c, o)).length, 0); // the hardest to place goes first
  for (const l of [...units.values()].map(l => [l, weight(l)]).sort((a, b) => b[1] - a[1] || natural(a[0][0].semester, b[0][0].semester) || natural(a[0][0].coursecode, b[0][0].coursecode)).map(x => x[0])) {
    const at = every.find(s => l.every(c => !why(c, s))); if (at) { place(l, at, 'auto', l.length === 1 ? l[0].moved || '' : ''); continue; }
    for (const c of l) { const one = every.find(s => !why(c, s)); if (one) place([c], one, 'auto', c.moved || ''); else out.set(c.id, { id: c.id, date: '', start: '', end: '', slot: '', by: '', note: 'No free date and time. Add days or times, or lower the gap.' }); }
  }
  return courses.map(c => out.get(c.id));
}
// The question for the AI. It gets courses, dates and numbers of students, never names or reg nos.
function timetablePrompt(courses, holidays, p, note) {
  const share = shareTable(), dates = daysOf(p).filter(d => !holidays.some(h => h.date === d && !key(h.programcode) && !key(h.semester) && !key(h.regulation))), n = new Map(courses.map((c, i) => [c.id, i + 1]));
  const system = 'You plan the timetable of college examinations. Reply with one JSON array and nothing else, one item for each course: {"n":1,"date":"YYYY-MM-DD","slot":1,"note":"short reason, at most 12 words"}. Use only the dates and slot numbers given. Courses that share students must never have the same date and slot, and should be on different days. Hold the same course code of several programs at the same time when possible. Spread the harder papers of a class over the period.';
  const message = `Dates: ${dates.join(', ')}\nSlots:\n${p.slots.map((s, i) => `${i + 1}. ${s.slot}`).join('\n')}\nPapers a day for one class: at most ${p.perday}\nFree days between two papers of a class: ${p.gap}\n\nCourses:\n${courses.map((c, i) => `${i + 1}. ${c.course} (${c.coursecode}), ${c.programcode}, semester ${c.semester}, ${c.coursetype}, ${c.count} students${c.from ? `, only from ${c.from} to ${c.to}` : ''}; shares students with: ${courses.filter(o => share(c, o)).map(o => n.get(o.id)).join(', ') || 'none'}`).join('\n')}\n\nWishes of the examination office: ${text(note).slice(0, 2000) || 'none'}`;
  return { system, message, dates };
}
function readWishes(list, courses, p) { const m = new Map(); for (const x of list) { const c = courses[Number(x.n) - 1], s = p.slots[Number(x.slot) - 1], date = toDate(x.date); if (c && s && date && !m.has(c.id)) m.set(c.id, { date, ...s, note: text(x.note).slice(0, 120) }); } return m; }

/* ---------- seat numbers ---------- */
const SEAT = /^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,29}$/, ORDER = { regno: x => [x.regno], student: x => [x.student, x.regno], section: x => [x.section, x.regno] };
// One line for each student of an exam (by "exam"), or for each student of a course (by "course").
function people(entries, by) {
  const m = new Map(); for (const e of entries) { const k = [key(e.examcode), ...(by === 'course' ? [key(e.programcode), e.semkey, key(e.coursecode)] : []), key(e.regno)].join('|'); if (!m.has(k)) m.set(k, { key: k, space: k.split('|').slice(0, -1).join('|'), examcode: e.examcode, exam: e.exam, program: e.program, programcode: e.programcode, semester: e.semester, regno: e.regno, student: e.student, section: text(e.section), course: by === 'course' ? e.course : '', coursecode: by === 'course' ? e.coursecode : '', entries: [], seats: new Set(), locked: false }); const p = m.get(k); p.entries.push(e); if (text(e.seatno)) p.seats.add(text(e.seatno)); if (e.locked) p.locked = true; }
  return [...m.values()].map(p => ({ ...p, seatno: [...p.seats][0] || '', mixed: p.seats.size > 1, missing: p.entries.filter(e => !text(e.seatno)).length }));
}
function cleanSeats(b) {
  const e = {}, v = { by: b.by === 'course' ? 'course' : 'exam', prefix: text(b.prefix), start: Number(b.start), digits: Number(b.digits || 0), order: ORDER[b.order] ? b.order : 'regno', code: b.code === true, restart: b.restart === true, replace: b.replace === true };
  if (v.prefix && !/^[A-Za-z0-9][A-Za-z0-9 ./_-]{0,11}$/.test(v.prefix)) e.prefix = 'Use at most 12 letters, numbers, - _ . /'; if (!/^\d{1,9}$/.test(text(b.start)) || v.start < 1) e.start = 'Enter a number from 1'; if (!Number.isInteger(v.digits) || v.digits < 0 || v.digits > 10) e.digits = 'Enter 1 to 10'; return { value: v, errors: e };
}
// The next free numbers. A student who already has a number keeps it, also for courses added later.
function giveSeats(list, v) {
  const used = new Map(), space = p => (v.by === 'exam' && !v.restart ? '*' : p.space), take = p => { const s = space(p); if (!used.has(s)) used.set(s, { taken: new Set(), n: v.start }); return used.get(s); }, keep = p => p.seatno && (p.locked || !v.replace), out = [], kept = list.filter(keep);
  for (const p of kept) take(p).taken.add(key(p.seatno));
  const fresh = list.filter(p => !keep(p)).sort((a, b) => natural(a.examcode, b.examcode) || natural(a.programcode, b.programcode) || natural(a.semester, b.semester) || natural(a.coursecode, b.coursecode) || ORDER[v.order](a).map((x, i) => natural(x, ORDER[v.order](b)[i])).find(Boolean) || 0);
  for (const p of fresh) { const u = take(p); let seat; do seat = `${v.prefix}${v.code ? `${p.programcode}-` : ''}${String(u.n++).padStart(v.digits, '0')}`; while (u.taken.has(key(seat))); u.taken.add(key(seat)); out.push({ ...p, seatno: seat }); }
  return { set: [...out, ...kept.filter(p => p.missing || p.mixed)], fresh: out.length, kept: kept.length, locked: kept.filter(p => p.locked && v.replace).length };
}
// Numbers typed by hand: checked against each other and against the students who are not in the list sent.
function checkSeats(list, rows) {
  const by = new Map(list.map(p => [p.key, p])), errors = {}, set = [], next = new Map(list.map(p => [p.key, key(p.seatno)]));
  for (const r of rows) { const p = by.get(text(r.key)), seat = text(r.seatno).toUpperCase(); if (!p) { errors[text(r.key)] = 'This student is no longer on the exam roll'; continue; } if (seat && !SEAT.test(seat)) { errors[p.key] = 'Use at most 30 letters, numbers, - _ . /'; continue; } if (key(seat) === key(p.seatno) && !p.mixed && !(seat && p.missing)) continue; if (p.locked && p.seatno && key(seat) !== key(p.seatno)) { errors[p.key] = 'Attendance is marked, so this number cannot change'; continue; } next.set(p.key, key(seat)); set.push({ ...p, seatno: seat }); }
  const owner = new Map(); for (const p of list) { const s = next.get(p.key); if (!s) continue; const k = `${p.space}|${s}`; if (owner.has(k)) { const o = owner.get(k); for (const [x, y] of [[p, o], [o, p]]) if (set.some(z => z.key === x.key)) errors[x.key] ||= `Also given to ${y.student} (${y.regno})`; } else owner.set(k, p); }
  return { set, errors };
}
module.exports = { toTime, slotText, parseSlot, together, shares, checkTimetable, cleanEntry, cleanPlan, makeTimetable, timetablePrompt, readWishes, people, cleanSeats, giveSeats, checkSeats, holidayOf, daysOf };
