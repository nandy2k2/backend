// Ayurveda Practical and grace marks: pure rules (no database access).
const { fail, r2 } = require('./ayurvedaExamRules'), { text, same } = require('./preExamAyurvedaRules'), { window: dates } = require('./postExamAyurvedaRules');
const roles = { 1: 'External', 2: 'Internal' }, num = v => (v === '' || v === null || v === undefined ? NaN : Number(v)), half = n => Number.isInteger(n * 2);
const marked = s => Object.keys(s?.entries || {}).filter(k => s.entries[k]?.status);

function cleanPractical(input, { staff, students, old, sheets = [] }) {
  const out = { ...dates(input, 'Marks entry'), passpercent: num(input.passpercent), max1: num(input.max1), max2: null, method: input.method };
  const list = Array.isArray(input.examiners) ? input.examiners : [], two = list.some(x => Number(x.slot) === 2), max = (v, label) => { if (!(v > 0 && v <= 1000 && half(v))) throw fail(`${label} must be more than 0 and at most 1000, in whole or half marks`); };
  if (!(out.passpercent >= 0 && out.passpercent <= 100)) throw fail('Pass percentage must be between 0 and 100');
  if (!['average', 'add'].includes(out.method)) throw fail('Choose how the marks of the two examiners are combined');
  max(out.max1, 'Maximum marks');
  if (two && out.method === 'add') { out.max2 = num(input.max2); max(out.max2, 'Maximum marks of the internal examiner'); } else if (two) out.max2 = out.max1;
  if (list.length > 60) throw fail('Add at most 60 examiners to a course');
  const sheetOf = id => sheets.find(s => s.allotid === String(id)), people = new Map(staff.map(u => [String(u.email).trim().toLowerCase(), u])), known = new Map(students.map(s => [s.studentid, s]));
  const bySlot = { 1: new Map(), 2: new Map() }, byPerson = new Set(), seen = new Set();
  out.examiners = list.map(x => {
    const slot = Number(x.slot), email = text(x.email).toLowerCase(), person = people.get(email), before = x.id ? old?.examiners.find(e => String(e._id) === String(x.id)) : null, role = roles[slot];
    if (!role) throw fail('Examiner must be External or Internal');
    if (!person) throw fail(`Choose the ${role.toLowerCase()} examiner from the staff users of this institution`);
    if (x.id && (!before || before.slot !== slot)) throw fail('This allocation was changed by someone else. Reload and try again.', 409);
    if (seen.has(`${slot}|${email}`)) throw fail(`${person.name} is listed twice as ${role.toLowerCase()} examiner`); seen.add(`${slot}|${email}`);
    const ids = [...new Set((Array.isArray(x.students) ? x.students : []).map(String))];
    if (!ids.length) throw fail(`Select at least one student for ${person.name}`);
    for (const id of ids) {
      const s = known.get(id); if (!s) throw fail('A selected student is not approved for this course. Reload and try again.');
      if (bySlot[slot].has(id)) throw fail(`${s.regno} is already allocated to ${bySlot[slot].get(id)}`, 409); bySlot[slot].set(id, person.name);
      if (byPerson.has(`${email}|${id}`)) throw fail(`${person.name} cannot be both examiners of ${s.regno}`, 409); byPerson.add(`${email}|${id}`);
    }
    const sheet = before && sheetOf(before._id), done = marked(sheet);
    if (done.length && !same(before.email, email)) throw fail(`${before.name} has already entered marks and cannot be replaced`, 409);
    if (done.some(id => !ids.includes(id))) throw fail(`${before.name} has already entered marks for a student you removed`, 409);
    if (sheet?.submitted && ids.some(id => !before.students.includes(id))) throw fail(`${before.name} has submitted. Unlock the marks before adding students.`, 409);
    return { ...(before ? { _id: before._id, letterSentAt: same(before.email, email) ? before.letterSentAt : undefined } : {}), slot, email: String(person.email).trim(), name: person.name || person.email, students: ids };
  });
  if (!out.examiners.some(e => e.slot === 1)) throw fail('Allocate students to the external examiner');
  const gone = (old?.examiners || []).find(e => !out.examiners.some(x => String(x._id) === String(e._id)) && marked(sheetOf(e._id)).length);
  if (gone) throw fail(`${gone.name} has already entered marks and cannot be removed`, 409);
  if (old && sheets.some(s => marked(s).length) && (old.max1 !== out.max1 || (old.max2 ?? null) !== out.max2 || old.method !== out.method)) throw fail('Marks have been entered, so the maximum marks and the method can no longer be changed', 409);
  return out;
}
const maxOf = (order, slot) => (slot === 2 ? order.max2 : order.max1);
// One practical mark per student. It is complete only when every student has every examiner and all of them have submitted.
function practicalResult(order, sheets, students) {
  const slots = [1, 2].filter(n => order.examiners.some(e => e.slot === n)), entries = {}, conflicts = [], waiting = []; let unallocated = 0;
  for (const s of students) {
    const parts = slots.map(n => order.examiners.find(e => e.slot === n && e.students.includes(s.studentid)));
    if (parts.some(p => !p)) { unallocated++; continue; }
    const got = parts.map(p => { const sh = sheets.find(x => x.allotid === String(p._id)); return sh?.submitted ? sh.entries?.[s.studentid] : null; });
    if (got.some(e => !e)) { waiting.push(s.regno); continue; }
    if (new Set(got.map(e => e.status)).size > 1) { conflicts.push(s.regno); continue; }
    entries[s.studentid] = got[0].status === 'Absent' ? { status: 'Absent', marks: null } : { status: 'Present', marks: r2(got.reduce((t, e) => t + e.marks, 0) / (order.method === 'average' ? got.length : 1)) };
  }
  return { entries, conflicts, unallocated, waiting: waiting.length, maxmarks: order.method === 'add' && slots.length === 2 ? r2(order.max1 + order.max2) : order.max1, complete: students.length > 0 && Object.keys(entries).length === students.length };
}

// ---------- Grace marks ----------
const total = entries => Object.values(entries || {}).reduce((t, e) => t + (e?.grace || 0), 0);
const givenTo = (graces, id, except) => r2(graces.filter(g => !same(g.coursecode, except)).reduce((t, g) => t + (g.entries?.[id]?.grace || 0), 0));
function cleanGraceRules(input, courses, graces) {
  const list = Array.isArray(input.courses) ? input.courses : [], seen = new Set(), limit = (v, label) => { if (!(v > 0 && v <= 100 && half(v))) throw fail(`${label}: enter more than 0 and up to 100, in whole or half marks`); return v; };
  const rules = list.map(x => { const c = courses.find(y => same(y.coursecode, x.coursecode)); if (!c) throw fail('Choose a course of this exam'); if (seen.has(c.coursecode)) throw fail(`${c.course} already has a grace rule`, 409); seen.add(c.coursecode); return { coursecode: c.coursecode, course: c.course, max: limit(num(x.max), c.course) }; });
  const overall = input.overall === '' || input.overall === null || input.overall === undefined ? null : limit(Number(input.overall), 'Overall grace');
  for (const g of graces) {
    const top = Math.max(0, ...Object.values(g.entries || {}).map(e => e.grace || 0)), rule = rules.find(r => same(r.coursecode, g.coursecode));
    if (top > (rule?.max || 0)) throw fail(`Grace of ${top} is already applied in ${g.course}. Reduce it on Apply grace marks first.`, 409);
  }
  if (overall !== null) { const ids = new Set(graces.flatMap(g => Object.keys(g.entries || {}))), most = Math.max(0, ...[...ids].map(id => givenTo(graces, id))); if (most > overall) throw fail(`A student already has ${most} grace marks in total. Reduce it on Apply grace marks first.`, 409); }
  return { courses: rules, overall };
}
const scored = s => !!s && typeof s.obtained === 'number' && ['Pass', 'Fail'].includes(s.result);
const maxGrace = (s, rule, left) => (scored(s) && rule ? Math.max(0, Math.min(rule.max, left, r2(s.max - s.obtained))) : 0);
// Suggests exactly the marks needed to pass, smallest need first, so the overall limit helps in as many courses as possible.
function suggest(row, code, { rules, graces }) {
  const id = row.studentid, others = graces.filter(g => !same(g.coursecode, code) && g.entries?.[id]); let left = rules.overall === null || rules.overall === undefined ? Infinity : r2(rules.overall - givenTo(graces, id, code));
  const need = row.subjects.filter(s => scored(s) && s.result === 'Fail' && !others.some(g => same(g.coursecode, s.coursecode))).map(s => ({ code: s.coursecode, need: Math.ceil(r2(s.pass - s.obtained) * 2) / 2, rule: rules.courses.find(r => same(r.coursecode, s.coursecode)) })).filter(x => x.rule && x.need <= x.rule.max).sort((a, b) => a.need - b.need || a.code.localeCompare(b.code));
  for (const x of need) { if (x.need > left) break; if (same(x.code, code)) return x.need; left = r2(left - x.need); }
  return 0;
}
function cleanGrace(input, rows, code, { rules, graces }) {
  const rule = rules.courses.find(r => same(r.coursecode, code)), entries = {};
  if (!rule) throw fail('Add a grace rule for this course on Grace marks rule first', 409);
  for (const [id, v] of Object.entries(input || {})) {
    const row = rows.find(r => r.studentid === id), s = row?.subjects.find(x => same(x.coursecode, code)), grace = num(v?.grace);
    if (!s) throw fail('Some students are not in this course. Reload the page.');
    if (!scored(s)) { if (grace) throw fail(`${row.regno}: grace needs complete marks, and absent students cannot get it`); continue; }
    if (r2(num(v.original)) !== s.obtained) throw fail(`Marks of ${row.regno} changed while this page was open. Reload and check again.`, 409);
    if (!(grace >= 0 && half(grace))) throw fail(`${row.regno}: grace must be 0 or more, in whole or half marks`);
    if (grace > rule.max) throw fail(`${row.regno}: the grace rule of this course allows at most ${rule.max}`);
    if (r2(s.obtained + grace) > s.max) throw fail(`${row.regno}: marks with grace cannot be more than ${s.max}`);
    const used = givenTo(graces, id, code);
    if (grace && rules.overall !== null && rules.overall !== undefined && r2(used + grace) > rules.overall) throw fail(`${row.regno}: the overall limit is ${rules.overall} and ${used} is already used in other courses`);
    entries[id] = { grace, original: s.obtained, pass: s.pass };
  }
  return entries;
}
// Adds saved grace to the marksheet. If the marks changed after the grace was given, the subject waits for a new check.
function applyGrace(rows, graces) {
  if (!graces.length) return rows;
  return rows.map(m => {
    let touched = false;
    const subjects = m.subjects.map(s => {
      const e = graces.find(g => same(g.coursecode, s.coursecode))?.entries?.[m.studentid]; if (!e?.grace || s.result === 'Pending' || s.result === 'Not found') return s;
      touched = true;
      if (!scored(s) || e.original !== s.obtained || e.pass !== s.pass) return { ...s, obtained: null, result: 'Pending', graceStale: true };
      const obtained = r2(s.obtained + e.grace); return { ...s, original: s.obtained, grace: e.grace, obtained, result: obtained >= s.pass ? 'Pass' : 'Fail' };
    });
    if (!touched) return m;
    const done = subjects.every(s => ['Pass', 'Fail', 'Absent'].includes(s.result)), sum = r2(subjects.reduce((t, s) => t + (typeof s.obtained === 'number' ? s.obtained : 0), 0));
    return { ...m, subjects, total: sum, percentage: m.max ? r2((sum / m.max) * 100) : 0, result: !done ? 'Incomplete' : subjects.every(s => s.result === 'Absent') ? 'Absent' : subjects.every(s => s.result === 'Pass') ? 'Pass' : 'Fail', failed: subjects.filter(s => s.result !== 'Pass').map(s => s.coursecode) };
  });
}
module.exports = { roles, marked, cleanPractical, maxOf, practicalResult, total, givenTo, cleanGraceRules, scored, maxGrace, suggest, cleanGrace, applyGrace };
