// Invigilator dashboard: rules for exam duties and UFM cases. Pure functions, no database.
const { text, key, natural, plural } = require('./staffGuard'), { toDate, show } = require('./examConductRules'), { overlaps } = require('./examRoomSeating');
const INCIDENTS = ['Carrying written or printed material', 'Mobile phone or electronic device', 'Copying from another student', 'Helping another student', 'Exchanging answer books', 'Impersonation', 'Misbehaviour with staff', 'Leaving the room without permission', 'Other'];
const ACTIONS = ['Warning', 'Cancel this paper', 'Cancel all papers of this exam', 'Debar from the next exam', 'Refer to the disciplinary committee', 'Other'];
const OPEN = ['Pending', 'Returned'];
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // India

/* ---------- invigilators ---------- */
function cleanPerson(b, person) {
  const errors = {}, max = text(b.maxduties), off = (Array.isArray(b.off) ? b.off : text(b.off).split(/[,;]+/)).map(text).filter(Boolean), dates = off.map(d => toDate(d));
  if (!person) errors.email = text(b.email) ? 'This is not a staff user of this institution' : 'Choose the staff member';
  if (max && (!/^\d+$/.test(max) || Number(max) > 200)) errors.maxduties = 'Enter a number from 1 to 200, or leave it empty';
  const wrong = off.find((d, i) => !dates[i]); if (wrong) errors.off = `${wrong} is not a valid date. Use DD/MM/YYYY`; else if (off.length > 100) errors.off = 'Enter at most 100 dates';
  return { value: { name: text(person?.name), email: key(person?.email), phone: text(person?.phone), department: text(person?.department), maxduties: Number(max) || 0, off: [...new Set(dates.filter(Boolean))].sort(), active: /^no$/i.test(text(b.active)) ? 'No' : 'Yes' }, errors };
}

/* ---------- duties ----------
   duty: { sitting, room, email, name }. One person can be in one room at a time; the same room with two overlapping exams is fine. */
const clash = (duties, email, sitting, room) => duties.find(d => d.email === email && d.room !== room && overlaps(d.sitting, sitting));
const loads = duties => { const m = new Map(); for (const d of duties) m.set(d.email, (m.get(d.email) || 0) + 1); return m; };
function shuffle(list, random) { const l = [...list]; for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; }
function cleanRule(b = {}) {
  const errors = {}, mode = b.mode === 'students' ? 'students' : 'room', count = Number(text(b.count) || (mode === 'room' ? 1 : 30));
  if (!Number.isInteger(count) || count < 1 || count > (mode === 'room' ? 10 : 500)) errors.count = mode === 'room' ? 'Enter 1 to 10 invigilators' : 'Enter 1 to 500 students';
  return { value: { mode, count, keep: b.keep !== false, avoid: b.avoid !== false }, errors };
}
const needOf = (rule, students) => (rule.mode === 'room' ? rule.count : Math.min(10, Math.max(1, Math.ceil(students / rule.count))));
// places: [{ sitting, room, n, courses }]. busy: every other duty of these people. teaches: Map of email to the course codes they teach.
function planDuties(places, people, busy, rule, teaches, random = Math.random) {
  const all = [...busy], load = loads(all), rows = [], gaps = [], order = shuffle(places, random).sort((a, b) => a.sitting.key.localeCompare(b.sitting.key));
  const live = people.filter(p => p.active !== 'No'), result = order.map(p => ({ p, emails: [...(p.now || [])], need: needOf(rule, p.n) })), most = Math.max(0, ...result.map(r => r.need));
  // One invigilator for every room first, then the second one, so a shortage is shared.
  for (let round = 1; round <= most; round++) for (const r of result) {
    if (r.emails.length >= r.need || r.emails.length >= round) continue; const { sitting, room, courses } = r.p;
    const can = shuffle(live, random).filter(x => !r.emails.includes(x.email) && !x.off.includes(sitting.date) && !(x.maxduties && (load.get(x.email) || 0) >= x.maxduties) && !clash(all, x.email, sitting, room) && !(rule.avoid && [...courses].some(c => teaches.get(x.email)?.has(c))));
    const day = e => all.filter(d => d.email === e && d.sitting.date === sitting.date).length, best = can.map(x => ({ x, a: load.get(x.email) || 0, b: day(x.email) })).sort((a, b) => a.a - b.a || a.b - b.b)[0]?.x; if (!best) continue;
    r.emails.push(best.email); all.push({ sitting, room, email: best.email }); load.set(best.email, (load.get(best.email) || 0) + 1);
  }
  for (const r of result) { rows.push({ sitting: r.p.sitting.key, room: r.p.room, emails: r.emails }); if (r.emails.length < r.need) gaps.push({ sitting: r.p.sitting.key, room: r.p.room, short: r.need - r.emails.length }); } return { rows, gaps };
}
// places: Map of "sitting|room" to { sitting, room, label, now }. Returns errors by the same key.
function checkDuties(rows, places, people, busy) {
  const errors = {}, by = new Map(people.map(p => [p.email, p])), all = [...busy], load = loads(busy), day = today();
  for (const r of rows) {
    const id = `${r.sitting}|${r.room}`, p = places.get(id), put = m => { errors[id] = errors[id] || m; }; if (!p) { put('This room has no students at this time. Refresh the page.'); continue; }
    const now = new Set(p.now.map(x => x.email)), fresh = r.emails.filter(e => !now.has(e)), gone = p.now.filter(x => !r.emails.includes(x.email)); if ((fresh.length || gone.length) && p.sitting.date < day) put('This exam day is over, so its duties cannot change');
    if (new Set(r.emails).size !== r.emails.length) put('The same person is added twice'); if (r.emails.length > 10) put('A room can have at most 10 invigilators'); const there = gone.find(x => x.attendance === 'Present'); if (there) put(`${there.name} is marked present for this duty and cannot be removed`);
    for (const e of r.emails) { const x = by.get(e), c = clash(all, e, p.sitting, r.room); if (!now.has(e)) { if (!x || x.active === 'No') { put(`${x?.name || e} is not in the list of invigilators`); continue; } if (x.off.includes(p.sitting.date)) put(`${x.name} is not available on ${show(p.sitting.date)}`); if (x.maxduties && (load.get(e) || 0) >= x.maxduties) put(`${x.name} already has ${plural(x.maxduties, 'duty', 'duties')}, the most allowed`); } if (c) put(`${x?.name || e} has another room at the same time`); all.push({ sitting: p.sitting, room: r.room, email: e }); load.set(e, (load.get(e) || 0) + 1); }
  } return errors;
}

/* ---------- UFM ---------- */
function cleanCase(b) { const errors = {}, value = { incidenttype: INCIDENTS.find(x => key(x) === key(b.incidenttype)) || '', details: typeof b.details === 'string' ? b.details.trim() : '' }; if (!value.incidenttype) errors.incidenttype = 'Choose what happened'; if (value.details.length < 10) errors.details = 'Describe what happened in at least 10 characters'; else if (value.details.length > 2000) errors.details = 'Use at most 2,000 characters'; return { value, errors }; }
function cleanLevel(b, others, person) {
  const errors = {}, value = { level: Number(text(b.level)), levelname: text(b.levelname), approvername: text(person?.name), approveremail: key(person?.email), active: /^no$/i.test(text(b.active)) ? 'No' : 'Yes' };
  if (!Number.isInteger(value.level) || value.level < 1 || value.level > 10) errors.level = 'Enter a level from 1 to 10'; if (value.levelname.length > 60) errors.levelname = 'Use at most 60 characters'; if (!person) errors.approveremail = text(b.approveremail) ? 'This is not a staff user of this institution' : 'Choose the approver';
  else { const twin = others.find(o => key(o.approveremail) === value.approveremail); if (twin) errors.approveremail = `${value.approvername} is already an approver at level ${twin.level}`; } return { value, errors };
}
function stepsFor(levels) { const m = new Map(); for (const l of levels.filter(x => x.active !== 'No')) { const s = m.get(l.level) || { level: l.level, name: '', approvers: [], status: 'Pending' }; s.name = s.name || text(l.levelname); s.approvers.push({ name: l.approvername, email: key(l.approveremail) }); m.set(l.level, s); } return [...m.values()].sort((a, b) => a.level - b.level); }
// Who can decide now: the approvers saved with the case and those of the same level today, but never the person who reported it.
function mayDecide(c, levels, email) { const s = c.steps?.[c.step], e = key(email); return c.approval === 'Pending' && !!s && key(c.invigilatoremail) !== e && (s.approvers.some(p => key(p.email) === e) || levels.some(l => l.active !== 'No' && l.level === s.level && key(l.approveremail) === e)); }
module.exports = { INCIDENTS, ACTIONS, OPEN, today, cleanPerson, clash, loads, cleanRule, needOf, planDuties, checkDuties, cleanCase, cleanLevel, stepsFor, mayDecide, natural };
