// Setup screens of Academic coordinator dashboard 2 (/api/v2/academic-coordinator-2/setup): Program master, marks structures
// (general and pharmacy), regulations and semesters. They share the data of the original pages. Everyone on the dashboard may
// look; changing needs the original page in Menu access. Users of Programwise access change only what belongs to their programs.
const M = n => require(`../Models/${n}`), User = M('user'), Program = M('mprograms'), CourseMap = M('regulationcoursemapds'), Regulation = M('regulationmasterds'), Semester = M('semestermasterds');
const Structure = M('pharmamarkstructureds'), StructureMap = M('pharmamarkcoursemapds'), Entry = M('pharmamarkentryds'), Assign = M('pharmamarkassignds');
const { canOpen } = require('../services/crm2PageAccess'), { inScope } = require('../services/academicCoordinatorScope'), pm = require('../services/pharmacyMarks'), S = require('../services/coordinatorSetupRules'), { text, key } = require('../services/onboardingRules');
const PAGES = { programs: '/programmanagement', general: '/general-marks-structures', pharmacy: '/pharmacy-marks-structures', regulation: '/regulationmaster', semester: '/semester-master' };
const NAMES = { programs: 'Program master', general: 'General marks structures', pharmacy: 'Pharmacy marks structures', regulation: 'Regulation master', semester: 'Semester master' };
const kindOf = v => (key(v) === 'pharmacy' ? 'pharmacy' : 'general'), plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

// only: { page, year } is Program master new: the same programs, always of one academic year, allowed by its own page.
function attach(router, { run, fail, oid, exact, uniq }, only = null) {
  const may = (a, what) => canOpen(a, [only ? only.page : PAGES[what]]), ofYear = p => !only || key(p.year) === key(only.year);
  const need = async (a, what) => { if (!await may(a, what)) throw fail(`You can look, but not change this. Ask your administrator to allow ${NAMES[what]} in Menu access`, 403); };
  const invalid = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors }); };
  const open = (a, code) => !a.scope || a.scope.some(s => s.programcode === key(code));
  const ids = v => { const list = [...new Set(Array.isArray(v) ? v : [])].map(oid); if (!list.length) throw fail('Select at least one'); if (list.length > 500) throw fail('Select at most 500 at a time'); return list; };
  const uploaded = v => { if (!Array.isArray(v) || !v.length || v.some(r => !r || typeof r !== 'object')) throw fail('The file has no rows'); if (v.length > 2000) throw fail('Upload at most 2,000 rows at a time'); return v; };

  /* ---------- Program master ---------- */
  const programsOf = async a => (await Program.find({ colid: a.colid }).sort({ year: -1, Order: 1, program: 1 }).lean()).filter(p => open(a, p.programcode) && ofYear(p));
  const courseUse = async a => new Map((await CourseMap.aggregate([{ $match: { colid: a.colid, status: { $not: /^inactive$/i } } }, { $group: { _id: { code: '$programcode', year: '$academicyear' }, n: { $sum: 1 }, credits: { $sum: '$credit' } } }])).map(g => [`${key(g._id.code)}|${key(g._id.year)}`, g]));
  router.get('/setup/programs', run(async (req, res, a) => {
    const [rows, use, students, canedit] = await Promise.all([programsOf(a), courseUse(a), User.aggregate([{ $match: { colid: a.colid, role: /^student$/i } }, { $group: { _id: '$programcode', n: { $sum: 1 } } }]), may(a, 'programs')]), count = new Map(); for (const s of students) count.set(key(s._id), (count.get(key(s._id)) || 0) + s.n);
    const lists = Object.fromEntries(['year', 'level', 'type', 'programgroup', 'institution', 'faculty', 'department', 'shift'].map(f => [f, uniq(rows.map(p => p[f]))]));
    const m = await masters(a.colid); lists.institution = uniq([...lists.institution, ...m.institutions]); lists.faculty = uniq([...lists.faculty, ...m.faculties]); lists.department = uniq([...lists.department, ...m.departments]);
    res.json({ canedit, restricted: !!a.scope, lists, rows: rows.map(p => { const u = use.get(`${key(p.programcode)}|${key(p.year)}`); return { _id: String(p._id), ...Object.fromEntries(S.PROGRAM_FIELDS.map(f => [f, p[f] ?? ''])), program: text(p.program) || text(p.name), courses: u?.n || 0, coursecredits: Math.round((u?.credits || 0) * 100) / 100, students: count.get(key(p.programcode)) || 0 }; }) });
  }));
  router.get('/setup/staff', run(async (req, res, a) => { const term = text(req.query.search).slice(0, 80); if (term.length < 2) return res.json({ rows: [] }); const m = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); res.json({ rows: await User.find({ colid: a.colid, role: { $not: /^student$/i }, $or: [{ name: m }, { email: m }] }).select('name email -_id').sort({ name: 1 }).limit(25).lean() }); }));
  const incharge = async (a, value, errors, before) => {
    const email = value.programinchargeemail, name = value.programincharge; if (!email && !name) return; if (before && email === text(before.programinchargeemail) && name === text(before.programincharge)) return;
    const people = await User.find({ colid: a.colid, role: { $not: /^student$/i }, ...(email ? { email: exact(email) } : { name: exact(name) }) }).select('name email').limit(2).lean();
    if (people.length !== 1) errors.programinchargeemail = email || !people.length ? 'Choose a staff user of this institution' : 'Several users have this name. Give the email'; else { value.programincharge = people[0].name; value.programinchargeemail = people[0].email; }
  };
  const programOf = async (a, id) => { const p = await Program.findOne({ _id: oid(id), colid: a.colid }).lean(); if (!p || !ofYear(p)) throw fail('Program not found', 404); if (!open(a, p.programcode)) throw fail('This program is not open to you', 403); return p; };
  const all = a => Program.find({ colid: a.colid }).select('year program name programcode').lean();
  router.post('/setup/programs/save', run(async (req, res, a) => {
    await need(a, 'programs'); const before = req.body.id ? await programOf(a, req.body.id) : null, others = (await all(a)).filter(p => String(p._id) !== String(before?._id)), { value, errors } = S.cleanProgram(req.body, { others, before });
    await incharge(a, value, errors, before); if (!errors.programcode && !open(a, value.programcode)) errors.programcode = 'This program code is not open to you in Programwise access';
    if (before && !errors.programcode && !errors.year && (key(before.programcode) !== key(value.programcode) || key(before.year) !== key(value.year))) { const n = await CourseMap.countDocuments({ colid: a.colid, programcode: exact(before.programcode), academicyear: exact(before.year) }); if (n) errors[key(before.programcode) !== key(value.programcode) ? 'programcode' : 'year'] = `${plural(n, 'course')} already use ${text(before.programcode)} in ${text(before.year)}, so this cannot change`; }
    invalid(errors); const doc = { ...value, name: value.program, user: a.email };
    if (before) await Program.updateOne({ _id: before._id, colid: a.colid }, { $set: doc }, { runValidators: true }); else await Program.create({ ...doc, colid: a.colid });
    res.json({ message: `${value.program} saved` });
  }));
  router.post('/setup/programs/delete', run(async (req, res, a) => {
    await need(a, 'programs'); const p = await programOf(a, req.body.id), code = exact(p.programcode), last = (await Program.countDocuments({ colid: a.colid, programcode: code })) === 1;
    const twin = await Program.exists({ colid: a.colid, _id: { $ne: p._id }, programcode: code, year: p.year }), courses = twin ? 0 : await CourseMap.countDocuments({ colid: a.colid, programcode: code, ...(last ? {} : { academicyear: exact(p.year) }) }), students = last ? await User.countDocuments({ colid: a.colid, role: /^student$/i, programcode: code }) : 0;
    if (courses || students) throw fail(`${text(p.program) || p.name} is used by ${[courses && plural(courses, 'course'), students && plural(students, 'student')].filter(Boolean).join(' and ')}. Set its status to Inactive instead`, 409);
    await Program.deleteOne({ _id: p._id, colid: a.colid }); res.json({ message: `${text(p.program) || p.name} deleted` });
  }));
  const CHANGE = ['institution', 'faculty', 'department', 'status1', 'excluded'];
  router.post('/setup/programs/change', run(async (req, res, a) => {
    await need(a, 'programs'); const patch = {}; for (const f of CHANGE) if (text(req.body.patch?.[f])) patch[f] = text(req.body.patch[f]);
    if (!Object.keys(patch).length) throw fail('Choose what to change'); const { errors } = S.cleanProgram({ year: '2026-27', program: 'x', programcode: 'x', ...patch }); invalid(errors);
    const list = ids(req.body.ids); for (const id of list) await programOf(a, id); const r = await Program.updateMany({ _id: { $in: list }, colid: a.colid }, { $set: { ...patch, user: a.email } }, { runValidators: true }); res.json({ message: `${plural(r.matchedCount, 'program')} changed` });
  }));
  router.post('/setup/programs/copy', run(async (req, res, a) => {
    await need(a, 'programs'); const year = text(req.body.year); if (!S.validYear(year)) invalid({ year: 'Write the year like 2027-28' });
    const have = new Set((await all(a)).filter(p => key(p.year) === key(year)).map(p => key(p.programcode))), docs = [], skipped = [];
    for (const id of ids(req.body.ids)) { const p = await programOf(a, id), k = key(p.programcode); if (have.has(k)) { skipped.push(text(p.programcode)); continue; } have.add(k); const { _id, __v, ...rest } = p; docs.push({ ...rest, name: p.name || p.program, year, user: a.email }); }
    if (docs.length) await Program.insertMany(docs); res.json({ message: `${plural(docs.length, 'program')} copied to ${year}${skipped.length ? `. Already there: ${skipped.join(', ')}` : ''}` });
  }));
  async function checkPrograms(a, rows) {
    const others = await all(a), out = [];
    for (const r of uploaded(rows)) { const { value, errors } = S.cleanProgram(r, { others }); if (/^sample/i.test(value.program)) errors.program = 'This is a sample row. Enter the real data'; await incharge(a, value, errors); if (!errors.programcode && !open(a, value.programcode)) errors.programcode = 'This program code is not open to you'; const error = [...new Set(Object.values(errors))].join('. '); if (!error) others.push(value); out.push({ ...value, rowNumber: r.rowNumber, error, value }); }
    return out;
  }
  router.post('/setup/programs/upload-check', run(async (req, res, a) => { await need(a, 'programs'); res.json({ rows: (await checkPrograms(a, req.body.rows)).map(({ value, ...r }) => r) }); }));
  router.post('/setup/programs/upload', run(async (req, res, a) => {
    await need(a, 'programs'); const results = [];
    for (const { value, error, rowNumber } of await checkPrograms(a, req.body.rows)) { let e = error; if (!e) try { await Program.create({ ...value, name: value.program, colid: a.colid, user: a.email }); } catch (x) { e = x.message; } results.push({ rowNumber, program: value.program, programcode: value.programcode, status: e ? 'Failed' : 'Saved', error: e || '' }); }
    res.json({ results });
  }));

  /* ---------- marks structures ---------- */
  const mine = (a, maps) => maps.every(m => inScope(a.scope, m)), structureOf = async (a, id) => { const s = await Structure.findOne({ _id: oid(id), colid: a.colid }).lean(); if (!s) throw fail('Structure not found', 404); return s; };
  const mapsOf = (a, id) => StructureMap.find({ colid: a.colid, structureid: id }).lean();
  const guard = async (a, s) => { await need(a, pm.kindOf(s.kind)); const maps = await mapsOf(a, s._id); if (!mine(a, maps)) throw fail('Courses of other programs use this structure, so you cannot change it. Make a copy instead', 403); return maps; };
  router.get('/setup/structures', run(async (req, res, a) => {
    const [list, maps, entered, assigned, general, pharmacy] = await Promise.all([Structure.find({ colid: a.colid }).sort({ name: 1 }).lean(), StructureMap.find({ colid: a.colid }).sort({ academicyear: -1, program: 1, semester: 1, course: 1 }).lean(), Entry.distinct('subcomponentid', { colid: a.colid }), Assign.distinct('subcomponentids', { colid: a.colid }), may(a, 'general'), may(a, 'pharmacy')]), by = new Map(); for (const m of maps) { const k = String(m.structureid); by.set(k, [...(by.get(k) || []), m]); }
    const marked = new Set(entered.map(String)), given = new Set(assigned.map(String));
    res.json({ canedit: { general, pharmacy }, rows: list.map(s => { const own = by.get(String(s._id)) || [], subs = pm.allSubs(s).map(x => String(x.sub._id)); return { ...pm.structureSummary(s, own), _id: String(s._id), updatedAt: s.updatedAt, structure: s, maps: own.filter(m => inScope(a.scope, m)), others: own.filter(m => !inScope(a.scope, m)).length, locked: subs.filter(id => marked.has(id)), given: subs.filter(id => given.has(id)), editable: (pm.kindOf(s.kind) === 'general' ? general : pharmacy) && mine(a, own) }; }) });
  }));
  router.post('/setup/structures/save', run(async (req, res, a) => {
    const before = req.body.id ? await structureOf(a, req.body.id) : null, kind = before ? pm.kindOf(before.kind) : kindOf(req.body.kind); if (before) await guard(a, before); else await need(a, kind);
    if (before && req.body.updatedAt && new Date(req.body.updatedAt).getTime() !== new Date(before.updatedAt).getTime()) throw fail('Someone else changed this structure. Close and open it again', 409);
    const doc = pm.normaliseStructure(req.body, kind), subs = doc.components.flatMap(c => [...c.subcomponents, ...c.remedial.subcomponents]);
    if (await Structure.exists({ colid: a.colid, name: exact(doc.name), ...(before ? { _id: { $ne: before._id } } : {}) })) invalid({ name: `${doc.name} already exists` });
    const issues = pm.structureIssues(doc); if (issues.length) throw fail(issues.join('. '));
    if (!before) { subs.forEach(s => delete s._id); const made = await Structure.create({ ...doc, colid: a.colid, user: a.email }); return res.json({ id: String(made._id), message: `${doc.name} created` }); }
    const known = new Set(pm.allSubs(before).map(x => String(x.sub._id))), kept = new Set(subs.map(s => s._id).filter(Boolean)); if ([...kept].some(id => !known.has(id))) throw fail('Invalid sub-component');
    const q = { colid: a.colid, structureid: before._id }, problems = pm.breakingEdits(before, doc, new Set((await Entry.distinct('subcomponentid', q)).map(String))), given = new Set((await Assign.distinct('subcomponentids', q)).map(String));
    for (const { sub } of pm.allSubs(before)) if (given.has(String(sub._id)) && !kept.has(String(sub._id))) problems.push(`${sub.name} is given to a teacher for marks entry and cannot be removed`);
    if (problems.length) throw fail([...new Set(problems)].join('. '), 409);
    const r = await Structure.updateOne({ _id: before._id, colid: a.colid, updatedAt: before.updatedAt }, { $set: { ...doc, ...pm.ruleStamp(before, doc), user: a.email } }, { runValidators: true }); if (!r.matchedCount) throw fail('Someone else changed this structure. Close and open it again', 409);
    res.json({ id: String(before._id), message: `${doc.name} saved` });
  }));
  router.post('/setup/structures/delete', run(async (req, res, a) => { const s = await structureOf(a, req.body.id), maps = await guard(a, s); if (maps.length) throw fail(`${plural(maps.length, 'course')} use this structure. Remove them first`, 409); await Structure.deleteOne({ _id: s._id, colid: a.colid }); res.json({ message: `${s.name} deleted` }); }));
  router.get('/setup/courses', run(async (req, res, a) => {
    const academicyear = text(req.query.academicyear); if (!academicyear) throw fail('Choose an academic year'); const q = { colid: a.colid, academicyear }, [courses, maps, names] = await Promise.all([CourseMap.find({ ...q, status: { $not: /^inactive$/i } }).select('regulation program programcode semester course coursecode').sort({ program: 1, semester: 1, course: 1 }).limit(10000).lean(), StructureMap.find(q).lean(), Structure.find({ colid: a.colid }).select('name').lean()]);
    const at = c => ['regulation', 'programcode', 'semester', 'coursecode'].map(f => key(c[f])).join('|'), by = new Map(maps.map(m => [at(m), m])), name = new Map(names.map(s => [String(s._id), s.name])), seen = new Set();
    res.json({ rows: courses.filter(c => ['regulation', 'programcode', 'semester', 'coursecode'].every(f => text(c[f])) && inScope(a.scope, c) && !seen.has(at(c)) && seen.add(at(c))).map(c => ({ ...c, _id: String(c._id), structure: name.get(String(by.get(at(c))?.structureid)) || '' })) });
  }));
  router.post('/setup/structures/assign', run(async (req, res, a) => {
    const s = await structureOf(a, req.body.id); await need(a, pm.kindOf(s.kind)); const courses = await CourseMap.find({ colid: a.colid, _id: { $in: ids(req.body.courseids) } }).lean(); if (!courses.length) throw fail('Choose the courses'); if (courses.some(c => !inScope(a.scope, c))) throw fail('A course is not open to you', 403);
    const issues = pm.structureIssues(s); if (issues.length) throw fail(`Finish this structure first: ${issues.join('. ')}`);
    let added = 0; const skipped = []; for (const c of courses) { const q = Object.fromEntries(['academicyear', 'regulation', 'programcode', 'semester', 'coursecode'].map(f => [f, exact(c[f])])); if (await StructureMap.exists({ colid: a.colid, ...q })) { skipped.push(c.course); continue; } await StructureMap.create({ colid: a.colid, structureid: s._id, ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode'].map(f => [f, c[f]])), user: a.email }); added++; }
    res.json({ message: `${plural(added, 'course')} added${skipped.length ? `. Already with a structure: ${skipped.join(', ')}` : ''}` });
  }));
  router.post('/setup/structures/unassign', run(async (req, res, a) => {
    const m = await StructureMap.findOne({ _id: oid(req.body.id), colid: a.colid }).lean(); if (!m) throw fail('Course not found', 404); if (!inScope(a.scope, m)) throw fail('This program is not open to you', 403); await need(a, pm.kindOf((await structureOf(a, String(m.structureid))).kind));
    const q = { colid: a.colid, academicyear: m.academicyear, programcode: m.programcode, coursecode: m.coursecode, structureid: m.structureid }; if (await Entry.exists(q)) throw fail('Marks are already entered for this course, so it cannot be removed', 409); if (await Assign.exists(q)) throw fail('Marks entry is assigned for this course. Remove that first', 409);
    await StructureMap.deleteOne({ _id: m._id, colid: a.colid }); res.json({ message: `${m.course || m.coursecode} removed` });
  }));
  // Assessment schemes: gives one marks structure to many courses, changes it, or removes it. A course keeps its structure
  // once marks entry has been given out or marks are entered. id '' removes.
  const PLACE = ['academicyear', 'regulation', 'programcode', 'semester', 'coursecode'], placeOf = c => PLACE.map(f => key(c[f])).join('|');
  const heldBy = async (a, m) => { const q = { colid: a.colid, academicyear: m.academicyear, programcode: m.programcode, coursecode: m.coursecode, structureid: m.structureid }; return await Entry.exists(q) ? 'marks are already entered' : await Assign.exists(q) ? 'marks entry is already given to a teacher' : ''; };
  const mapOf = (a, c) => StructureMap.findOne({ colid: a.colid, ...Object.fromEntries(PLACE.map(f => [f, exact(c[f])])) }).lean();
  // allowed(kind) says whether the user may change structures of that kind.
  async function giveScheme(a, c, s, allowed) {
    if (PLACE.some(f => !text(c[f]))) return { state: 'skipped', reason: 'its regulation, semester or code is empty' };
    const old = await mapOf(a, c); if (!old && !s) return { state: 'same' }; if (old && s && String(old.structureid) === String(s._id)) return { state: 'same' };
    if (old) {
      const was = await Structure.findOne({ _id: old.structureid, colid: a.colid }).select('kind').lean(); if (was && !await allowed(pm.kindOf(was.kind))) return { state: 'skipped', reason: `you cannot change ${pm.kindOf(was.kind)} schemes` };
      const held = await heldBy(a, old); if (held) return { state: 'skipped', reason: held };
      const q = { _id: old._id, colid: a.colid, structureid: old.structureid }, r = s ? await StructureMap.updateOne(q, { $set: { structureid: s._id, program: c.program, course: c.course, user: a.email } }) : await StructureMap.deleteOne(q);
      return (s ? r.matchedCount : r.deletedCount) ? { state: s ? 'changed' : 'removed' } : { state: 'skipped', reason: 'someone else has just changed it' };
    }
    try { await StructureMap.create({ colid: a.colid, structureid: s._id, ...Object.fromEntries([...PLACE, 'program', 'course'].map(f => [f, c[f]])), user: a.email }); return { state: 'added' }; }
    catch (e) { if (e.code === 11000) return { state: 'skipped', reason: 'someone else has just added one' }; throw e; }
  }
  const allower = a => { const m = new Map(); return kind => { if (!m.has(kind)) m.set(kind, may(a, kind)); return m.get(kind); }; };
  router.post('/setup/schemes/apply', run(async (req, res, a) => {
    const id = text(req.body.id), s = id ? await structureOf(a, id) : null; if (s) { await need(a, pm.kindOf(s.kind)); const issues = pm.structureIssues(s); if (issues.length) throw fail(`Finish this scheme first: ${issues.join('. ')}`); }
    const wanted = ids(req.body.courseids), courses = await CourseMap.find({ colid: a.colid, _id: { $in: wanted }, status: { $not: /^inactive$/i } }).lean(); if (courses.length !== wanted.length) throw fail('A course was not found. Refresh and try again', 404); if (courses.some(c => !inScope(a.scope, c))) throw fail('A course is not open to you', 403);
    const out = { added: 0, changed: 0, removed: 0, same: 0, skipped: [] }, seen = new Set(), allowed = allower(a);
    for (const c of courses) { if (seen.has(placeOf(c))) continue; seen.add(placeOf(c)); const r = await giveScheme(a, c, s, allowed); if (r.state === 'skipped') out.skipped.push({ course: c.course, coursecode: c.coursecode, reason: r.reason }); else out[r.state]++; }
    const parts = [['added', out.added], ['changed', out.changed], ['removed', out.removed]].filter(([, n]) => n).map(([l, n]) => `${plural(n, 'course')} ${l}`), name = s ? `${s.name}: ` : '';
    res.json({ ...out, message: `${name}${parts.join(', ') || 'nothing changed'}${out.skipped.length ? `. ${plural(out.skipped.length, 'course')} left as before` : ''}` });
  }));
  // One Excel row for each course. Semester 1, Sem 1 and 1 are the same.
  const semKey = v => key(v).replace(/^sem(ester)?[\s.-]*(?=\w)/, '');
  async function checkSchemes(a, input) {
    const rows = uploaded(input), years = uniq(rows.map(r => r.academicyear)), [courses, structures, maps] = await Promise.all([CourseMap.find({ colid: a.colid, academicyear: { $in: years.map(exact) }, status: { $not: /^inactive$/i } }).lean(), Structure.find({ colid: a.colid }).lean(), StructureMap.find({ colid: a.colid, academicyear: { $in: years.map(exact) } }).lean()]);
    const at = r => [key(r.academicyear), key(r.regulation), key(r.programcode), semKey(r.semester), key(r.coursecode)].join('|'), byCourse = new Map(), byMap = new Map(maps.map(m => [placeOf(m), m])), byName = new Map(structures.map(s => [key(s.name), s])), byId = new Map(structures.map(s => [String(s._id), s])), seen = new Map(), allowed = allower(a);
    for (const c of courses) if (!byCourse.has(at(c))) byCourse.set(at(c), c);
    const out = []; for (const r of rows) {
      const missing = [['academicyear', 'academic year'], ['regulation', 'regulation'], ['programcode', 'program code'], ['semester', 'semester'], ['coursecode', 'course code'], ['structure', 'scheme']].find(([f]) => !text(r[f])), c = byCourse.get(at(r)), s = byName.get(key(r.structure)), old = c && byMap.get(placeOf(c)), was = old && byId.get(String(old.structureid)), same = old && s && String(old.structureid) === String(s._id);
      let error = missing ? `Enter the ${missing[1]}` : !c || !inScope(a.scope, c) ? 'No active course with this year, regulation, program code, semester and course code' : seen.has(at(r)) ? `This course is already in row ${seen.get(at(r))}` : !s ? 'No scheme with this name' : pm.structureIssues(s).length ? 'The marks of this scheme do not add up' : !await allowed(pm.kindOf(s.kind)) || (was && !same && !await allowed(pm.kindOf(was.kind))) ? 'You are not allowed to change this kind of scheme' : '';
      if (!error && old && !same) { const held = await heldBy(a, old); if (held) error = `Cannot be changed: ${held}`; } if (c && !seen.has(at(r))) seen.set(at(r), r.rowNumber);
      out.push({ c, s, view: { rowNumber: r.rowNumber, ...Object.fromEntries([...PLACE, 'structure'].map(f => [f, text(r[f])])), course: c && inScope(a.scope, c) ? c.course : '', now: c && inScope(a.scope, c) ? was?.name || '' : '', error, warning: error ? '' : same ? 'Already has this scheme' : was ? `Replaces ${was.name}` : '' } });
    } return out;
  }
  router.post('/setup/schemes/upload-check', run(async (req, res, a) => res.json({ rows: (await checkSchemes(a, req.body.rows)).map(x => x.view) })));
  router.post('/setup/schemes/upload', run(async (req, res, a) => {
    const results = [], allowed = allower(a); for (const { c, s, view } of await checkSchemes(a, req.body.rows)) { let error = view.error, state = 'Failed'; if (!error) { const r = await giveScheme(a, c, s, allowed); if (r.state === 'skipped') error = `Not changed: ${r.reason}`; else state = r.state === 'changed' ? 'Updated' : r.state === 'same' ? 'Skipped' : 'Saved'; if (r.state === 'same') error = 'Already has this scheme'; } results.push({ ...view, error, status: state }); }
    res.json({ results });
  }));
  async function checkStructures(a, rows) {
    const [general, pharmacy, names] = await Promise.all([may(a, 'general'), may(a, 'pharmacy'), Structure.find({ colid: a.colid }).distinct('name')]); if (!general && !pharmacy) await need(a, 'general');
    const { drafts, errors } = S.structuresFromRows(uploaded(rows), names), allowed = drafts.filter(d => { const ok = d.doc.kind === 'general' ? general : pharmacy; if (!ok) d.rows.forEach(i => { errors[i] = `You cannot add ${d.doc.kind} structures`; }); return ok; }); return { drafts: allowed, errors };
  }
  const row = (r, i, errors) => ({ ...Object.fromEntries(['name', 'kind', 'overallpassmarks', 'failinany', 'component', 'componentpassmarks', 'subcomponent', 'set', 'subfullmarks', 'scaledmarks', 'questions'].map(f => [f, text(r[f])])), rowNumber: r.rowNumber, error: errors[i] || '' });
  router.post('/setup/structures/upload-check', run(async (req, res, a) => { const { errors } = await checkStructures(a, req.body.rows); res.json({ rows: req.body.rows.map((r, i) => row(r, i, errors)) }); }));
  router.post('/setup/structures/upload', run(async (req, res, a) => { const { drafts, errors } = await checkStructures(a, req.body.rows); for (const d of drafts) try { await Structure.create({ ...d.doc, colid: a.colid, user: a.email }); } catch (e) { d.rows.forEach(i => { errors[i] = e.code === 11000 ? 'This name already exists' : e.message; }); } res.json({ results: req.body.rows.map((r, i) => { const x = row(r, i, errors); return { ...x, status: x.error ? 'Failed' : 'Saved' }; }) }); }));

  /* ---------- regulations and semesters ---------- */
  const MASTER = { regulation: { Model: Regulation, field: 'regulation', active: r => r.isactive !== 'No', doc: v => ({ regulation: v.name, description: v.description, isactive: v.active ? 'Yes' : 'No' }) }, semester: { Model: Semester, field: 'semester', active: r => !/^inactive$/i.test(text(r.status)), doc: (v, a) => ({ semester: v.name, description: v.description, status: v.active ? 'Active' : 'Inactive', user: a.email }) } };
  const master = req => { const m = Object.hasOwn(MASTER, req.params.kind) && MASTER[req.params.kind]; if (!m) throw fail('Not found', 404); return { ...m, kind: req.params.kind }; };
  const listOf = async (a, m) => { const [rows, use] = await Promise.all([m.Model.find({ colid: a.colid }).lean(), CourseMap.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: `$${m.field}`, n: { $sum: 1 } } }])]), n = new Map(); for (const u of use) n.set(key(u._id), (n.get(key(u._id)) || 0) + u.n); return rows.map(r => ({ _id: String(r._id), name: text(r[m.field]), description: text(r.description), active: m.active(r), courses: n.get(key(r[m.field])) || 0 })).sort((x, y) => x.name.localeCompare(y.name, undefined, { numeric: true })); };
  router.get('/setup/master/:kind', run(async (req, res, a) => { const m = master(req), [rows, canedit] = await Promise.all([listOf(a, m), may(a, m.kind)]); res.json({ rows, canedit }); }));
  router.post('/setup/master/:kind/save', run(async (req, res, a) => {
    const m = master(req); await need(a, m.kind); const rows = await listOf(a, m), old = req.body.id ? rows.find(r => r._id === oid(req.body.id)) : null; if (req.body.id && !old) throw fail('Record not found', 404);
    const { value, errors } = S.cleanMaster(m.kind, req.body, rows.filter(r => r !== old)); if (old?.courses && key(old.name) !== key(value.name) && !errors.name) errors.name = `${plural(old.courses, 'course')} use ${old.name}, so it cannot be renamed`; invalid(errors);
    if (old) await m.Model.updateOne({ _id: old._id, colid: a.colid }, { $set: m.doc(value, a) }); else await m.Model.create({ ...m.doc(value, a), colid: a.colid }); res.json({ message: `${value.name} saved` });
  }));
  router.post('/setup/master/:kind/delete', run(async (req, res, a) => { const m = master(req); await need(a, m.kind); const old = (await listOf(a, m)).find(r => r._id === oid(req.body.id)); if (!old) throw fail('Record not found', 404); if (old.courses) throw fail(`${plural(old.courses, 'course')} use ${old.name}. Make it inactive instead`, 409); await m.Model.deleteOne({ _id: old._id, colid: a.colid }); res.json({ message: `${old.name} deleted` }); }));
  const checkMaster = async (a, m, rows) => { const list = await listOf(a, m); return uploaded(rows).map(r => { const { value, errors } = S.cleanMaster(m.kind, r, list); if (/^sample/i.test(value.description)) errors.sample = 'This is a sample row. Enter the real data'; const error = Object.values(errors).join('. '); if (!error) list.push(value); return { name: value.name, description: value.description, status: value.active ? 'Active' : 'Inactive', rowNumber: r.rowNumber, error, value }; }); };
  router.post('/setup/master/:kind/upload-check', run(async (req, res, a) => { const m = master(req); await need(a, m.kind); res.json({ rows: (await checkMaster(a, m, req.body.rows)).map(({ value, ...r }) => r) }); }));
  router.post('/setup/master/:kind/upload', run(async (req, res, a) => { const m = master(req), results = []; await need(a, m.kind); for (const r of await checkMaster(a, m, req.body.rows)) { let e = r.error; if (!e) try { await m.Model.create({ ...m.doc(r.value, a), colid: a.colid }); } catch (x) { e = x.message; } results.push({ rowNumber: r.rowNumber, name: r.name, status: e ? 'Failed' : 'Saved', error: e }); } res.json({ results }); }));
}
// Institutions, faculties and departments of Academic configuration, as names.
async function masters(colid) {
  const names = (model, f) => M(model).distinct(f, { colid }), [institutions, faculties, departments] = await Promise.all([names('academicmasterinstitutionds', 'institution'), names('academicmasterfacultyds', 'faculty'), names('academicmasterdepartmentds', 'department')]);
  return { institutions, faculties, departments };
}
module.exports = { attach, PAGES };
