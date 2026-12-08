const router = require('express').Router();
const Roll = require('../Models/conductexamrollds');
const Institution = require('../Models/insdetails');
const fields = ['academicyear', 'examcode', 'program', 'programcode', 'course', 'coursecode', 'batch'];
function scope(req) {
  const colid = Number(req.query.colid);
  if (!Number.isSafeInteger(colid) || colid <= 0) throw new Error('Institution is required');
  return { colid };
}
router.get('/options', async (req, res) => {
  try {
    const base = scope(req);
    const exams = await Roll.aggregate([
      { $match: base },
      { $group: { _id: { academicyear: '$academicyear', examcode: '$examcode', exam: '$exam' } } },
      { $sort: { '_id.academicyear': -1, '_id.exam': 1, '_id.examcode': 1 } }
    ]);
    const filter = { ...base };
    if (req.query.academicyear) filter.academicyear = String(req.query.academicyear);
    if (req.query.examcode) filter.examcode = String(req.query.examcode);
    const courses = req.query.academicyear && req.query.examcode ? await Roll.aggregate([
      { $match: filter },
      { $group: { _id: { program: '$program', programcode: '$programcode', course: '$course', coursecode: '$coursecode', semester: '$semester' } } },
      { $sort: { '_id.program': 1, '_id.course': 1, '_id.coursecode': 1 } }
    ]) : [];
    res.json({ exams: exams.map(row => ({ ...row._id, examname: row._id.exam, _id: JSON.stringify(row._id) })), courses: courses.map(row => ({ ...row._id, _id: JSON.stringify(row._id) })) });
  } catch (error) { res.status(400).json({ message: error.message }); }
});

router.get('/batches', async (req, res) => {
  try {
    const filter = scope(req);
    for (const field of fields.filter(field => field !== 'batch')) {
      if (!String(req.query[field] || '').trim()) throw new Error('Select academic year, exam, program and course');
      filter[field] = String(req.query[field]);
    }
    const batches = await Roll.distinct('batch', filter);
    res.json({ batches: batches.filter(value => typeof value === 'string' && value.trim()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) });
  } catch (error) { res.status(400).json({ message: error.message }); }
});

router.get('/sheet', async (req, res) => {
  try {
    const filter = scope(req);
    for (const field of fields) {
      if (!String(req.query[field] || '').trim()) throw new Error('Select academic year, exam, program, course and batch');
      filter[field] = String(req.query[field]);
    }
    // This report intentionally includes every matching roll, regardless of eligibility.
    const [rows, institution] = await Promise.all([
      Roll.find(filter).sort({ regno: 1, _id: 1 }).lean(),
      Institution.findOne({ colid: filter.colid }).sort({ _id: -1 }).lean()
    ]);
    const first = rows[0] || {};
    res.json({ rows, batch: filter.batch, institution: institution || {}, exam: { examname: first.exam || '', examcode: filter.examcode, academicyear: filter.academicyear }, course: { program: filter.program, programcode: filter.programcode, course: filter.course, coursecode: filter.coursecode } });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
module.exports = router;
