const router = require('express').Router();
const Row = require('../Models/rollliststudentds');
const Exam = require('../Models/conductexamds');
const Course = require('../Models/rolllistexamcourseds');
const Institution = require('../Models/insdetails');
const { buildWorkbook } = require('../services/rollListWorkbook');
const { semesterKey, courseData, courseSubjects } = require('../services/rollListCourses');
const fields = ['tabname', 'course', 'semesteryear', 'status', 'submissiondate', 'branch', 'sno', 'regno', 'student', 'fathername', 'subjectcode', 'receiptno', 'receiptdate', 'feeasgiven', 'totalfee', 'remark', 'batch'];
const clean = value => String(value ?? '').trim();
function scope(source) {
  const colid = Number(source.colid);
  if (!Number.isSafeInteger(colid) || colid <= 0) throw new Error('Institution is required');
  return { colid };
}
function selection(source) {
  const filter = scope(source);
  for (const field of ['academicyear', 'examcode']) { if (!clean(source[field])) throw new Error('Select academic year and exam'); filter[field] = clean(source[field]); }
  return filter;
}
router.get('/options', async (req, res) => {
  try {
    const base = scope(req.query);
    const exams = await Exam.find(base).select('academicyear examname examcode').sort({ academicyear: -1, examname: 1 }).lean();
    const query = req.query.academicyear && req.query.examcode ? selection(req.query) : null;
    const [studentBranches, courseBranches] = query ? await Promise.all([Row.distinct('branch', query), Course.distinct('branch', query)]) : [[], []];
    res.json({ exams, branches: [...new Set([...studentBranches, ...courseBranches])].filter(Boolean).sort() });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
router.post('/upload', async (req, res) => {
  try {
    const base = selection(req.body);
    const exam = await Exam.findOne(base).lean(); if (!exam) throw new Error('Exam not found in Create exam');
    if (!Array.isArray(req.body.rows) || !req.body.rows.length || req.body.rows.length > 2000) throw new Error('Upload between 1 and 2000 rows per batch');
    const errors = [], operations = [], seen = new Set();
    req.body.rows.forEach((raw, index) => {
      const row = Object.fromEntries(fields.map(field => [field, clean(raw[field])]));
      if (!row.regno || !row.student || !row.branch) { errors.push({ row: index + 2, message: 'Enrollment number, student name and branch are required' }); return; }
      const key = JSON.stringify([row.regno, row.branch, row.semesteryear, row.status]);
      if (seen.has(key)) { errors.push({ row: index + 2, message: 'Duplicate student/branch/semester/status in upload' }); return; }
      seen.add(key);
      const existingId = /^[a-f0-9]{24}$/i.test(clean(raw._id)) ? clean(raw._id) : '';
      operations.push({ updateOne: { filter: existingId ? { ...base, _id: existingId } : { ...base, regno: row.regno, branch: row.branch, semesteryear: row.semesteryear, status: row.status }, update: { $set: { ...base, ...row, exam: exam.examname || exam.exam || '' } }, upsert: !existingId } });
    });
    if (operations.length) await Row.bulkWrite(operations, { ordered: false });
    res.json({ saved: operations.length, errors });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
router.get('/rows', async (req, res) => {
  try {
    const query = selection(req.query);
    for (const field of ['branch', 'semesteryear', 'status']) if (clean(req.query[field])) query[field] = clean(req.query[field]);
    const rows = await Row.find(query).sort({ regno: 1 }).lean();
    res.json({ rows });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
router.post('/delete', async (req, res) => {
  try { const base = selection(req.body); if (!Array.isArray(req.body.ids) || !req.body.ids.length) throw new Error('Select rows to delete'); const result = await Row.deleteMany({ ...base, _id: { $in: req.body.ids } }); res.json({ deleted: result.deletedCount }); }
  catch (error) { res.status(400).json({ message: error.message }); }
});
router.get('/courses', async (req, res) => {
  try {
    const query = selection(req.query);
    if (clean(req.query.branch)) query.branch = clean(req.query.branch);
    if (clean(req.query.semester)) query.semester = semesterKey(req.query.semester);
    const rows = await Course.find(query).sort({ createdAt: 1, _id: 1 }).lean();
    res.json({ rows, subjects: courseSubjects(rows) });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
router.post('/courses/save', async (req, res) => {
  try {
    const base = selection(req.body);
    const exam = await Exam.findOne(base).lean(); if (!exam) throw new Error('Exam not found in Create exam');
    if (req.body.id) {
      const data = courseData(req.body);
      const row = await Course.findOneAndUpdate({ ...scope(req.body), _id: req.body.id }, { $set: { ...base, ...data, exam: exam.examname || exam.exam || '' } }, { new: true, runValidators: true });
      if (!row) return res.status(404).json({ message: 'Course not found' });
      return res.json({ saved: 1, errors: [] });
    }
    const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
    if (!rows.length || rows.length > 2000) throw new Error('Save between 1 and 2000 courses per batch');
    const errors = [], operations = [], sourceRows = [];
    // Validate each row independently so an invalid bulk row does not discard valid courses.
    for (let index = 0; index < rows.length; index++) {
      try {
        const data = courseData(rows[index]);
        operations.push({ updateOne: { filter: { ...base, branch: data.branch, semester: data.semester, coursecode: data.coursecode }, update: { $set: { ...base, ...data, exam: exam.examname || exam.exam || '' } }, upsert: true } });
        sourceRows.push(index + 2);
      } catch (error) { errors.push({ row: index + 2, message: error.message }); }
    }
    let saved = operations.length;
    if (operations.length) {
      try { await Course.bulkWrite(operations, { ordered: false }); }
      catch (error) {
        if (!error.writeErrors?.length) throw error;
        saved -= error.writeErrors.length;
        errors.push(...error.writeErrors.map(item => ({ row: sourceRows[item.index], message: item.errmsg || item.message || 'Unable to save course' })));
      }
    }
    res.json({ saved, errors });
  } catch (error) { res.status(400).json({ message: error.code === 11000 ? 'This course already exists for the selected exam, branch and semester' : error.message }); }
});
router.post('/courses/delete', async (req, res) => {
  try {
    const base = scope(req.body);
    if (!Array.isArray(req.body.ids) || !req.body.ids.length) throw new Error('Select courses to delete');
    const result = await Course.deleteMany({ ...base, _id: { $in: req.body.ids } }); res.json({ deleted: result.deletedCount });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
router.post('/download', async (req, res) => {
  try {
    const query = selection(req.body);
    if (!clean(req.body.branch) || !clean(req.body.semesteryear) || !clean(req.body.status)) throw new Error('Select branch, semester/year and status');
    Object.assign(query, { branch: clean(req.body.branch), semesteryear: clean(req.body.semesteryear), status: clean(req.body.status) });
    const [rows, exam, institution] = await Promise.all([Row.find(query).lean(), Exam.findOne(selection(req.body)).lean(), Institution.findOne(scope(req.body)).sort({ _id: -1 }).lean()]);
    if (!rows.length) throw new Error('No matching students');
    if (!exam) throw new Error('Exam not found');
    const subjects = courseSubjects(await Course.find({ ...selection(req.body), branch: query.branch, semester: semesterKey(req.body.semesteryear) }).sort({ createdAt: 1, _id: 1 }).lean());
    if (!subjects.length) throw new Error('No subjects configured in Exam courselist for this academic year, exam, branch and semester');
    if (subjects.length > 60) throw new Error('The roll list supports up to 60 subject components');
    const book = await buildWorkbook({ rows, subjects, exam, institution, institute: clean(req.body.institute), centre: clean(req.body.centre) });
    const buffer = await book.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Roll-List.xlsx"'); res.send(Buffer.from(buffer));
  } catch (error) { res.status(400).json({ message: error.message }); }
});
module.exports = router;
