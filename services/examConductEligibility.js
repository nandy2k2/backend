// Exam conduct dashboard: class attendance and admit card eligibility of the students on the exam roll. Pure functions, no database.
const { text, key } = require('./staffGuard'), { semKey, rollKey } = require('./examConductRules');
const round = n => Math.round(n * 10) / 10;
// Class attendance is found by program, semester, course and registration number. x: one student in one course, from the attendance records.
const personKey = x => `${key(x.programcode)}|${semKey(x.semester)}|${key(x.coursecode)}|${key(x.regno)}`;
function attendanceMap(list) { const m = new Map(); for (const x of list) { const k = personKey(x), o = m.get(k) || { held: 0, present: 0 }; o.held += x.held; o.present += x.present; m.set(k, o); } return m; }
// A percentage typed by the user is used before the one from the attendance records.
function figure(entry, map) { const a = map.get(personKey(entry)) || { held: 0, present: 0 }, own = entry.attendancepercent, computed = a.held ? round(a.present / a.held * 100) : null, typed = typeof own === 'number' ? own : null; return { ...a, computed, typed, percent: typed ?? computed }; }
function minimumOf(v) { const t = text(v), n = t === '' ? 75 : Number(t); return Number.isFinite(n) && n >= 1 && n <= 100 ? n : null; }
// Figures of each course, found with its exam roll key.
function byCourse(entries, map, minimum) { const m = new Map(); for (const e of entries) { const k = rollKey(e), o = m.get(k) || { n: 0, known: 0, sum: 0, below: 0 }, p = figure(e, map).percent; o.n++; if (p !== null) { o.known++; o.sum += p; if (p < minimum) o.below++; } m.set(k, o); } return m; }
// Checks what the user sent for the given entries. given: [{id, eligible, percent, reason}]; only the fields that are sent change.
function cleanChanges(given, entries) {
  const by = new Map(entries.map(e => [String(e._id), e])), errors = {}, set = [], seen = new Set();
  for (const x of given) {
    const id = text(x.id), e = by.get(id), put = {}, unset = {}, bad = (f, m) => { errors[`${id}.${f}`] = m; };
    if (!e) { bad('id', 'This student is no longer on the exam roll of these courses'); continue; } if (seen.has(id)) { bad('id', 'This student is repeated'); continue; } seen.add(id);
    if (x.percent !== undefined) { const t = text(x.percent), n = Number(t); if (t === '') { if (typeof e.attendancepercent === 'number') unset.attendancepercent = 1; } else if (!Number.isFinite(n) || n < 0 || n > 100) bad('percent', 'Enter 0 to 100'); else if (round(n) !== e.attendancepercent) put.attendancepercent = round(n); }
    if (x.eligible !== undefined) {
      if (!['Yes', 'No'].includes(x.eligible)) bad('eligible', 'Choose Yes or No'); else if (x.eligible !== (e.admitcardeligible || 'Yes') && e.attended === 'Yes') bad('eligible', 'The student already sat this exam, so this cannot change');
      else { put.admitcardeligible = x.eligible; const r = x.eligible === 'No' ? text(x.reason) : ''; if (r.length > 200) bad('reason', 'Use at most 200 characters'); put.eligibilityreason = r; }
    }
    if (Object.keys(put).length || Object.keys(unset).length) set.push({ id, put, unset, decided: x.eligible !== undefined });
  }
  return { errors, set };
}
module.exports = { attendanceMap, figure, minimumOf, byCourse, cleanChanges, personKey };
