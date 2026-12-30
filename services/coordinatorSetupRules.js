// Rules of the setup screens on Academic coordinator dashboard 2: Program master, regulations and semesters, and the Excel
// rows of marks structures. Marks structures themselves follow services/pharmacyMarks.js.
const { text, key } = require('./onboardingRules'), pm = require('./pharmacyMarks');
const CHOICES = { level: null, type: null, typeofsession: ['Semester', 'Yearly'], semestertype: ['Annual', 'Semester', 'Trimester'], gender: ['Male', 'Female', 'All'], coursetype: ['Regular', 'Online', 'ODL'], coursetime: ['Full', 'Parttime'], excluded: ['No', 'Yes'], status1: ['Active', 'Inactive'] };
const TEXTS = { year: ['academic year', 20], program: ['program name', 200], programcode: ['program code', 50], programgroup: ['program group', 100], level: ['level', 60], type: ['type', 60], institution: ['institution', 200], faculty: ['faculty', 200], department: ['department', 200], displayname: ['display name', 200], marksheetname: ['marksheet name', 200], enrollmentcode: ['enrollment code', 50], branchcode: ['branch code', 50], programlevelcode: ['program level code', 50], shift: ['shift', 60], introductionyear: ['introduction year', 20], lastrevisionyear: ['last revision year', 20], discontinueyear: ['discontinue year', 20], comments: ['comments', 1000] };
const NUMBERS = { totalcredits: ['total credits', 1000], noofsemesters: ['number of semesters', 20, true], noofyears: ['number of years', 12], durationinyear: ['duration in years', 12], maxallowedyear: ['maximum years allowed', 20], intakecapacity: ['intake capacity', 100000, true], amount: ['amount', 100000000], Order: ['order', 9999, true] };
const PROGRAM_FIELDS = [...Object.keys(TEXTS), ...Object.keys(CHOICES), ...Object.keys(NUMBERS), 'programincharge', 'programinchargeemail'].filter((f, i, a) => a.indexOf(f) === i);
const capital = s => s[0].toUpperCase() + s.slice(1);
// 2026-27, 2026-2027 or 2026; the second year must be the next one.
const validYear = v => { const m = /^(\d{4})(?:-(\d{2}|\d{4}))?$/.exec(text(v)); return !!m && (!m[2] || Number(m[2]) === (m[2].length === 2 ? (Number(m[1]) + 1) % 100 : Number(m[1]) + 1)); };
const firstYear = v => Number((/^\d{4}/.exec(text(v)) || [])[0]) || 0;

// others: the other programs of the institution. before: the saved record when editing.
function cleanProgram(input = {}, { others = [], before = null } = {}) {
  const value = {}, errors = {};
  for (const [f, [label, max]] of Object.entries(TEXTS)) { value[f] = text(input[f]); if (value[f].length > max) errors[f] = `Use at most ${max} characters`; else if (['year', 'program', 'programcode'].includes(f) && !value[f]) errors[f] = `Enter the ${label}`; }
  for (const [f, list] of Object.entries(CHOICES)) {
    if (!list) continue; const v = text(input[f]), hit = list.find(x => key(x) === key(v)); value[f] = hit || '';
    if (v && !hit && v !== text(before?.[f])) errors[f] = `Choose ${list.join(', ')}`; else if (v && !hit) value[f] = v;
  }
  value.excluded = value.excluded || 'No'; value.status1 = value.status1 || 'Active'; value.typeofsession = value.typeofsession || 'Semester';
  for (const [f, [label, max, whole]] of Object.entries(NUMBERS)) {
    const v = text(input[f]); if (!v) { value[f] = null; continue; } const n = Number(v); value[f] = n;
    if (!Number.isFinite(n) || n < 0 || n > max) errors[f] = `${capital(label)} must be 0 to ${max.toLocaleString('en-IN')}`; else if (whole && !Number.isInteger(n)) errors[f] = 'Enter a whole number';
  }
  value.programincharge = text(input.programincharge); value.programinchargeemail = text(input.programinchargeemail);
  if (value.year && !validYear(value.year) && value.year !== text(before?.year)) errors.year = 'Write the year like 2026-27';
  if (value.programcode && /[|,]/.test(value.programcode) && value.programcode !== text(before?.programcode)) errors.programcode = 'Do not use a comma or | in the code';
  for (const f of ['introductionyear', 'lastrevisionyear', 'discontinueyear']) if (value[f] && !validYear(value[f]) && value[f] !== text(before?.[f])) errors[f] = 'Write the year like 2026 or 2026-27';
  const order = (a, b, message) => { if (!errors[a] && !errors[b] && value[a] && value[b] && firstYear(value[a]) > firstYear(value[b])) errors[b] = message; };
  order('introductionyear', 'lastrevisionyear', 'This is before the introduction year'); order('introductionyear', 'discontinueyear', 'This is before the introduction year'); order('lastrevisionyear', 'discontinueyear', 'This is before the last revision');
  const years = value.durationinyear || value.noofyears;
  if (!errors.maxallowedyear && value.maxallowedyear && years && value.maxallowedyear < years) errors.maxallowedyear = `This is less than the ${years} years of the program`;
  if (!errors.noofyears && value.noofyears && value.durationinyear && value.noofyears !== value.durationinyear) errors.noofyears = `The duration is ${value.durationinyear} years`;
  const same = p => key(p.programcode) === key(value.programcode) && key(p.year) === key(value.year), moved = !before || !same(before), hit = moved && !errors.programcode && !errors.year && others.find(same);
  if (hit) errors.programcode = `${text(hit.program) || text(hit.name) || 'A program'} already uses this code in ${value.year}`;
  return { value, errors };
}
function cleanMaster(kind, input = {}, others = []) {
  const name = text(input.name), value = { name, description: text(input.description), active: !/^(no|inactive|false)$/i.test(text(input.active)) }, errors = {};
  if (!name) errors.name = `Enter the ${kind}`; else if (name.length > 60) errors.name = 'Use at most 60 characters'; else if (others.some(o => key(o.name) === key(name))) errors.name = `${name} is already in the list`;
  if (value.description.length > 500) errors.description = 'Use at most 500 characters';
  return { value, errors };
}

/* ---------- marks structures from Excel: one row for each sub-component ---------- */
// Returns the drafts and one message per bad row. Every row of a structure with an error is refused, so nothing is half saved.
function structuresFromRows(rows, existing = []) {
  const groups = new Map(), errors = {}, taken = new Set(existing.map(key)), drafts = [];
  rows.forEach((r, i) => { const k = key(r.name); if (!k) { errors[i] = 'Enter the structure name'; return; } groups.set(k, [...(groups.get(k) || []), { r, i }]); });
  for (const [k, list] of groups) {
    const first = list[0].r, refuse = m => list.forEach(({ i }) => { errors[i] = errors[i] || m; });
    if (/^sample/i.test(text(first.name))) { refuse('This is a sample row. Enter the real data'); continue; }
    if (taken.has(k)) { refuse(`${text(first.name)} already exists`); continue; }
    const kinds = new Set(list.map(({ r }) => key(r.kind) || 'general')); if (kinds.size > 1 || ![...kinds].every(x => ['general', 'pharmacy'].includes(x))) { refuse('Kind must be General or Pharmacy, the same on every row'); continue; }
    const kind = [...kinds][0], clash = ['fullmarks', 'scaledfullmarks'].find(f => new Set(list.map(({ r }) => text(r[f])).filter(Boolean)).size > 1); if (clash) { refuse('The marks of the structure differ between its rows'); continue; }
    const mixed = [['overallpassmarks', 'The overall pass marks differ between the rows of the structure'], ['failinany', 'Fail In Any Component differs between the rows of the structure']].find(([f]) => new Set(list.map(({ r }) => key(r[f])).filter(Boolean)).size > 1); if (mixed) { refuse(mixed[1]); continue; }
    if (list.some(({ r }) => text(r.failinany) && !/^(y|yes|n|no)$/i.test(text(r.failinany)))) { refuse('Fail In Any Component must be Yes or No'); continue; }
    const get = f => text((list.find(({ r }) => text(r[f])) || list[0]).r[f]), parts = new Map(); let bad = '';
    for (const { r } of list) {
      const c = text(r.component); if (!c) { bad = 'Enter the component'; break; } if (kind === 'pharmacy' && !['E', 'M', 'I', 'V'].includes(c.toUpperCase())) { bad = 'Pharmacy components are E, M, I and V'; break; }
      const p = parts.get(key(c)) || { name: kind === 'pharmacy' ? c.toUpperCase() : c, ...(kind === 'pharmacy' ? { code: c.toUpperCase() } : {}), fullmarks: text(r.componentmarks), trackpass: false, passmarks: '', subcomponents: [], remedial: { maxmarks: '', subcomponents: [] } }; parts.set(key(c), p);
      if (text(r.componentmarks) && p.fullmarks && text(r.componentmarks) !== p.fullmarks) { bad = `The marks of ${c} differ between its rows`; break; } p.fullmarks = p.fullmarks || text(r.componentmarks);
      if (text(r.componentpassmarks)) { if (p.trackpass && p.passmarks !== text(r.componentpassmarks)) { bad = `The pass marks of ${c} differ between its rows`; break; } p.trackpass = true; p.passmarks = text(r.componentpassmarks); }
      if (text(r.remedialmaxmarks)) p.remedial.maxmarks = text(r.remedialmaxmarks);
      if (text(r.set) && !/^(regular|remedial)$/i.test(text(r.set))) { bad = 'Set must be Regular or Remedial'; break; }
      (/^remedial$/i.test(text(r.set)) ? p.remedial : p).subcomponents.push({ name: text(r.subcomponent), fullmarks: text(r.subfullmarks), scaledmarks: text(r.scaledmarks) || text(r.subfullmarks), questions: text(r.questions) || '1' });
    }
    if (bad) { refuse(bad); continue; }
    try { const doc = pm.normaliseStructure({ name: get('name'), description: get('description'), fullmarks: get('fullmarks'), scaledfullmarks: get('scaledfullmarks') || get('fullmarks'), roundoff: /^y/i.test(get('roundoff')), trackpass: !!get('overallpassmarks'), passmarks: get('overallpassmarks'), failany: /^y/i.test(get('failinany')), components: [...parts.values()] }, kind); const issues = pm.structureIssues(doc); if (issues.length) refuse(issues.join('. ')); else { taken.add(k); drafts.push({ doc, rows: list.map(x => x.i) }); } } catch (e) { refuse(e.message); }
  }
  return { drafts, errors };
}
module.exports = { PROGRAM_FIELDS, cleanProgram, cleanMaster, structuresFromRows, validYear };
