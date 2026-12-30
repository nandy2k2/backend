// Pure rules for Pharmacy marks processing: structure validation, marks-entry validation, aggregation and progress.
const COMPONENTS = [
  { code: 'E', name: 'E' },
  { code: 'M', name: 'M' },
  { code: 'I', name: 'I' },
  { code: 'V', name: 'V' }
];
const CODES = COMPONENTS.map(c => c.code);

const text = v => (v == null ? '' : String(v)).trim();
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fail = (message, status = 400) => { throw Object.assign(Error(message), { status }); };
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = v => new RegExp('^' + escape(v) + '$', 'i');
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;
// Today in India Standard Time as YYYY-MM-DD; entry windows are inclusive calendar dates in IST.
const todayIST = (now = Date.now()) => new Date(now + 330 * 60000).toISOString().slice(0, 10);
const windowState = (a, today = todayIST()) => (today < a.startdate ? 'Upcoming' : today > a.enddate ? 'Closed' : 'Open');

function number(value, label, { min = 0, max = 100000, integer = false, positive = false } = {}) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) fail(`Enter ${label}`);
  if (n < min || n > max || (positive && n <= 0)) fail(`${label} must be ${positive ? 'more than' : 'at least'} ${min}${max < 100000 ? ` and at most ${max}` : ''}`);
  if (integer && !Number.isInteger(n)) fail(`${label} must be a whole number`);
  if (round2(n) !== n) fail(`${label} can have at most 2 decimals`);
  return n;
}
const label = (v, what, max = 120) => { const t = text(v); if (!t) fail(`Enter ${what}`); if (t.length > max) fail(`${what} is too long`); return t; };

const KINDS = ['pharmacy', 'general'];
const kindOf = v => (v === 'general' ? 'general' : 'pharmacy');
const MODES = ['Regular', 'Remedial'];
const modeOf = v => (v === 'Remedial' ? 'Remedial' : 'Regular');
// Label used in messages: the code for E/M/I/V, the name for general components.
const compLabel = c => (/^C\d+$/.test(c.code) && c.name ? c.name : c.code);

function subList(list, where) {
  const subs = Array.isArray(list) ? list : [];
  if (subs.length > 30) fail(`${where} can have at most 30 sub-components`);
  const names = new Set();
  return subs.map((s, i) => {
    const name = label(s?.name, `a name for sub-component ${i + 1} of ${where}`, 80);
    if (names.has(name.toLowerCase())) fail(`Sub-component names in ${where} must be unique`);
    names.add(name.toLowerCase());
    const out = {
      name,
      fullmarks: number(s.fullmarks, `Full marks of ${where} · ${name}`, { positive: true, max: 10000 }),
      scaledmarks: number(s.scaledmarks, `Scaled marks of ${where} · ${name}`, { max: 10000 }),
      questions: number(s.questions, `Number of questions of ${where} · ${name}`, { min: 1, max: 100, integer: true })
    };
    if (s._id != null) { if (!/^[a-f0-9]{24}$/i.test(String(s._id))) fail('Invalid sub-component'); out._id = String(s._id); }
    return out;
  });
}

const passOf = (v, what, full) => { const n = number(v, what, { positive: true, max: 10000 }); if (n > full) fail(`${what} cannot be more than its full marks ${full}`); return n; };
function cleanComponent(c, code, name) {
  const fullmarks = number(c.fullmarks ?? 0, `Full marks of ${name}`, { max: 10000 });
  const r = c.remedial && typeof c.remedial === 'object' ? c.remedial : {};
  const blank = r.maxmarks === '' || r.maxmarks == null;
  const maxmarks = blank ? null : number(r.maxmarks, `Remedial max marks of ${name}`, { max: 10000 });
  if (maxmarks != null && maxmarks > fullmarks) fail(`Remedial max marks of ${name} cannot be more than its full marks ${fullmarks}`);
  const trackpass = c.trackpass === true, passmarks = trackpass ? passOf(c.passmarks, `Pass marks of ${name}`, fullmarks) : null;
  if (trackpass && maxmarks != null && maxmarks < passmarks) fail(`Remedial max marks of ${name} is less than its pass marks ${passmarks}, so no remedial student could pass`);
  return {
    code, name, fullmarks, trackpass, passmarks,
    subcomponents: subList(c.subcomponents, `${name} (Regular)`),
    remedial: { maxmarks, copied: r.copied === true, subcomponents: subList(r.subcomponents, `${name} (Remedial)`) }
  };
}

// Clean a structure draft. Sub-component ids are kept when they already exist so entered marks stay linked.
// Pharmacy structures always have E, M, I and V; general structures have 1-20 freely named components (codes C1, C2…).
function normaliseStructure(body = {}, kind = 'pharmacy') {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Enter the structure');
  kind = kindOf(kind);
  const doc = {
    kind,
    name: label(body.name, 'the structure name'),
    description: text(body.description).slice(0, 500),
    fullmarks: number(body.fullmarks, 'Full marks', { positive: true, max: 10000 }),
    scaledfullmarks: number(body.scaledfullmarks, 'Scaled full marks', { positive: true, max: 10000 }),
    roundoff: body.roundoff === true
  };
  doc.trackpass = body.trackpass === true;
  doc.passmarks = doc.trackpass ? passOf(body.passmarks, 'Overall pass marks', doc.scaledfullmarks) : null;
  doc.failany = body.failany === true;
  const passReady = d => { if (d.failany && !d.components.some(c => c.trackpass)) fail('To fail a student in any component, choose Yes for pass marks in at least one component'); return d; };
  const given = (Array.isArray(body.components) ? body.components : []).filter(x => x && typeof x === 'object');
  if (kind === 'pharmacy') {
    if (given.length > CODES.length) fail('Only components E, M, I and V are allowed');
    doc.components = COMPONENTS.map(({ code }) => { const c = given.find(x => x.code === code) || {}; return cleanComponent(c, code, text(c.name).slice(0, 80) || code); });
    return passReady(doc);
  }
  if (!given.length) fail('Add at least one component');
  if (given.length > 20) fail('A structure can have at most 20 components');
  const names = new Set(), used = new Set(given.map(c => text(c.code)).filter(c => /^C\d{1,3}$/.test(c)));
  let next = 1;
  const seen = new Set();
  doc.components = given.map((c, i) => {
    const name = label(c.name, `a name for component ${i + 1}`, 80);
    if (names.has(name.toLowerCase())) fail('Component names must be unique');
    names.add(name.toLowerCase());
    let code = text(c.code);
    if (!/^C\d{1,3}$/.test(code) || seen.has(code)) { while (used.has(`C${next}`) || seen.has(`C${next}`)) next++; code = `C${next}`; }
    seen.add(code);
    return cleanComponent(c, code, name);
  });
  return passReady(doc);
}
// rulesat is set when the pass rule changes, so results made with the old rule are shown as Process again.
const passKey = s => JSON.stringify([!!s.trackpass, s.passmarks ?? null, !!s.failany, s.components.filter(c => c.trackpass).map(c => [c.code, c.passmarks])]);
const ruleStamp = (before, doc) => (passKey(before) === passKey(doc) ? {} : { rulesat: new Date() });

const setScaled = subs => round2(subs.reduce((t, x) => t + (Number(x.scaledmarks) || 0), 0));
// Problems that stop a structure from being used for processing. Empty array = ready.
function structureIssues(s) {
  const issues = [];
  const allocated = round2(s.components.reduce((t, c) => t + (c.fullmarks || 0), 0));
  if (allocated !== round2(s.fullmarks)) issues.push(`Components allocate ${allocated} of ${s.fullmarks} full marks`);
  for (const c of s.components) {
    const subs = c.subcomponents || [], rem = c.remedial?.subcomponents || [], l = compLabel(c);
    if (c.fullmarks > 0 && !subs.length) issues.push(`${l} has no sub-components`);
    if (!c.fullmarks && (subs.length || rem.length)) issues.push(`${l} has sub-components but no full marks`);
    if (c.fullmarks > 0 && subs.length && setScaled(subs) !== round2(c.fullmarks)) issues.push(`${l} sub-components scale to ${setScaled(subs)} of ${c.fullmarks}`);
    if (c.fullmarks > 0 && rem.length && setScaled(rem) !== round2(c.fullmarks)) issues.push(`${l} remedial sub-components scale to ${setScaled(rem)} of ${c.fullmarks}`);
  }
  return issues;
}

// Card summary for a structure plus its course mappings grouped by semester and by program.
function structureSummary(s, maps = []) {
  const active = s.components.filter(c => c.fullmarks > 0 || (c.subcomponents || []).length);
  const bySemester = {}, byProgram = {};
  for (const m of maps) {
    bySemester[m.semester] = (bySemester[m.semester] || 0) + 1;
    const k = m.programcode;
    byProgram[k] = byProgram[k] || { programcode: k, program: m.program || k, courses: 0 };
    byProgram[k].courses++;
  }
  return {
    _id: s._id, kind: kindOf(s.kind), name: s.name, description: s.description, fullmarks: s.fullmarks, scaledfullmarks: s.scaledfullmarks, roundoff: !!s.roundoff, trackpass: !!s.trackpass, passmarks: s.passmarks ?? null, failany: !!s.failany,
    components: active.length,
    subcomponents: s.components.reduce((t, c) => t + (c.subcomponents || []).length, 0),
    remedialsubcomponents: s.components.reduce((t, c) => t + (c.remedial?.subcomponents || []).length, 0),
    allocation: s.components.map(c => ({ code: c.code, name: c.name, fullmarks: c.fullmarks, trackpass: !!c.trackpass, passmarks: c.passmarks ?? null, subcomponents: (c.subcomponents || []).length, remedial: (c.remedial?.subcomponents || []).length, maxmarks: c.remedial?.maxmarks ?? null })),
    courses: maps.length,
    semesters: Object.entries(bySemester).map(([semester, courses]) => ({ semester, courses })).sort((a, b) => a.semester.localeCompare(b.semester, undefined, { numeric: true })),
    programs: Object.values(byProgram).sort((a, b) => b.courses - a.courses || a.program.localeCompare(b.program)),
    issues: structureIssues(s)
  };
}

// Every sub-component with its component and set (Regular / Remedial).
function allSubs(structure) {
  const out = [];
  for (const c of structure.components || []) {
    for (const sub of c.subcomponents || []) out.push({ component: c, sub, mode: 'Regular' });
    for (const sub of c.remedial?.subcomponents || []) out.push({ component: c, sub, mode: 'Remedial' });
  }
  return out;
}

// Sub-components whose entered marks would be broken by this edit (removed, moved, or fewer questions).
function breakingEdits(before, after, enteredIds) {
  const next = new Map(allSubs(after).filter(x => x.sub._id).map(x => [String(x.sub._id), x]));
  const problems = [];
  for (const { component: c, sub: s, mode } of allSubs(before)) {
    const id = String(s._id);
    if (!enteredIds.has(id)) continue;
    const n = next.get(id), where = `${compLabel(c)} · ${s.name}${mode === 'Remedial' ? ' (Remedial)' : ''}`;
    if (!n) problems.push(`${where} already has marks and cannot be removed`);
    else if (n.component.code !== c.code || n.mode !== mode) problems.push(`${where} already has marks and cannot move`);
    else if (n.sub.questions < s.questions) problems.push(`${where} already has marks for ${s.questions} questions`);
    else if (n.sub.fullmarks < s.fullmarks) problems.push(`${where} already has marks; full marks cannot be lowered`);
  }
  return problems;
}

function findSub(structure, id) {
  return allSubs(structure).find(x => String(x.sub._id) === String(id)) || null;
}

// Validate one student's question-wise marks for a sub-component. Returns null when every question is blank.
function entryValues(sub, questions, who) {
  if (!Array.isArray(questions) || questions.length !== sub.questions) fail(`${who}: expected ${sub.questions} question marks for ${sub.name}`);
  const values = questions.map((v, i) => {
    if (v === '' || v == null) return null;
    return number(v, `${who} ${sub.name} Q${i + 1}`, { max: sub.fullmarks });
  });
  if (values.every(v => v == null)) return null;
  const total = round2(values.reduce((t, v) => t + (v || 0), 0));
  if (total > sub.fullmarks) fail(`${who}: ${sub.name} total ${total} is more than its full marks ${sub.fullmarks}`);
  return { questions: values, total };
}

function aggregate(c, subs, set, entries, rows, missing) {
  let sum = 0;
  for (const s of subs) {
    const e = entries[String(s._id)];
    const entered = !!e && e.total != null;
    const raw = entered ? e.total : 0;
    const scaled = round2(s.fullmarks ? (raw / s.fullmarks) * s.scaledmarks : 0);
    if (!entered) missing.push(`${compLabel(c)} · ${s.name}${set === 'Remedial' ? ' (Remedial)' : ''}`);
    sum += scaled;
    rows.push({ componentcode: c.code, set, subcomponentid: String(s._id), name: s.name, raw: round2(raw), fullmarks: s.fullmarks, scaled, scaledmarks: s.scaledmarks, entered });
  }
  return round2(sum);
}

// Pass, Fail, or Pending while a missing mark could still change a Fail. '' = pass marks are not used.
const passState = (track, got, pass, missing) => (!track || pass == null ? '' : got >= pass ? 'Pass' : missing ? 'Pending' : 'Fail');
// Overall result from the component results, the final marks and the structure's rule.
function passResult(structure, components, final, missing) {
  const overallresult = passState(structure.trackpass, final, structure.passmarks, missing), parts = components.filter(c => c.result);
  const used = [...(overallresult ? [overallresult] : []), ...(structure.failany ? parts.map(c => c.result) : [])];
  const result = !used.length ? '' : used.includes('Fail') ? 'Fail' : used.includes('Pending') ? 'Pending' : 'Pass';
  return { passmarks: structure.trackpass ? structure.passmarks : null, overallresult, failany: !!structure.failany, result, failedin: [...parts.filter(c => c.result === 'Fail').map(compLabel), ...(overallresult === 'Fail' ? ['Overall'] : [])] };
}
// Aggregate one student's entries (by sub-component id) through the structure.
// Remedial mode: a component where the student has remedial marks uses its remedial set, capped at the remedial max marks
// when one is set (blank = the actual remedial marks); every other component keeps its regular marks.
function processStudent(structure, entries, mode = 'Regular') {
  const subcomponents = [], components = [], missing = [];
  let obtained = 0;
  for (const c of structure.components) {
    if (!c.fullmarks && !(c.subcomponents || []).length) continue;
    const rem = c.remedial?.subcomponents || [];
    const useRemedial = mode === 'Remedial' && rem.length && rem.some(s => entries[String(s._id)]?.total != null);
    let compObtained; const before = missing.length;
    if (useRemedial) {
      const actual = aggregate(c, rem, 'Remedial', entries, subcomponents, missing), cap = c.remedial.maxmarks;
      compObtained = cap == null ? actual : round2(Math.min(actual, cap));
      components.push({ code: c.code, name: c.name, obtained: compObtained, fullmarks: c.fullmarks, remedial: true, actual, maxmarks: cap ?? null });
    } else {
      compObtained = aggregate(c, c.subcomponents || [], 'Regular', entries, subcomponents, missing);
      components.push({ code: c.code, name: c.name, obtained: compObtained, fullmarks: c.fullmarks, remedial: false });
    }
    Object.assign(components[components.length - 1], { passmarks: c.trackpass ? c.passmarks : null, result: passState(c.trackpass, compObtained, c.passmarks, missing.length > before) });
    obtained += compObtained;
  }
  obtained = round2(obtained);
  const scaled = round2(structure.fullmarks ? (obtained / structure.fullmarks) * structure.scaledfullmarks : 0);
  const final = structure.roundoff ? Math.round(scaled) : scaled;
  return {
    mode, subcomponents, components, obtained, fullmarks: structure.fullmarks, scaled, scaledfullmarks: structure.scaledfullmarks,
    final, ...passResult(structure, components, final, missing.length > 0), roundoff: !!structure.roundoff, missing,
    status: missing.length ? 'Incomplete' : 'Complete'
  };
}

// Distinct students from examroll rows, ordered by enrollment number.
function rollStudents(rows) {
  const map = new Map();
  for (const r of rows) { const regno = text(r.regno); if (regno && !map.has(regno)) map.set(regno, { regno, student: text(r.student) }); }
  return [...map.values()].sort((a, b) => a.regno.localeCompare(b.regno, undefined, { numeric: true }));
}

// Progress for one assignment: entries counted only for students on the roll and for the assigned sub-components.
function progress(a, students, entries) {
  const roll = new Set(students.map(s => s.regno)), subs = new Set(a.subcomponentids.map(String));
  const done = new Set();
  for (const e of entries) if (roll.has(e.regno) && subs.has(String(e.subcomponentid))) done.add(e.regno + '|' + e.subcomponentid);
  const expected = roll.size * subs.size, entered = done.size;
  const studentsDone = students.filter(s => a.subcomponentids.every(id => done.has(s.regno + '|' + id))).length;
  return { students: roll.size, expected, entered, studentsdone: studentsDone, percent: expected ? Math.round((entered / expected) * 1000) / 10 : 0 };
}

module.exports = {
  COMPONENTS, CODES, text, round2, fail, escape, exact, isDate, todayIST, windowState, number,
  KINDS, MODES, kindOf, modeOf, compLabel, allSubs,
  normaliseStructure, ruleStamp, passResult, structureIssues, structureSummary, breakingEdits, findSub, entryValues, processStudent, rollStudents, progress
};
