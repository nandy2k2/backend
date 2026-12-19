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

// Clean a structure draft. Sub-component ids are kept when they already exist so entered marks stay linked.
function normaliseStructure(body = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Enter the structure');
  const doc = {
    name: label(body.name, 'the structure name'),
    description: text(body.description).slice(0, 500),
    fullmarks: number(body.fullmarks, 'Full marks', { positive: true, max: 10000 }),
    scaledfullmarks: number(body.scaledfullmarks, 'Scaled full marks', { positive: true, max: 10000 }),
    roundoff: body.roundoff === true
  };
  const given = Array.isArray(body.components) ? body.components : [];
  if (given.length > CODES.length) fail('Only components E, M, I and V are allowed');
  doc.components = COMPONENTS.map(({ code }) => {
    const c = given.find(x => x && x.code === code) || {};
    const subs = Array.isArray(c.subcomponents) ? c.subcomponents : [];
    if (subs.length > 30) fail(`Component ${code} can have at most 30 sub-components`);
    const names = new Set();
    return {
      code,
      name: text(c.name).slice(0, 80) || code,
      fullmarks: number(c.fullmarks ?? 0, `Full marks of ${code}`, { max: 10000 }),
      subcomponents: subs.map((s, i) => {
        const name = label(s?.name, `a name for sub-component ${i + 1} of ${code}`, 80);
        if (names.has(name.toLowerCase())) fail(`Sub-component names in ${code} must be unique`);
        names.add(name.toLowerCase());
        const out = {
          name,
          fullmarks: number(s.fullmarks, `Full marks of ${code} · ${name}`, { positive: true, max: 10000 }),
          scaledmarks: number(s.scaledmarks, `Scaled marks of ${code} · ${name}`, { max: 10000 }),
          questions: number(s.questions, `Number of questions of ${code} · ${name}`, { min: 1, max: 100, integer: true })
        };
        if (s._id != null) { if (!/^[a-f0-9]{24}$/i.test(String(s._id))) fail('Invalid sub-component'); out._id = String(s._id); }
        return out;
      })
    };
  });
  return doc;
}

// Problems that stop a structure from being used for processing. Empty array = ready.
function structureIssues(s) {
  const issues = [];
  const allocated = round2(s.components.reduce((t, c) => t + (c.fullmarks || 0), 0));
  if (allocated !== round2(s.fullmarks)) issues.push(`Components allocate ${allocated} of ${s.fullmarks} full marks`);
  for (const c of s.components) {
    const subs = c.subcomponents || [];
    if (c.fullmarks > 0 && !subs.length) issues.push(`${c.code} has no sub-components`);
    if (!c.fullmarks && subs.length) issues.push(`${c.code} has sub-components but no full marks`);
    if (c.fullmarks > 0 && subs.length) {
      const scaled = round2(subs.reduce((t, x) => t + x.scaledmarks, 0));
      if (scaled !== round2(c.fullmarks)) issues.push(`${c.code} sub-components scale to ${scaled} of ${c.fullmarks}`);
    }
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
    _id: s._id, name: s.name, description: s.description, fullmarks: s.fullmarks, scaledfullmarks: s.scaledfullmarks, roundoff: !!s.roundoff,
    components: active.length,
    subcomponents: s.components.reduce((t, c) => t + (c.subcomponents || []).length, 0),
    allocation: s.components.map(c => ({ code: c.code, name: c.name, fullmarks: c.fullmarks, subcomponents: (c.subcomponents || []).length })),
    courses: maps.length,
    semesters: Object.entries(bySemester).map(([semester, courses]) => ({ semester, courses })).sort((a, b) => a.semester.localeCompare(b.semester, undefined, { numeric: true })),
    programs: Object.values(byProgram).sort((a, b) => b.courses - a.courses || a.program.localeCompare(b.program)),
    issues: structureIssues(s)
  };
}

// Sub-components whose entered marks would be broken by this edit (removed, or fewer questions).
function breakingEdits(before, after, enteredIds) {
  const next = new Map();
  for (const c of after.components) for (const s of c.subcomponents) if (s._id) next.set(String(s._id), { ...s, code: c.code });
  const problems = [];
  for (const c of before.components) for (const s of c.subcomponents || []) {
    const id = String(s._id);
    if (!enteredIds.has(id)) continue;
    const n = next.get(id);
    if (!n) problems.push(`${c.code} · ${s.name} already has marks and cannot be removed`);
    else if (n.code !== c.code) problems.push(`${c.code} · ${s.name} already has marks and cannot move component`);
    else if (n.questions < s.questions) problems.push(`${c.code} · ${s.name} already has marks for ${s.questions} questions`);
    else if (n.fullmarks < s.fullmarks) problems.push(`${c.code} · ${s.name} already has marks; full marks cannot be lowered`);
  }
  return problems;
}

function findSub(structure, id) {
  for (const c of structure.components) for (const s of c.subcomponents || []) if (String(s._id) === String(id)) return { component: c, sub: s };
  return null;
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

// Aggregate one student's entries (by sub-component id) through the structure.
function processStudent(structure, entries) {
  const subcomponents = [], components = [], missing = [];
  let obtained = 0;
  for (const c of structure.components) {
    if (!c.fullmarks && !(c.subcomponents || []).length) continue;
    let compObtained = 0;
    for (const s of c.subcomponents || []) {
      const e = entries[String(s._id)];
      const entered = !!e && e.total != null;
      const raw = entered ? e.total : 0;
      const scaled = round2(s.fullmarks ? (raw / s.fullmarks) * s.scaledmarks : 0);
      if (!entered) missing.push(`${c.code} · ${s.name}`);
      compObtained += scaled;
      subcomponents.push({ componentcode: c.code, subcomponentid: String(s._id), name: s.name, raw: round2(raw), fullmarks: s.fullmarks, scaled, scaledmarks: s.scaledmarks, entered });
    }
    compObtained = round2(compObtained);
    obtained += compObtained;
    components.push({ code: c.code, name: c.name, obtained: compObtained, fullmarks: c.fullmarks });
  }
  obtained = round2(obtained);
  const scaled = round2(structure.fullmarks ? (obtained / structure.fullmarks) * structure.scaledfullmarks : 0);
  return {
    subcomponents, components, obtained, fullmarks: structure.fullmarks, scaled, scaledfullmarks: structure.scaledfullmarks,
    final: structure.roundoff ? Math.round(scaled) : scaled, roundoff: !!structure.roundoff, missing,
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
  normaliseStructure, structureIssues, structureSummary, breakingEdits, findSub, entryValues, processStudent, rollStudents, progress
};
