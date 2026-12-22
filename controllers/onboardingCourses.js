// Onboarding > Combined course assessment (/api/v2/onboarding/courses). The records are the regulation course map and the
// assessment components, the same ones the original Combined Course Assessment page writes.
const CourseMap = require('../Models/regulationcoursemapds'), Component = require('../Models/assessmentcomponentds'), Workload = require('../Models/workloadassignmentds');
const Program = require('../Models/mprograms'), Regulation = require('../Models/regulationmasterds'), Semester = require('../Models/semestermasterds'), Subject = require('../Models/regulationsubjectds');
const LmsMarks = require('../Models/neplmsassessmentmarksds'), ExamMarks = require('../Models/exammodel2componentmarksds');
const R = require('../services/courseAssessmentRules'), { text, key } = R;
const pick = (o, fields) => Object.fromEntries(fields.map(f => [f, o[f]]));
const row = c => ({ ...pick(c, [...R.IDENTITY, 'program', ...R.DETAILS]), coursetype: text(c.coursetype) || 'Theory', status: text(c.status) || 'Active' });

module.exports = ({ router, guard, run, fail, oid, uniq, rowsOf }) => {
  // Marks already entered for a component: it can then not be removed, renamed or given a lower maximum.
  async function usedIn(colid, years) {
    const group = [{ $match: { colid, academicyear: { $in: years } } }, { $group: { _id: { y: '$academicyear', p: '$programcode', c: '$coursecode', a: '$assessmentcomponent' } } }];
    const set = new Set((await Promise.all([LmsMarks.aggregate(group), ExamMarks.aggregate(group)])).flat().map(({ _id: x }) => [x.y, x.p, x.c, x.a].map(key).join('|')));
    return (course, name) => set.has([course.academicyear, course.programcode, course.coursecode, name].map(key).join('|')) || set.has([course.academicyear, '', course.coursecode, name].map(key).join('|'));
  }
  async function context(colid, input) {
    const [programs, regulations] = await Promise.all([Program.find({ colid }).select('year program name programcode faculty institution department').lean(), Regulation.find({ colid }).distinct('regulation')]);
    const mapped = await CourseMap.find({ colid, academicyear: { $in: uniq(input.map(r => r.academicyear)) } }).lean();
    return { programs, regulations, mapped };
  }
  // Program and regulation must exist; the program's name and department come from Program management.
  function link(value, errors, { programs, regulations, mapped }) {
    if (value.programcode) {
      const same = programs.filter(p => key(p.programcode) === key(value.programcode)), p = same.find(x => key(x.year) === key(value.academicyear)) || same[0], old = mapped.find(m => key(m.programcode) === key(value.programcode));
      if (p) { value.programcode = text(p.programcode); value.program = text(p.program) || text(p.name) || value.programcode; for (const f of ['faculty', 'institution', 'department']) value[f] = value[f] || text(p[f]); }
      else if (old) { value.programcode = old.programcode; value.program = old.program; } else errors.programcode = 'This program is not in Program management';
    }
    if (value.regulation) { const r = [...regulations, ...mapped.map(m => m.regulation)].find(x => key(x) === key(value.regulation)); if (r) value.regulation = text(r); else errors.regulation = 'This regulation is not in the Regulation master'; }
  }
  const contextOf = c => pick(c, ['academicyear', 'regulation', 'program', 'programcode', 'type', 'subject', 'semester', 'course', 'coursecode']);
  const teachersOf = (colid, c) => Workload.find({ colid, academicyear: c.academicyear, programcode: c.programcode, coursecode: c.coursecode }).lean().then(l => l.filter(w => R.courseKey(w) === R.courseKey(c)));

  router.use('/courses', guard('courses'));
  router.get('/courses/options', run(async (req, res, { colid }) => {
    const [programs, regulations, semesters, subjects, mappedYears, mappedSubjects, groups, names] = await Promise.all([
      Program.find({ colid }).select('year program name programcode faculty institution department').lean(), Regulation.find({ colid, isactive: { $ne: 'No' } }).distinct('regulation'), Semester.find({ colid, status: { $not: /^inactive$/i } }).distinct('semester'),
      Subject.find({ colid }).select('academicyear regulation programcode type subject').lean(), CourseMap.distinct('academicyear', { colid }), CourseMap.aggregate([{ $match: { colid } }, { $group: { _id: { academicyear: '$academicyear', regulation: '$regulation', programcode: '$programcode', type: '$type', subject: '$subject' } } }]),
      Component.distinct('assessmentgroup', { colid }), Component.distinct('assessmentcomponent', { colid })]);
    const now = new Date(), start = now.getFullYear() - (now.getMonth() < 5 ? 1 : 0), label = y => `${y}-${String(y + 1).slice(2)}`;
    res.json({
      years: uniq([...programs.map(p => p.year), ...mappedYears, label(start), label(start + 1)]).reverse(), mappedyears: uniq(mappedYears).reverse(),
      programs: programs.filter(p => text(p.programcode)).map(p => ({ year: text(p.year), program: text(p.program) || text(p.name) || text(p.programcode), programcode: text(p.programcode), faculty: text(p.faculty), institution: text(p.institution), department: text(p.department) })),
      regulations: uniq(regulations), semesters: uniq(semesters.length ? semesters : Array.from({ length: 10 }, (_, i) => i + 1)),
      subjects: [...new Map([...subjects, ...mappedSubjects.map(x => x._id)].map(s => { const o = pick(s, ['academicyear', 'regulation', 'programcode', 'type', 'subject']); return [Object.values(o).map(key).join('|'), o]; })).values()],
      groups: uniq([...groups, 'Internal', 'External']), names: uniq(names)
    });
  }));
  router.get('/courses', run(async (req, res, { colid }) => {
    const academicyear = text(req.query.academicyear); if (!academicyear) throw fail('Choose an academic year');
    const [courses, components, work, used] = await Promise.all([CourseMap.find({ colid, academicyear }).sort({ program: 1, semester: 1, course: 1 }).limit(10000).lean(), Component.find({ colid, academicyear }).lean(), Workload.find({ colid, academicyear }).select([...R.IDENTITY, 'facultyname'].join(' ')).lean(), usedIn(colid, [academicyear])]);
    const byCode = new Map(), teachers = new Map(); for (const c of components) { const k = key(c.coursecode); byCode.set(k, [...(byCode.get(k) || []), c]); } for (const w of work) { const k = R.courseKey(w); teachers.set(k, [...(teachers.get(k) || []), w.facultyname]); }
    res.json({ rows: courses.map(c => ({ _id: String(c._id), ...row(c), teachers: uniq(teachers.get(R.courseKey(c)) || []), components: (byCode.get(key(c.coursecode)) || []).filter(x => R.belongs(x, c)).map(x => ({ _id: String(x._id), ...pick(x, R.COMPONENT), used: used(c, x.assessmentcomponent) })) })) });
  }));

  // Works out what to write for one course; throws with field errors when something is wrong.
  async function plan(colid, old, value, components, removed, used) {
    const existing = old ? (await Component.find({ colid, academicyear: old.academicyear, coursecode: old.coursecode }).lean()).filter(x => R.belongs(x, old)) : [], byId = new Map(existing.map(x => [String(x._id), x]));
    const gone = existing.filter(x => removed.includes(String(x._id))), errors = {}, seen = new Map();
    for (const x of gone) if (used(old, x.assessmentcomponent)) throw fail(`${x.assessmentcomponent} cannot be removed: marks are already entered for it`, 409);
    const sent = new Set(components.map(c => text(c.id))); for (const x of existing) if (!sent.has(String(x._id)) && !gone.includes(x)) seen.set(R.componentKey(x), 'another component');
    const clean = components.map((c, i) => {
      const { value: v, errors: e } = R.cleanComponent(c, value.credit), before = c.id ? byId.get(text(c.id)) : null; if (c.id && !before) throw fail('A component was removed by someone else. Refresh and try again', 409);
      if (!Object.keys(e).length) { const k = R.componentKey(v); if (seen.has(k)) e.assessmentcomponent = `Same as ${seen.get(k)}`; else seen.set(k, `component ${i + 1}`); }
      if (before && used(old, before.assessmentcomponent)) { if (R.componentKey(before) !== R.componentKey(v)) e.assessmentcomponent = 'Marks are already entered, so only the marks and weightage can change'; if (v.marks < Number(before.marks || 0)) e.marks = `Marks are already entered. Keep at least ${before.marks}`; }
      if (Object.keys(e).length) errors[i] = e; return { id: before?._id, v };
    });
    return { existing, gone, clean, errors };
  }
  async function write(a, old, value, { existing, gone, clean }) {
    const { colid } = a; let course = old;
    if (old) await CourseMap.updateOne({ _id: old._id, colid }, { $set: { ...pick(value, R.DETAILS), user: a.email } }, { runValidators: true }); else course = await CourseMap.create({ ...value, colid, user: a.email });
    const base = { ...contextOf(old ? { ...old, course: value.course } : value), colid, user: a.email, status: 'Active' };
    for (const { id, v } of clean) if (id) await Component.updateOne({ _id: id, colid }, { $set: { ...v, ...base } }, { runValidators: true }); else await Component.create({ ...v, ...base });
    if (gone.length) await Component.deleteMany({ colid, _id: { $in: gone.map(x => x._id) } });
    if (old) { // the course name on untouched components, and Theory/Practical on the teachers' subjects, follow the course
      if (old.course !== value.course) await Component.updateMany({ colid, _id: { $in: existing.map(x => x._id) } }, { $set: { course: value.course } });
      const work = await teachersOf(colid, old); if (work.length) await Workload.updateMany({ colid, _id: { $in: work.map(w => w._id) } }, { $set: { coursetype: value.coursetype } });
    }
    return course;
  }
  router.post('/courses/save', run(async (req, res, a) => {
    const { colid } = a, b = req.body || {}, old = b.id ? await CourseMap.findOne({ _id: oid(b.id), colid }).lean() : null; if (b.id && !old) throw fail('Course not found', 404);
    if (!Array.isArray(b.components) || b.components.length > 100) throw fail('A course can have at most 100 components');
    // What identifies the course is fixed once it is saved, because timetables, marks and workload refer to it.
    const { value, errors } = R.cleanCourse(old ? { ...b.course, ...pick(old, [...R.IDENTITY, 'program']) } : b.course), ctx = old ? null : await context(colid, [value]);
    if (!old) link(value, errors, ctx);
    if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, { errors });
    const twin = !old && ctx.mapped.find(m => R.courseKey(m) === R.courseKey(value)); if (twin) throw fail(`${twin.course} (${twin.coursecode}) is already mapped for this program and semester`, 409, { code: 'DUPLICATE', errors: { coursecode: 'This course is already mapped' } });
    const p = await plan(colid, old, value, b.components, Array.isArray(b.removed) ? b.removed.map(text) : [], await usedIn(colid, [value.academicyear]));
    if (Object.keys(p.errors).length) throw fail('Check the assessment components', 400, { componenterrors: p.errors });
    await write(a, old, value, p); res.json({ message: `${value.course} saved with ${p.clean.length} assessment component${p.clean.length === 1 ? '' : 's'}` });
  }));
  router.post('/courses/delete', run(async (req, res, { colid }) => {
    const c = await CourseMap.findOne({ _id: oid(req.body.id), colid }).lean(); if (!c) throw fail('Course not found', 404);
    const [work, components, used, twins] = await Promise.all([teachersOf(colid, c), Component.find({ colid, academicyear: c.academicyear, coursecode: c.coursecode }).lean(), usedIn(colid, [c.academicyear]), CourseMap.find({ colid, academicyear: c.academicyear, coursecode: c.coursecode, _id: { $ne: c._id } }).lean()]);
    if (work.length) throw fail(`Remove ${c.course} from ${uniq(work.map(w => w.facultyname)).join(', ')} in Teacher Subject first`, 409);
    const mine = components.filter(x => R.belongs(x, c)); if (mine.some(x => used(c, x.assessmentcomponent))) throw fail('Marks are already entered for this course, so it cannot be deleted', 409);
    await Component.deleteMany({ colid, _id: { $in: mine.filter(x => !twins.some(t => R.belongs(x, t))).map(x => x._id) } }); await CourseMap.deleteOne({ _id: c._id, colid }); res.json({ message: `${c.course} deleted` });
  }));

  // Excel: one row per component; the course columns repeat and may be left empty after the first row of a course.
  async function checkRows(raw, { colid }) {
    const rows = rowsOf(raw), ctx = await context(colid, rows), years = uniq(rows.map(r => r.academicyear)), used = await usedIn(colid, years), current = await Component.find({ colid, academicyear: { $in: years } }).lean(), firsts = new Map(), seen = new Map();
    return rows.map(r => {
      const k = R.courseKey(r), old = ctx.mapped.find(m => R.courseKey(m) === k), first = firsts.get(k), given = f => text(r[f]), e = [];
      const merged = Object.fromEntries([...R.IDENTITY, ...R.DETAILS].map(f => [f, given(f) || text(first?.r[f]) || (old ? text(row(old)[f]) : '')]));
      if (first) { const other = R.DETAILS.find(f => given(f) && text(first.r[f]) && key(r[f]) !== key(first.r[f])); if (other) e.push(`${R.LABEL[other] || other} is different from row ${first.r.rowNumber}`); } else firsts.set(k, { r });
      const { value, errors } = R.cleanCourse(merged); link(value, errors, ctx); e.push(...Object.values(errors));
      let component = null, warning = old ? 'Course exists: it will be updated' : '';
      if (R.hasComponent(r)) {
        const c = R.cleanComponent({ ...r }, value.credit); e.push(...Object.values(c.errors)); component = c.value;
        if (!Object.keys(c.errors).length) { const ck = `${k}#${R.componentKey(component)}`; if (seen.has(ck)) e.push(`Same component as row ${seen.get(ck)}`); else if (!e.length) seen.set(ck, r.rowNumber);
          const before = old && current.find(x => R.belongs(x, old) && R.componentKey(x) === R.componentKey(component)); if (before) { warning = 'Component exists: it will be updated'; if (component.marks < Number(before.marks || 0) && used(old, before.assessmentcomponent)) e.push(`Marks are already entered. Keep at least ${before.marks}`); } }
      } else if (first) e.push('Fill in the assessment component');
      return { rowNumber: r.rowNumber, ...value, ...(component || {}), error: [...new Set(e)].join('. '), warning };
    });
  }
  router.post('/courses/check', run(async (req, res, a) => res.json({ rows: await checkRows(req.body.rows, a) })));
  router.post('/courses/bulk', run(async (req, res, a) => {
    const { colid } = a, results = [], groups = new Map();
    for (const r of await checkRows(req.body.rows, a)) { const line = { rowNumber: r.rowNumber, course: r.course, coursecode: r.coursecode, component: r.assessmentcomponent || '' }; if (r.error) results.push({ ...line, status: 'Failed', error: r.error }); else { const k = R.courseKey(r); groups.set(k, [...(groups.get(k) || []), { r, line }]); } }
    for (const list of groups.values()) {
      try {
        const value = R.cleanCourse(list[0].r).value; value.program = list[0].r.program;
        const old = (await CourseMap.find({ colid, academicyear: value.academicyear, programcode: value.programcode }).lean()).find(m => R.courseKey(m) === R.courseKey(value)) || null;
        const have = old ? (await Component.find({ colid, academicyear: old.academicyear, coursecode: old.coursecode }).lean()).filter(x => R.belongs(x, old)) : [];
        const components = list.filter(x => R.hasComponent(pick(x.r, R.COMPONENT))).map(({ r }) => { const match = have.find(x => R.componentKey(x) === R.componentKey(r)); return { ...pick(r, R.COMPONENT), id: match ? String(match._id) : '' }; });
        const p = await plan(colid, old, value, components, [], await usedIn(colid, [value.academicyear])); if (Object.keys(p.errors).length) throw Error(Object.values(Object.values(p.errors)[0])[0]);
        await write(a, old, value, p); for (const { line } of list) results.push({ ...line, status: old ? 'Updated' : 'Saved' });
      } catch (e) { for (const { line } of list) results.push({ ...line, status: 'Failed', error: e.message }); }
    }
    res.json({ results: results.sort((x, y) => x.rowNumber - y.rowNumber) });
  }));
};
