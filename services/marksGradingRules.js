// Grading and gracing of processed marks. Pure functions, no database.
const text = v => String(v ?? '').trim(), key = v => text(v).toLowerCase(), round2 = n => Math.round((n + Number.EPSILON) * 100) / 100, EPS = 0.0001;
const blank = v => v == null || text(v) === '', two = n => Math.abs(round2(n) - n) < 1e-9;
const numberOf = v => (blank(v) ? null : /^\d+(\.\d+)?$/.test(text(v)) ? Number(text(v)) : NaN);

/* ---------- templates ---------- */
function cleanName(b, errors) { const name = text(b.name).replace(/\s+/g, ' ').slice(0, 200), description = text(b.description); if (!name) errors.name = 'Enter a name'; else if (name.length > 80) errors.name = 'At most 80 characters'; if (description.length > 500) errors.description = 'At most 500 characters'; return { name, namekey: key(name), description }; }
// Errors of a grade are named bands.<row>.<field>.
function cleanGrading(b) {
  const errors = {}, v = { ...cleanName(b, errors), standard: b.standard === 'UGC' ? 'UGC' : 'Custom', roundpercent: b.roundpercent === true, absentgrade: text(b.absentgrade) }, raw = Array.isArray(b.bands) ? b.bands.filter(x => x && typeof x === 'object') : [], grades = new Set(), starts = new Set(), bad = (i, f, m) => { errors[`bands.${i}.${f}`] = m; };
  if (raw.length < 2 || raw.length > 25) errors.bands = 'Add 2 to 25 grades';
  const bands = raw.map((x, i) => {
    const o = { grade: text(x.grade), from: numberOf(x.from), point: numberOf(x.point), meaning: text(x.meaning).slice(0, 60), pass: x.pass === true };
    if (!o.grade) bad(i, 'grade', 'Enter the grade'); else if (o.grade.length > 10) bad(i, 'grade', 'At most 10 characters'); else if (grades.has(key(o.grade))) bad(i, 'grade', 'Used twice'); grades.add(key(o.grade));
    if (o.from == null || !(o.from >= 0 && o.from <= 100) || !two(o.from)) bad(i, 'from', 'Enter 0 to 100'); else if (starts.has(o.from)) bad(i, 'from', 'Used twice'); starts.add(o.from);
    if (o.point == null || !(o.point >= 0 && o.point <= 100) || !two(o.point)) bad(i, 'point', 'Enter 0 to 100'); return { ...o, i };
  }).sort((x, y) => y.from - x.from);
  if (!Object.keys(errors).some(k => k.startsWith('bands'))) {
    const last = bands[bands.length - 1]; if (last.from !== 0) bad(last.i, 'from', 'The lowest grade must start at 0');
    if (last.pass) errors.bands = 'The lowest grade must be a fail grade'; else if (!bands[0].pass) errors.bands = 'The highest grade must be a pass grade';
    for (let i = 1; i < bands.length; i++) { if (bands[i].point > bands[i - 1].point) bad(bands[i].i, 'point', `More than ${bands[i - 1].grade}, a higher grade`); if (bands[i].pass && !bands[i - 1].pass) errors.bands = `${bands[i].grade} is a pass grade below ${bands[i - 1].grade}, a fail grade`; }
  }
  if (v.absentgrade.length > 10) errors.absentgrade = 'At most 10 characters'; else if (v.absentgrade && grades.has(key(v.absentgrade))) errors.absentgrade = 'Already used as a grade';
  return { v: { ...v, bands: bands.map(({ i, ...x }) => x) }, errors };
}
const APPLY = ['both', 'overall', 'component'];
function cleanGracing(b) {
  const errors = {}, v = { ...cleanName(b, errors), type: b.type === 'fixed' ? 'fixed' : 'pass', applyto: APPLY.includes(b.applyto) ? b.applyto : 'both', subjectin: b.subjectin === 'percent' ? 'percent' : 'marks' };
  const take = (f, { need, whole, max = 1000, zero } = {}) => { const n = numberOf(b[f]); v[f] = n; if (n == null) { if (need) errors[f] = need; return; } if (!Number.isFinite(n) || (!zero && n <= 0) || n > max || !two(n)) errors[f] = max === 100 ? 'Enter a number up to 100' : 'Enter a number above 0'; else if (whole && !Number.isInteger(n)) errors[f] = 'Enter a whole number'; };
  take('maxsubject', { need: 'Enter the most grace in one subject', max: v.subjectin === 'percent' ? 100 : 1000 }); take('maxcomponent'); take('maxstudent'); take('maxsubjects', { whole: true, max: 100 }); take('maxfailed', { whole: true, max: 100 }); take('minpercent', { max: 100, zero: true });
  if (v.type === 'fixed') { take('fixedmarks', { need: 'Enter the marks to add' }); Object.assign(v, { applyto: 'overall', maxcomponent: null, maxfailed: null }); delete errors.maxcomponent; delete errors.maxfailed; } else v.fixedmarks = null;
  if (v.applyto === 'overall') { v.maxcomponent = null; delete errors.maxcomponent; }
  const ok = (...f) => f.every(x => v[x] != null && !errors[x]);
  if (ok('maxsubject', 'fixedmarks') && v.subjectin === 'marks' && v.fixedmarks > v.maxsubject) errors.fixedmarks = `More than the limit of one subject, ${v.maxsubject}`;
  if (ok('maxsubject', 'maxstudent') && v.subjectin === 'marks' && v.maxstudent < v.maxsubject) errors.maxstudent = `Less than the limit of one subject, ${v.maxsubject}`;
  if (ok('maxsubjects', 'maxfailed') && v.maxsubjects > v.maxfailed) errors.maxsubjects = `More than the failed subjects allowed, ${v.maxfailed}`;
  return { v, errors };
}

/* ---------- grade and result of one student in one course ---------- */
const bandOf = (scheme, percent) => { const p = scheme.roundpercent ? Math.round(percent) : percent; return scheme.bands.find(b => p >= b.from - EPS) || scheme.bands[scheme.bands.length - 1]; };
// The final marks needed to pass: the overall pass marks of the structure, and never below the lowest pass grade.
function passLine(r, scheme) { const own = r.passmarks == null ? 0 : r.passmarks; if (!scheme) return own || null; const least = Math.min(...scheme.bands.filter(b => b.pass).map(b => b.from)) - (scheme.roundpercent ? 0.5 : 0); return Math.max(own, Math.ceil((least * r.scaledfullmarks) - 1e-7) / 100); }
const NOGRACE = { overall: 0, parts: [] };
function evaluate(r, scheme, grace = NOGRACE) {
  if (r.absent) return { final: null, percent: null, grade: scheme?.absentgrade || '', point: scheme?.absentgrade ? 0 : null, result: 'Absent', failedin: [], components: [] };
  const add = new Map((grace.parts || []).map(p => [p.code, p.marks])), extra = [...add.values()].reduce((a, b) => a + b, 0), pending = r.status !== 'Complete';
  const components = (r.components || []).map(c => { const obtained = round2(c.obtained + (add.get(c.code) || 0)); return { code: c.code, name: c.name, obtained, fullmarks: c.fullmarks, passmarks: c.passmarks, result: !c.result ? '' : obtained >= c.passmarks - EPS ? 'Pass' : c.result }; });
  let final = r.final; if (extra) { const scaled = round2(r.fullmarks ? ((r.obtained + extra) / r.fullmarks) * r.scaledfullmarks : 0); final = r.roundoff ? Math.round(scaled) : scaled; } final = round2(Math.min(r.scaledfullmarks, final + (grace.overall || 0)));
  const percent = r.scaledfullmarks ? round2((final / r.scaledfullmarks) * 100) : 0, line = passLine(r, scheme), low = line != null && final < line - EPS, failed = r.failany ? components.filter(c => c.result === 'Fail').map(c => c.name || c.code) : [];
  const failedin = [...failed, ...(low && !pending ? ['Overall'] : [])], result = failedin.length ? 'Fail' : pending ? 'Pending' : 'Pass';
  let band = scheme && !pending ? bandOf(scheme, percent) : null; if (scheme && result === 'Fail' && (!band || band.pass)) band = scheme.bands.find(b => !b.pass);
  return { final, percent, grade: band?.grade || '', point: band ? band.point : null, result, failedin, components };
}
const graceTotal = (r, g) => round2((g.parts || []).reduce((t, p) => t + p.marks, 0) * (r.fullmarks ? r.scaledfullmarks / r.fullmarks : 1) + (g.overall || 0));
const subjectLimit = (t, r) => (t.subjectin === 'percent' ? round2((t.maxsubject * r.scaledfullmarks) / 100) : t.maxsubject);

/* ---------- grace ---------- */
// The least grace this subject needs, or why it gets none. Limits of the student over all subjects are checked in suggest.
function need(r, scheme, t) {
  const no = reason => ({ reason }), before = evaluate(r, scheme); if (r.absent) return no('Absent'); if (r.status !== 'Complete') return no('Marks are missing');
  if (t.minpercent != null && before.percent < t.minpercent - EPS) return no(`Below ${t.minpercent}% in the subject`); const limit = subjectLimit(t, r);
  if (t.type === 'fixed') { const overall = round2(Math.min(t.fixedmarks, limit, r.scaledfullmarks - before.final)); return overall > 0 ? { grace: { overall, parts: [] }, total: overall } : no('Already has full marks'); }
  if (before.result !== 'Fail') return no('');
  const parts = r.failany ? before.components.filter(c => c.result === 'Fail').map(c => ({ code: c.code, name: c.name || c.code, marks: round2(c.passmarks - c.obtained) })) : [];
  if (parts.length && t.applyto === 'overall') return no('Failed in a component'); const big = t.maxcomponent != null && parts.find(p => p.marks > t.maxcomponent + EPS); if (big) return no(`Needs ${big.marks} in ${big.name}, limit ${t.maxcomponent}`);
  const mid = evaluate(r, scheme, { overall: 0, parts }), overall = round2(Math.max(0, (passLine(r, scheme) || 0) - mid.final)); if (overall > 0 && t.applyto === 'component') return no('Failed in overall marks');
  const grace = { overall, parts }, total = graceTotal(r, grace); return total > limit + EPS ? no(`Needs ${total}, limit ${limit}`) : { grace, total };
}
const NONE = { marks: 0, subjects: 0 };
// items: every subject of the exam, [{ id, regno, r, scheme, template, selected, saved }]. saved is the grace total already given.
// Returns Map id -> { grace, total } or { reason }. The subjects that need least come first, so most subjects pass within the limit of the student.
function suggest(items) {
  const out = new Map(), by = new Map(); for (const x of items) { const k = key(x.regno); if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  for (const list of by.values()) {
    const failed = list.filter(x => evaluate(x.r, x.scheme).result === 'Fail').length, used = list.filter(x => x.saved > 0).reduce((u, x) => ({ marks: round2(u.marks + x.saved), subjects: u.subjects + 1 }), { ...NONE }), wait = [];
    for (const x of list) { if (!x.selected || x.saved > 0) continue; if (!x.template) { out.set(x.id, { reason: 'No gracing template' }); continue; } const n = need(x.r, x.scheme, x.template); if (!n.grace) out.set(x.id, n); else if (x.template.maxfailed != null && failed > x.template.maxfailed) out.set(x.id, { reason: `Failed in ${failed} subjects, limit ${x.template.maxfailed}` }); else wait.push({ x, n }); }
    for (const { x, n } of wait.sort((p, q) => p.n.total - q.n.total || String(p.x.id).localeCompare(String(q.x.id)))) { const m = overStudent(x.template, used, n.total); if (m) { out.set(x.id, { reason: m }); continue; } used.marks = round2(used.marks + n.total); used.subjects++; out.set(x.id, n); }
  }
  return out;
}
const overStudent = (t, used, total) => (t.maxstudent != null && used.marks + total > t.maxstudent + EPS ? `Total grace would be ${round2(used.marks + total)}, limit ${t.maxstudent}` : t.maxsubjects != null && used.subjects + 1 > t.maxsubjects ? `Grace is already in ${used.subjects} ${used.subjects === 1 ? 'subject' : 'subjects'}, limit ${t.maxsubjects}` : '');
// Grace typed by the user. Returns { grace, total, errors }; errors are named overall, part.<code> or total.
function checkGrace(r, scheme, t, g, { used = NONE, failed = 0 } = {}) {
  const errors = {}, num = (v, at) => { const n = numberOf(v) ?? 0; if (!Number.isFinite(n) || !two(n)) { errors[at] = 'Enter 0 or more, with at most 2 decimals'; return 0; } return n; }, overall = num(g.overall, 'overall'), parts = [];
  if (r.absent || r.status !== 'Complete') return { errors: { total: r.absent ? 'An absent student cannot get grace' : 'Marks are missing' } };
  for (const p of Array.isArray(g.parts) ? g.parts : []) { const at = `part.${text(p?.code)}`, c = r.components.find(x => x.code === text(p?.code)), m = num(p?.marks, at); if (!m) continue; if (!c) errors[at] = 'Component not found'; else if (t.applyto === 'overall') errors[at] = 'The template allows grace only in overall marks'; else if (c.obtained + m > c.fullmarks + EPS) errors[at] = `At most ${round2(c.fullmarks - c.obtained)}`; else if (t.maxcomponent != null && m > t.maxcomponent + EPS) errors[at] = `The limit is ${t.maxcomponent}`; else parts.push({ code: c.code, name: c.name || c.code, marks: m }); }
  if (overall && t.applyto === 'component') errors.overall = 'The template allows grace only in components'; const grace = { overall, parts }, total = graceTotal(r, grace), limit = subjectLimit(t, r), before = evaluate(r, scheme);
  if (!Object.keys(errors).length) { if (!total) errors.total = 'Enter the grace marks'; else if (total > limit + EPS) errors.total = `The limit of one subject is ${limit}`; else if (before.final + total > r.scaledfullmarks + EPS) errors.total = 'More than the full marks'; else if (t.minpercent != null && before.percent < t.minpercent - EPS) errors.total = `Below ${t.minpercent}% in the subject`; else if (t.maxfailed != null && failed > t.maxfailed) errors.total = `Failed in ${failed} subjects, limit ${t.maxfailed}`; else { const m = overStudent(t, used, total); if (m) errors.total = m; } }
  return { grace, total, errors };
}
// Changes when the processed marks of a student change. Grace is kept only while this stays the same.
const marksKey = r => (r.absent ? 'absent' : JSON.stringify([r.status, r.final, r.scaledfullmarks, r.passmarks ?? null, !!r.failany, (r.components || []).map(c => [c.code, c.obtained, c.fullmarks, c.passmarks ?? null])]));
module.exports = { cleanGrading, cleanGracing, bandOf, passLine, evaluate, need, suggest, checkGrace, graceTotal, subjectLimit, marksKey, APPLY };
