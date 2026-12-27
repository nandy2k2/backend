// Onboarding > Homework assign, Check homework, Question paper entry and Question bank entry.
// Uses the login check, page check and lists of controllers/onboardingDesk.js. Students use controllers/studentHomework.js.
const User = require('../Models/user'), { Homework, HomeworkStudent, Paper, Bank, Counter } = require('../Models/onboardingdeskds'), masters = require('../services/studentMasters'), H = require('../services/onboardingHomework'), D = require('../services/onboardingDesk'), store = require('../services/examFileStore'), { locked } = require('../services/ledgerFromStructure'), { semKey } = require('../services/examConductRules');
const { text, key, uniq } = H;
module.exports = (router, { may, run, fail, stop, oid, list, rowsOf, exact, yearsOf, courseLists, programOf, needAws, readForm, scopeQ, STUDENT, by }) => {
  const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`, HIDE = '-files.key -files.bucket -files.region -files.store -uniquekey -__v';
  const sendFile = (res, f, data) => { res.set('Content-Type', f.mime || 'application/octet-stream'); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`); res.send(data); };
  // Courses of the class and, for homework, its students. "1", "Sem 1" and "Semester 1" are the same semester.
  async function classOf(colid, q, years, people) {
    const scope = await programOf(colid, q, years), [c, found] = await Promise.all([courseLists(colid, scope), people ? User.find({ colid, ...STUDENT, academicyear: exact(scope.academicyear), programcode: exact(scope.programcode) }).select('name regno rollno section semester').limit(5000).lean() : []]);
    return { scope, courses: c.courses, from: c.from, elsewhere: c.semesters, students: found.filter(s => semKey(s.semester) === semKey(scope.semester)).sort((x, y) => masters.natural(text(x.name), text(y.name))) };
  }
  router.get('/homework/class', may('homework'), run(async (req, a) => { const x = await classOf(a.colid, scopeQ(req.query), null, true); return { ...x, students: x.students.map(s => ({ _id: String(s._id), name: text(s.name), regno: text(s.regno), rollno: text(s.rollno), section: text(s.section) })) }; }));
  router.get('/entry/class', may('paper', 'bank'), run(async (req, a) => classOf(a.colid, scopeQ(req.query))));

  /* ---------- Homework assign ---------- */
  const clashes = async (colid, students, ids = []) => new Map((await HomeworkStudent.find({ colid, uniquekey: { $in: students.map(s => s.uniquekey) }, _id: { $nin: ids } }).select('uniquekey').lean()).map(r => [r.uniquekey, 1]));
  const SAME = 'Already has this homework for the course on this date';
  const assign = (a, scope, value, students) => locked(`${a.colid}|homework|${key(scope.programcode)}|${key(value.coursecode)}`, async () => {
    const held = await clashes(a.colid, students), bad = students.filter(s => held.has(s.uniquekey)); if (bad.length) throw fail(`${count(bad.length, 'student')} already ${bad.length === 1 ? 'has' : 'have'} this homework: ${bad.slice(0, 5).map(s => s.student).join(', ')}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}`, 409, Object.fromEntries(bad.map(s => [`${s.studentid}.homework`, SAME])));
    const year = D.todayIndia().slice(0, 4), c = await Counter.findOneAndUpdate({ colid: a.colid, name: `homework-${year}` }, { $inc: { n: 1 } }, { upsert: true, new: true }).lean(), h = await Homework.create({ colid: a.colid, hwno: `HW-${year}-${String(c.n).padStart(4, '0')}`, ...scope, ...value, homework: value.homework || students[0].homework, ...by(a) });
    try { await HomeworkStudent.insertMany(students.map(s => ({ colid: a.colid, homeworkid: String(h._id), ...s, ...by(a) }))); } catch (e) { await HomeworkStudent.deleteMany({ colid: a.colid, homeworkid: String(h._id) }); await Homework.deleteOne({ _id: h._id, colid: a.colid }); throw e; }
    return h;
  });
  router.post('/homework/save', may('homework'), run(async (req, a) => { const b = req.body || {}, x = await classOf(a.colid, scopeQ(b), null, true), { value, students, errors } = H.homework(b, x); stop(errors); const h = await assign(a, x.scope, value, students); return { message: `Homework ${h.hwno} assigned to ${count(students.length, 'student')}`, hwno: h.hwno }; }));
  // Every homework with how many students submitted, were late and have a remark.
  router.get('/homework/list', may('homework', 'homeworkcheck'), run(async (req, a) => {
    const rows = await Homework.find({ colid: a.colid }).select('-__v').sort({ _id: -1 }).limit(3001).lean(), shown = rows.slice(0, 3000), due = new Map(shown.map(h => [String(h._id), h.duedate])), n = new Map();
    for await (const r of HomeworkStudent.find({ colid: a.colid, homeworkid: { $in: [...due.keys()] } }).select('homeworkid submittedat remark').lean().cursor()) { const t = n.get(r.homeworkid) || { total: 0, submitted: 0, late: 0, remarked: 0 }; t.total++; if (r.submittedat) { t.submitted++; if (H.statusOf(r, due.get(r.homeworkid)) === 'Late') t.late++; } if (r.remark) t.remarked++; n.set(r.homeworkid, t); }
    return { rows: shown.map(h => ({ ...h, total: 0, submitted: 0, late: 0, remarked: 0, ...n.get(String(h._id)) })), more: rows.length > 3000 };
  }));
  const oneOf = async (a, id) => { const h = await Homework.findOne({ _id: oid(id), colid: a.colid }).select('-__v').lean(); if (!h) throw fail('This homework was not found. Refresh the page.', 404); return h; };
  router.get('/homework/one/:id', may('homework', 'homeworkcheck'), run(async (req, a) => { const h = await oneOf(a, req.params.id), rows = await HomeworkStudent.find({ colid: a.colid, homeworkid: String(h._id) }).select(HIDE).lean(); return { homework: h, rows: rows.map(r => ({ ...r, status: H.statusOf(r, h.duedate) })).sort((x, y) => masters.natural(x.student, y.student)) }; }));
  // Changes the due date and the homework of students who have not submitted, and takes students out.
  router.post('/homework/update', may('homework'), run(async (req, a) => {
    const b = req.body || {}, h = await oneOf(a, b.id), e = {}, due = D.day(b.duedate), edits = list(b.rows), out = new Set(list(b.remove).map(text)); if (!due) e.duedate = due === null ? 'Due date is not a valid date' : 'Enter the due date'; else if (due < h.assigndate) e.duedate = 'Due date must not be before the assignment date';
    return locked(`${a.colid}|homework|${key(h.programcode)}|${key(h.coursecode)}`, async () => {
      const rows = await HomeworkStudent.find({ colid: a.colid, homeworkid: String(h._id) }).lean(), byId = new Map(rows.map(r => [String(r._id), r])), next = [];
      for (const r of edits) { const old = byId.get(text(r?.id)), task = H.long(r?.homework); if (!old || out.has(text(r?.id)) || task === old.homework) continue; const bad = H.taskError(task) || (old.submittedat ? 'Already submitted, so it cannot be changed' : ''); if (bad) e[`${old._id}.homework`] = bad; else next.push({ _id: old._id, homework: task, uniquekey: H.taskKey(old.studentid, h.coursecode, h.assigndate, task) }); }
      for (const id of out) { const old = byId.get(id); if (!old) out.delete(id); else if (old.submittedat) e[`${id}.homework`] = 'Already submitted, so the student cannot be removed'; } if (out.size >= rows.length) e.rows = 'Keep at least one student, or delete the homework';
      const held = await clashes(a.colid, next, next.map(x => x._id)); for (const x of next) if (held.has(x.uniquekey)) e[`${x._id}.homework`] = SAME; stop(e);
      // The filter repeats the submitted check: a student may submit while this page is open.
      const ops = [...next.map(x => ({ updateOne: { filter: { _id: x._id, colid: a.colid, submittedat: null }, update: { $set: { homework: x.homework, uniquekey: x.uniquekey } } } })), ...[...out].map(id => ({ deleteOne: { filter: { _id: id, colid: a.colid, submittedat: null } } }))]; if (ops.length) await HomeworkStudent.bulkWrite(ops);
      await Homework.updateOne({ _id: h._id, colid: a.colid }, { $set: { duedate: due, ...by(a) } }); return { message: `Homework ${h.hwno} saved` };
    });
  }));
  router.post('/homework/delete', may('homework'), run(async (req, a) => {
    const ids = list(req.body?.ids); if (!ids.length || ids.length > 200) throw fail('Select 1 to 200 homeworks'); const rows = await Homework.find({ _id: { $in: ids.map(oid) }, colid: a.colid }).select('hwno').lean(), all = rows.map(r => String(r._id)), used = new Set(await HomeworkStudent.distinct('homeworkid', { colid: a.colid, homeworkid: { $in: all }, submittedat: { $ne: null } }));
    if (used.size) throw fail(`Students have already submitted ${rows.filter(r => used.has(String(r._id))).map(r => r.hwno).slice(0, 5).join(', ')}, so it cannot be deleted`, 409); await HomeworkStudent.deleteMany({ colid: a.colid, homeworkid: { $in: all } }); await Homework.deleteMany({ _id: { $in: all }, colid: a.colid }); return { message: `${count(rows.length, 'homework')} deleted` };
  }));
  // Excel: one row for each homework. Empty reg nos means the whole class.
  const nos = v => uniq(text(v).split(/[,;\n]/).map(text).filter(Boolean)), message = e => uniq(Object.values(e)).join('. ');
  async function cached(a, rows, people) {
    const years = await yearsOf(a.colid), cache = new Map();
    return async r => { const q = scopeQ(r), k = Object.values(q).map(key).join('|'); if (!cache.has(k)) cache.set(k, await classOf(a.colid, q, years, people).catch(e => { if (!e.status) throw e; return { error: e.message }; })); const x = cache.get(k); if (x.error) throw fail(x.error); return x; };
  }
  async function prepare(a, raw) {
    const rows = rowsOf(raw), get = await cached(a, rows, true), out = [], taken = new Map();
    for (const r of rows) {
      const o = { r, value: {}, students: [], error: '' }; out.push(o); let x; try { x = await get(r); } catch (e) { if (!e.status) throw e; o.error = e.message; continue; }
      const want = nos(r.regnos), byNo = new Map(x.students.map(s => [key(s.regno), s])), lost = want.filter(n => !byNo.has(key(n))), who = want.length ? want.map(n => byNo.get(key(n))).filter(Boolean) : x.students, m = H.homework({ ...r, assigndate: text(r.assigndate) || D.todayIndia(), rows: who.map(s => ({ id: String(s._id), homework: r.homework })) }, x), e = { ...m.errors };
      if (lost.length) { delete e.rows; e.regnos = `Not in this class: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}`; } else if (!x.students.length) e.rows = 'There are no students in this class'; Object.assign(o, { scope: x.scope, value: m.value, students: m.students, error: message(e) });
      if (!o.error) { const twin = m.students.find(s => taken.has(s.uniquekey)); if (twin) o.error = `${twin.student} has the same homework in row ${taken.get(twin.uniquekey)}`; else { const held = await clashes(a.colid, m.students), h = m.students.find(s => held.has(s.uniquekey)); if (h) o.error = `${h.student} already has this homework for the course on this date`; else m.students.forEach(s => taken.set(s.uniquekey, r.rowNumber)); } }
    }
    return out;
  }
  const view = o => ({ rowNumber: o.r.rowNumber, academicyear: text(o.r.academicyear), programcode: text(o.r.programcode), semester: text(o.r.semester), coursecode: text(o.r.coursecode), assigndate: o.value.assigndate || text(o.r.assigndate), duedate: o.value.duedate || text(o.r.duedate), regnos: text(o.r.regnos), homework: H.long(o.r.homework), count: o.error ? '' : o.students.length, error: o.error });
  router.post('/homework/upload/check', may('homework'), run(async (req, a) => ({ rows: (await prepare(a, req.body?.rows)).map(view) })));
  router.post('/homework/upload', may('homework'), run(async (req, a) => { const results = []; for (const o of await prepare(a, req.body?.rows)) { let { error } = o, hwno = ''; if (!error) try { ({ hwno } = await assign(a, o.scope, o.value, o.students)); } catch (e) { if (!e.status) console.error('Homework', e); error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ ...view(o), hwno, status: error ? 'Failed' : 'Saved', error }); } return { results }; }));

  /* ---------- Check homework ---------- */
  const remarkError = (v, old) => (v.length > H.REMARK ? 'Use at most 1,000 letters' : !v && !old ? 'Enter the remark' : '');
  const setRemark = (a, old, remark, again) => ({ updateOne: { filter: { _id: old._id, colid: a.colid }, update: { $set: { remark, remarkedby: remark ? a.name || a.email : '', remarkedat: remark ? new Date() : null, resubmit: !!(again && remark && old.submittedat) } } } });
  router.post('/homework/remark', may('homeworkcheck'), run(async (req, a) => {
    const b = req.body || {}, h = await oneOf(a, b.id), rows = list(b.rows), e = {}; if (!rows.length || rows.length > 1000) throw fail('Select 1 to 1,000 students', 400, { rows: 'Select at least one student' });
    const found = new Map((await HomeworkStudent.find({ colid: a.colid, homeworkid: String(h._id) }).select('remark submittedat').lean()).map(r => [String(r._id), r])), ops = [], seen = new Set();
    for (const r of rows) { const id = text(r?.id), old = found.get(id), remark = H.long(r?.remark); if (!old || seen.has(id)) { e.rows = 'A selected student was not found. Refresh the page.'; continue; } seen.add(id); const bad = remarkError(remark, old.remark); if (bad) e[`${id}.remark`] = bad; ops.push(setRemark(a, old, remark, b.resubmit === true)); } stop(e);
    await HomeworkStudent.bulkWrite(ops); return { message: `Remarks of ${count(ops.length, 'student')} saved` };
  }));
  const yes = v => /^(yes|y|true|1)$/i.test(text(v));
  async function remarks(a, raw) {
    const rows = rowsOf(raw), hw = new Map((await Homework.find({ colid: a.colid, hwno: { $in: uniq(rows.map(r => text(r.hwno)).filter(Boolean)).map(exact) } }).select('hwno').lean()).map(h => [key(h.hwno), String(h._id)])), people = new Map((await HomeworkStudent.find({ colid: a.colid, homeworkid: { $in: [...hw.values()] } }).select('homeworkid regno student remark submittedat').lean()).map(s => [`${s.homeworkid}|${key(s.regno)}`, s])), seen = new Map();
    return rows.map(r => { const id = hw.get(key(r.hwno)), s = id && people.get(`${id}|${key(r.regno)}`), remark = H.long(r.remark), k = s && String(s._id), e = !text(r.hwno) ? 'Enter the homework no' : !id ? `${text(r.hwno)} was not found` : !text(r.regno) ? 'Enter the Reg no' : !s ? `${text(r.regno)} does not have this homework` : seen.has(k) ? `Same student as row ${seen.get(k)}` : !remark ? 'Enter the remark' : remarkError(remark, s.remark) || (yes(r.resubmit) && !s.submittedat ? 'The student has not submitted yet, so Submit again must be empty' : ''); if (s && !e) seen.set(k, r.rowNumber); return { s, again: yes(r.resubmit), view: { rowNumber: r.rowNumber, hwno: text(r.hwno), regno: text(r.regno), name: s?.student || '', remark, resubmit: yes(r.resubmit) ? 'Yes' : '', error: e } }; });
  }
  router.post('/homework/remark/upload/check', may('homeworkcheck'), run(async (req, a) => ({ rows: (await remarks(a, req.body?.rows)).map(o => o.view) })));
  router.post('/homework/remark/upload', may('homeworkcheck'), run(async (req, a) => { const all = await remarks(a, req.body?.rows), ops = all.filter(o => !o.view.error).map(o => setRemark(a, o.s, o.view.remark, o.again)); if (ops.length) await HomeworkStudent.bulkWrite(ops); return { results: all.map(o => ({ ...o.view, status: o.view.error ? 'Failed' : 'Saved' })) }; }));
  router.get('/homework/file/:row/:id', may('homeworkcheck'), run(async (req, a, res) => { const r = await HomeworkStudent.findOne({ _id: oid(req.params.row), colid: a.colid }).lean(), f = r?.files?.find(x => String(x._id) === req.params.id); if (!f) throw fail('This file was not found. Refresh the page.', 404); sendFile(res, f, await store.get({ colid: a.colid, ...f })); }));

  /* ---------- Question paper entry and Question bank entry ---------- */
  const ENTRY = { paper: { Model: Paper, field: 'examtype', list: H.EXAMS, label: 'exam type', word: 'question paper', folder: 'question-paper' }, bank: { Model: Bank, field: 'questiontype', list: H.MARKS, label: 'question type', word: 'question bank file', folder: 'question-bank' } };
  const entry = (req, res, next) => { if (!Object.hasOwn(ENTRY, req.params.kind)) return res.status(404).json({ message: 'Not found' }); req.entry = ENTRY[req.params.kind]; return may(req.params.kind, ...(req.method === 'GET' ? [`${req.params.kind}view`] : []))(req, res, next); };
  const twice = async (a, k, v, filename, id) => ((await k.Model.exists({ colid: a.colid, academicyear: v.academicyear, programcode: v.programcode, semester: v.semester, coursecode: v.coursecode, [k.field]: v[k.field], filename, ...(id ? { _id: { $ne: id } } : {}) })) ? `${filename} is already uploaded for this course and ${k.label}` : '');
  router.get('/entry/:kind/list', entry, run(async (req, a) => { const rows = await req.entry.Model.find({ colid: a.colid }).select('-key -bucket -region -store -__v').sort({ _id: -1 }).limit(5001).lean(); return { rows: rows.slice(0, 5000), more: rows.length > 5000 }; }));
  router.post('/entry/:kind/save', entry, run(async (req, a, res) => {
    const k = req.entry, b = await readForm(req, res), old = b.id ? await k.Model.findOne({ _id: oid(b.id), colid: a.colid }).lean() : null; if (b.id && !old) throw fail('This record was not found. Refresh the page.', 404);
    const x = old ? null : await classOf(a.colid, scopeQ(b)), own = old && { course: old.course, coursecode: old.coursecode }, { value, errors } = H.entry(own ? { ...b, ...own } : b, own ? { courses: [own] } : x, k), scope = old ? { academicyear: old.academicyear, program: old.program, programcode: old.programcode, semester: old.semester } : x.scope, f = old && !req.file ? null : D.file(req.file); if (f?.error) errors.file = f.error; stop(errors);
    const v = { ...scope, ...value }, name = f ? f.name : old.filename; if (f) await needAws(a.colid);
    return locked(`${a.colid}|${k.folder}|${key(v.programcode)}|${key(v.coursecode)}`, async () => {
      const bad = await twice(a, k, v, name, old?._id); if (bad) throw fail(bad, 409, { file: bad }); const place = f && await store.put(a.colid, f, k.folder), set = { ...v, ...by(a), ...(f ? { filename: f.name, mime: f.mime, size: f.data.length, ...place, data: undefined } : {}) };
      try { if (old) await k.Model.updateOne({ _id: old._id, colid: a.colid }, { $set: set }); else await k.Model.create({ colid: a.colid, ...set }); } catch (e) { if (f) await store.remove({ colid: a.colid, ...place }).catch(() => {}); throw e; } if (old && f) await store.remove(old).catch(() => {}); return { message: old ? `${name} saved` : `${name} uploaded` };
    });
  }));
  router.post('/entry/:kind/delete', entry, run(async (req, a) => { const ids = list(req.body?.ids); if (!ids.length || ids.length > 100) throw fail('Select 1 to 100 files'); const rows = await req.entry.Model.find({ _id: { $in: ids.map(oid) }, colid: a.colid }).lean(); await req.entry.Model.deleteMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }); for (const r of rows) await store.remove(r).catch(() => {}); return { message: `${count(rows.length, 'file')} deleted` }; }));
  router.get('/entry/:kind/file/:id', entry, run(async (req, a, res) => { const r = await req.entry.Model.findOne({ _id: oid(req.params.id), colid: a.colid }).lean(); if (!r) throw fail('This file was not found. Refresh the page.', 404); sendFile(res, r, await store.get(r)); }));
  router.post('/entry/:kind/upload/check', entry, run(async (req, a) => {
    const k = req.entry, rows = rowsOf(req.body?.rows), get = await cached(a, rows), seen = new Map(), out = [];
    for (const r of rows) {
      let e = {}, v = {}; const name = text(r.filename); try { const x = await get(r), m = H.entry({ ...r, submissiondate: text(r.submissiondate) || D.todayIndia() }, x, k); v = { ...x.scope, ...m.value }; e = m.errors; } catch (x) { if (!x.status) throw x; e.scope = x.message; }
      if (!name) e.file = 'Enter the file name'; else if (!Object.hasOwn(D.FILES, (name.match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase())) e.file = 'Enter the file name with its ending, like paper.pdf'; else if (!Object.keys(e).length) { const id = [v.academicyear, v.programcode, v.semester, v.coursecode, v[k.field], name].map(key).join('|'); if (seen.has(id)) e.file = `Same as row ${seen.get(id)}`; else { seen.set(id, r.rowNumber); const bad = await twice(a, k, v, name); if (bad) e.file = bad; } }
      out.push({ rowNumber: r.rowNumber, academicyear: text(r.academicyear), programcode: text(r.programcode), semester: text(r.semester), ...v, coursecode: v.coursecode || text(r.coursecode), submissiondate: v.submissiondate || text(r.submissiondate), [k.field]: v[k.field] || text(r[k.field]), note: H.long(r.note), filename: name, error: message(e) });
    }
    return { rows: out };
  }));
};
