// Marks entry dashboard: assignment, entry and processing figures of the courses in the Exam conduct list. Pure functions, no database.
const pm = require('./pharmacyMarks'), C = require('./marksCombineRules'), { rollKey, courseKey, group } = require('./examConductRules'), { key, natural } = require('./staffGuard');
const share = (a, b) => (b ? (a >= b ? 100 : Math.min(99, Math.floor((a / b) * 100))) : 0);
const setOf = (c, mode) => (pm.modeOf(mode) === 'Remedial' ? c.remedial?.subcomponents || [] : c.subcomponents || []);
const schemeView = (s, mode) => ({ id: String(s._id), name: s.name, kind: pm.kindOf(s.kind), rulesat: s.rulesat || null, fullmarks: s.scaledfullmarks, issues: pm.structureIssues(s), components: s.components.map(c => ({ code: c.code, name: pm.compLabel(c), fullmarks: c.fullmarks, subs: setOf(c, mode).map(x => ({ id: String(x._id), name: x.name, fullmarks: x.fullmarks, questions: x.questions })) })).filter(c => c.subs.length) });
const placeOf = r => `${rollKey(r)}|${key(r.regulation)}`;
// rows: Exam conduct rows. Each gets scheme, people (its assignments), entry, and process.
function decorate(rows, { assigns, maps, schemes, shared, own, results, touched, marks, rules, mode, today }) {
  const byPlace = group(assigns, placeOf), mapOf = new Map(maps.map(m => [courseKey(m), m])), common = new Map(shared.map(x => [`${key(x.examcode)}|${key(x.programcode)}|${key(x.coursecode)}|${x.subcomponentid}`, x.n])), mine = new Map(own.map(x => [String(x._id), x.n])), code = r => `${key(r.examcode)}|${key(r.programcode)}|${key(r.coursecode)}`, done = new Map(results.map(x => [code(x), x])), last = new Map(touched.map(x => [code(x), x.at])), over = new Map(marks ? marks.map(x => [x.k, x]) : []);
  return rows.map(r => {
    const here = { ...r, examcode: r.exam.examcode }, l = r.exam.examcode ? byPlace.get(placeOf(here)) || [] : [], map = mapOf.get(courseKey(r)), scheme = schemes.get(String(l[0]?.structureid || map?.structureid || '')), k = code(here), day = r.day || { present: 0, absent: 0 };
    // Marks are entered for students with attendance Yes. Marks from before attendance was needed still count.
    const old = Math.max(0, ...l.flatMap(x => (x.examinerno != null ? (x.regnos?.length ? [] : [Math.ceil((mine.get(String(x._id)) || 0) / (x.subcomponentids.length || 1))]) : x.subcomponentids.map(id => common.get(`${k}|${id}`) || 0)))), n = Math.min(r.roll.count, Math.max(day.present, old));
    const people = l.map(x => {
      const no = x.examinerno || 1, own2 = x.examinerno != null, size = x.regnos?.length || n, expected = size * x.subcomponentids.length, entered = Math.min(expected, own2 ? mine.get(String(x._id)) || 0 : x.subcomponentids.reduce((t, id) => t + (common.get(`${k}|${id}`) || 0), 0)), comp = scheme?.components.find(c => c.code === x.componentcode);
      return { id: String(x._id), no, several: own2, extra: x.purpose === 'Deviation', name: x.username || x.useremail, email: x.useremail, code: x.componentcode, component: comp?.name || x.componentcode, subs: x.subcomponentids, subnames: x.subcomponentids.map(id => comp?.subs.find(y => y.id === id)?.name || '').filter(Boolean).join(', '), start: x.startdate, end: x.enddate, window: pm.windowState(x, today), active: x.status === 'Active', students: size, expected, entered, percent: share(entered, expected), moved: (x.reassigned || []).map(m => ({ from: m.fromname, to: m.toname, marks: m.marks, reason: m.reason, at: m.at })) };
    }).sort((a, b) => natural(a.code, b.code) || a.no - b.no || natural(a.subnames, b.subnames));
    const live = people.filter(p => p.active || p.entered), covered = new Set(live.flatMap(p => p.subs)), subs = scheme ? scheme.components.flatMap(c => c.subs.map(x => x.id)) : [], left = subs.filter(id => !covered.has(id)).length, expected = live.reduce((t, p) => t + p.expected, 0), entered = live.reduce((t, p) => t + p.entered, 0), res = done.get(k), changed = !!(res && ((last.get(k) && last.get(k) > res.at) || (scheme?.rulesat && scheme.rulesat > res.at))), high = over.get(k), rule = rules.get(k);
    return { id: r.id, regulation: r.regulation, program: r.program, programcode: r.programcode, semester: r.semester, course: r.course, coursecode: r.coursecode, coursetype: r.coursetype, students: r.students, exam: { state: r.exam.state, examcode: r.exam.examcode, name: r.exam.name }, roll: { count: r.roll.count, state: r.roll.state, attended: day.present, absent: day.absent, marks: n }, scheme: scheme ? { id: scheme.id, name: scheme.name, kind: scheme.kind, ready: !scheme.issues.length } : null,
      assign: { state: !people.length ? 'todo' : left ? 'part' : 'done', left, subs: subs.length, examiners: new Set(live.map(p => p.email)).size, most: Math.max(0, ...live.map(p => p.no)) }, people, entry: { expected, entered, percent: share(entered, expected), state: !expected ? 'todo' : entered >= expected ? 'done' : entered ? 'part' : 'todo' },
      process: { state: !res ? 'todo' : changed || res.complete < res.n ? 'part' : 'done', n: res?.n || 0, complete: res?.complete || 0, changed, at: res?.at || null, over: high?.over || 0, third: high?.third || 0, several: people.some(p => p.several), rule: rule ? { method: rule.method, finalmethod: rule.finalmethod, limit: rule.limit, limittype: rule.limittype } : null } };
  });
}
// Students whose marks differ by more than the limit, for each course with several examiners and a saved rule.
function highDifference(assigns, own, rules) {
  const code = r => `${key(r.examcode)}|${key(r.programcode)}|${key(r.coursecode)}`, by = group(own, e => `${e.assignmentid}|${e.subcomponentid}`), out = [];
  for (const [k, l] of group(assigns.filter(x => x.examinerno != null), code)) {
    const rule = rules.get(k); if (!rule) continue; const accepted = new Set(rule.accepted || []), o = { k, over: 0, third: 0 };
    for (const sub of new Set(l.flatMap(x => x.subcomponentids))) {
      const list = l.filter(x => x.subcomponentids.includes(sub)).map(x => ({ x, m: new Map((by.get(`${x._id}|${sub}`) || []).map(e => [e.regno, e])), only: x.regnos?.length ? new Set(x.regnos) : null })).filter(y => y.x.status === 'Active' || y.m.size);
      for (const regno of new Set(list.flatMap(y => [...y.m.keys()]))) { const ex = list.filter(y => !y.only || y.only.has(regno)).map(y => ({ no: y.x.examinerno, extra: y.x.purpose === 'Deviation', total: y.m.get(regno)?.total ?? null })), full = list.map(y => y.m.get(regno)?.fullmarks).find(Boolean) || 0, s = C.decide(ex, full, rule, accepted.has(`${regno}|${sub}`)).state; if (s === 'over' || s === 'third') o[s]++; }
    }
    out.push(o);
  }
  return out;
}
function summary(rows) {
  const made = rows.filter(r => r.exam.state === 'done'), given = made.filter(r => r.people.length), sum = (l, f) => l.reduce((n, r) => n + f(r), 0), emails = new Map(); for (const r of given) for (const p of r.people) if (p.active || p.entered) { const o = emails.get(p.email) || { expected: 0, entered: 0, late: false }; o.expected += p.expected; o.entered += p.entered; if (p.window === 'Closed' && p.entered < p.expected) o.late = true; emails.set(p.email, o); }
  const people = [...emails.values()], expected = sum(given, r => r.entry.expected), entered = sum(given, r => r.entry.entered);
  return { courses: made.length, assigned: made.filter(r => r.assign.state === 'done').length, part: made.filter(r => r.assign.state === 'part').length, several: given.filter(r => r.process.several).length, assignpercent: share(made.filter(r => r.assign.state === 'done').length, made.length), expected, entered, entrypercent: share(entered, expected), examiners: people.length, finished: people.filter(p => p.expected && p.entered >= p.expected).length, late: people.filter(p => p.late).length, processed: given.filter(r => r.process.state === 'done').length, changed: given.filter(r => r.process.changed).length, given: given.length, processpercent: share(given.filter(r => r.process.state === 'done').length, made.length), over: sum(given, r => r.process.over), third: sum(given, r => r.process.third) };
}
module.exports = { decorate, highDifference, summary, schemeView, setOf, placeOf, share };
