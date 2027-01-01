// Conduct Examination > Practical batch assign 2, mounted at /api/v2/practical-batch-assign-2. Students, exams and courses come only from the
// exam roll: the ledger, the user record and the masters are not read. The batches are the same as on Practical batch and its timetable pages.
// Transactions are not used, because they need a replica set; the unique indexes keep a student in one batch of an exam.
const router = require('express').Router(), { Batch, Member } = require('../Models/practicalBatch'), Roll = require('../Models/conductexamrollds');
const { text, key, natural, fail, oid, plural, invalid, rowsOf, run, guard } = require('../services/staffGuard');
const MAX = 20000, show = v => text(v === null || v === undefined ? '' : String(v)), chunks = (l, n = 500) => { const o = []; for (let i = 0; i < l.length; i += n) o.push(l.slice(i, i + n)); return o; };
const scopeOf = (a, b) => { const academicyear = text(b?.academicyear), examcode = text(b?.examcode), errors = {}; if (!academicyear) errors.academicyear = 'Choose the academic year'; if (!examcode) errors.examcode = 'Choose the exam'; invalid(errors); return { colid: a.colid, academicyear, examcode }; };
const batchOf = async (a, id) => { const b = await Batch.findOne({ colid: a.colid, _id: oid(id) }).lean(); if (!b) throw fail('This batch no longer exists', 404); return b; };
// One line for each reg no, with every course of the student in this exam. Details come from the newest entry.
async function studentsOf(q) {
  const rows = await Roll.find(q).select('regno student email program programcode semester section regulation course coursecode papertype coursetype subjecttype examdate examslot practicalbatchid').sort({ _id: -1 }).limit(MAX * 10 + 1).lean(); if (rows.length > MAX * 10) throw fail('This exam has too many exam roll entries for one page');
  const by = new Map(); for (const r of rows) { let s = by.get(r.regno); if (!s) by.set(r.regno, s = { regno: r.regno, student: show(r.student), email: show(r.email), program: show(r.program), programcode: show(r.programcode), semester: show(r.semester), section: show(r.section), regulation: show(r.regulation), courses: [] }); s.courses.push({ code: show(r.coursecode), course: show(r.course), type: show(r.papertype) || show(r.coursetype) || show(r.subjecttype), programcode: show(r.programcode), semester: show(r.semester), section: show(r.section), ...(r.practicalbatchid && r.examdate ? { batchid: r.practicalbatchid, date: r.examdate, slot: show(r.examslot) } : {}) }); } return by;
}
const regnosOf = b => { const l = [...new Set((Array.isArray(b?.regnos) ? b.regnos : []).filter(x => typeof x === 'string').map(text).filter(Boolean))]; if (!l.length) throw fail('Select at least one student'); if (l.length > 2000) throw fail('Select at most 2,000 students at a time'); return l; };
// Puts students in a batch. Returns the reg nos that were added; somebody may have added one of them in between.
async function put(a, batch, list) {
  const done = new Set(); for (const part of chunks(list)) { const bad = new Set(); try { await Member.insertMany(part.map(s => ({ colid: a.colid, batchid: batch._id, academicyear: batch.academicyear, examcode: batch.examcode, regno: s.regno, student: s.student, email: s.email, program: s.program, programcode: s.programcode, semester: s.semester, regulation: s.regulation, user: a.email })), { ordered: false }); } catch (e) { const errors = e.writeErrors || []; if (!errors.length && e.code !== 11000) throw e; for (const x of errors) { if ((x.code ?? x.err?.code) !== 11000) throw e; bad.add(x.index ?? x.err?.index); } } part.forEach((s, i) => !bad.has(i) && done.add(s.regno)); }
  return done;
}

router.use(guard(() => ['/conduct-exam-practical-batch-assign-2']));
router.get('/options', run(async (req, a) => {
  const l = await Roll.aggregate([{ $match: { colid: a.colid, academicyear: { $nin: ['', null] }, examcode: { $nin: ['', null] } } }, { $group: { _id: { y: '$academicyear', c: '$examcode', e: '$exam' }, n: { $sum: 1 } } }, { $sort: { n: -1 } }]).allowDiskUse(true), by = new Map();
  for (const { _id: x, n } of l) { const k = `${x.y}|${x.c}`, o = by.get(k); if (o) o.entries += n; else by.set(k, { academicyear: x.y, examcode: x.c, exam: show(x.e), entries: n }); } const exams = [...by.values()].sort((x, y) => natural(x.exam, y.exam)); return { years: [...new Set(exams.map(x => x.academicyear))].sort((x, y) => natural(y, x)), exams };
}));
router.post('/load', run(async (req, a) => {
  const q = scopeOf(a, req.body), [by, batches, members] = await Promise.all([studentsOf(q), Batch.find(q).select('batch description exam').lean(), Member.find(q).select('batchid regno student email program programcode semester regulation').lean()]), rows = [...by.values()];
  // A member whose exam roll entry was deleted stays visible, so that it can be removed.
  const names = new Map(batches.map(b => [String(b._id), b.batch])); for (const m of members) { let s = by.get(m.regno); if (!s) rows.push(s = { regno: m.regno, student: show(m.student), email: show(m.email), program: show(m.program), programcode: show(m.programcode), semester: show(m.semester), section: '', regulation: show(m.regulation), courses: [], missing: true }); s.batchid = String(m.batchid); s.batch = names.get(s.batchid) || 'Deleted batch'; }
  return { batches: batches.map(b => ({ id: String(b._id), batch: b.batch, description: show(b.description) })).sort((x, y) => natural(x.batch, y.batch)), rows: rows.sort((x, y) => natural(x.regno, y.regno)) };
}));
router.post('/batch', run(async (req, a) => {
  const b = req.body || {}, q = scopeOf(a, b), name = text(b.batch).replace(/\s+/g, ' '), description = text(b.description), errors = {}; if (!name) errors.batch = 'Enter the batch name'; else if (name.length > 100) errors.batch = 'Use at most 100 letters'; if (description.length > 500) errors.description = 'Use at most 500 letters'; invalid(errors);
  const old = b.id ? await batchOf(a, b.id) : null; if (old && (old.academicyear !== q.academicyear || old.examcode !== q.examcode)) throw fail('This batch belongs to another exam'); const same = (await Batch.find(q).select('batch').lean()).find(x => key(x.batch) === key(name) && String(x._id) !== String(old?._id || '')); if (same) invalid({ batch: `Batch ${same.batch} already exists in this exam` });
  if (old) { if (old.batch !== name && await Member.exists({ colid: a.colid, batchid: old._id })) invalid({ batch: 'A batch with students cannot be renamed' }); await Batch.updateOne({ _id: old._id, colid: a.colid }, { $set: { batch: name, description, user: a.email } }); return { message: 'Batch saved', id: String(old._id) }; }
  const names = await Roll.aggregate([{ $match: q }, { $group: { _id: '$exam', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 1 }]); if (!names.length) throw fail('This exam has no students on the exam roll');
  try { const d = await Batch.create({ ...q, exam: names[0]._id, batch: name, description, user: a.email }); return { message: `Batch ${name} added`, id: String(d._id) }; } catch (e) { if (e.code === 11000) invalid({ batch: 'This batch already exists in this exam' }); throw e; }
}));
router.post('/batch/delete', run(async (req, a) => { const b = await batchOf(a, req.body?.id); if (await Member.exists({ colid: a.colid, batchid: b._id })) throw fail('Remove the students of this batch first'); await Batch.deleteOne({ _id: b._id, colid: a.colid }); return { message: `Batch ${b.batch} deleted` }; }));
router.post('/add', run(async (req, a) => {
  const b = await batchOf(a, req.body?.batchid), regnos = regnosOf(req.body), q = { colid: a.colid, academicyear: b.academicyear, examcode: b.examcode }, by = await studentsOf({ ...q, regno: { $in: regnos } }), gone = regnos.filter(r => !by.has(r)); if (gone.length) throw fail(`${plural(gone.length, 'student')} no longer on the exam roll of this exam, for example ${gone[0]}. Load the list again`, 409);
  const done = await put(a, b, [...by.values()]), left = regnos.length - done.size; if (!done.size) throw fail('These students are already in a batch of this exam. Load the list again', 409); return { message: `${plural(done.size, 'student')} added to ${b.batch}${left ? `, ${left} already in a batch` : ''}`, added: done.size };
}));
// The timetable of this batch is cleared first, as on the original page, so a removed student never keeps its date.
router.post('/remove', run(async (req, a) => {
  const regnos = regnosOf(req.body), q = { ...scopeOf(a, req.body), regno: { $in: regnos } }, members = await Member.find(q).select('batchid').lean(); if (!members.length) throw fail('These students are not in a batch any more', 409); const ids = [...new Set(members.map(m => String(m.batchid)))];
  const cleared = await Roll.updateMany({ ...q, practicalbatchid: { $in: ids } }, { $set: { practicalbatchid: '', batch: '', examdate: '', examslot: '' } }), r = await Member.deleteMany({ ...q, _id: { $in: members.map(m => m._id) } }); return { message: `${plural(r.deletedCount, 'student')} removed from the batch${cleared.modifiedCount ? `, and ${plural(cleared.modifiedCount, 'timetable entry', 'timetable entries')} cleared` : ''}`, removed: r.deletedCount };
}));
async function checkRows(a, b) {
  const q = scopeOf(a, b), rows = rowsOf(b.rows), [by, batches, members] = await Promise.all([studentsOf(q), Batch.find(q).lean(), Member.find(q).select('batchid regno').lean()]), students = new Map([...by.values()].map(s => [key(s.regno), s])), named = new Map(batches.map(x => [key(x.batch), x])), names = new Map(batches.map(x => [String(x._id), x.batch])), inBatch = new Map(members.map(m => [m.regno, m])), seen = new Map();
  return rows.map((r, i) => { const o = { rowNumber: Number(r.rowNumber) || i + 2, regno: show(r.regno), batch: show(r.batch), student: '' }, errors = {}, s = students.get(key(o.regno)), batch = named.get(key(o.batch.replace(/\s+/g, ' '))), m = s && inBatch.get(s.regno); if (s) o.student = s.student;
    if (!o.regno) errors.regno = 'Enter the reg no'; else if (!s) errors.regno = 'Not on the exam roll of this exam'; else if (seen.has(s.regno)) errors.regno = `Row ${seen.get(s.regno)} has the same student`; else if (m) errors.regno = `Already in batch ${names.get(String(m.batchid)) || ''}`.trim(); if (!o.batch) errors.batch = 'Enter the batch'; else if (!batch) errors.batch = 'This batch is not in this exam. Add it first'; if (s && !seen.has(s.regno)) seen.set(s.regno, o.rowNumber);
    return { o: { ...o, ...(Object.keys(errors).length ? { errors, error: Object.values(errors).join('. ') } : {}) }, s, batch }; });
}
router.post('/upload/check', run(async (req, a) => ({ rows: (await checkRows(a, req.body || {})).map(x => x.o) })));
router.post('/upload/save', run(async (req, a) => { const list = await checkRows(a, req.body || {}), good = list.filter(x => !x.o.error), done = new Set(); for (const batch of new Set(good.map(x => x.batch))) for (const r of await put(a, batch, good.filter(x => x.batch === batch).map(x => x.s))) done.add(r); return { results: list.map(({ o, s }) => ({ ...o, status: !o.error && done.has(s.regno) ? 'Saved' : 'Failed', error: o.error || (done.has(s.regno) ? '' : 'Already in a batch') })) }; }));
module.exports = router;
