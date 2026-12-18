const router = require('express').Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Model = require('../Models/bpharmassessmentds');
const Course = require('../Models/regulationcoursemapds');
const Program = require('../Models/mprograms');
const Regulation = require('../Models/regulationmasterds');
const { values, text, contextFields, numericFields, template } = require('../services/bPharmAssessment');
const active = { $not: /^(Inactive|No|Disabled)$/i };
router.use(async (req, res, next) => {
  try {
    const token = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) return res.sendStatus(401);
    const actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!actor || /^Student$/i.test(actor.role)) return res.sendStatus(403);
    const page = req.path === '/processing' || req.path.startsWith('/processing/') ? '/b-pharm-assessment/processing' : req.path === '/marks' || req.path.startsWith('/marks/') ? '/b-pharm-assessment/marks-entry' : '/b-pharm-assessment/setup';
    if (!/^(All|Sysadmin)$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path: page, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, page)) return res.sendStatus(403);
    if (!/^Sysadmin$/i.test(actor.role) && await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: page })) return res.sendStatus(403);
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
router.use('/marks', require('./bPharmMarksEntry'));
router.use('/processing', require('./bPharmProcessing'));
const handle = fn => async (req, res) => {
  try { await fn(req, res); }
  catch (error) { res.status(error.code === 11000 ? 409 : 400).json({ message: error.code === 11000 ? 'This component and subcomponent already exist for the selected course. Edit the existing entry.' : error.message }); }
};
async function academic(input, actor, cache) {
  const colid = actor.colid;
  for (const key of contextFields) if (!text(input[key])) throw Error(`Select ${key}`);
  if (input.coursemapid && !mongoose.isValidObjectId(input.coursemapid)) throw Error('Invalid course mapping');
  const scope = Object.fromEntries(contextFields.map(key => [key, text(input[key])]));
  const key = JSON.stringify({ ...scope, coursemapid: input.coursemapid || '' });
  if (cache?.has(key)) return cache.get(key);
  const courses = await Course.find({ colid, ...scope, status: active, ...(input.coursemapid ? { _id: input.coursemapid } : {}) }).limit(2).lean();
  if (!courses.length) throw Error('No Regulation Course Map entry matches the selected academic year, regulation, program, semester and course');
  if (courses.length > 1) throw Error('Multiple course mappings match. Provide coursemapid from an exported record or select the specific course.');
  const course = courses[0];
  const [program, regulation] = await Promise.all([
    Program.findOne({ colid, programcode: course.programcode, excluded: { $ne: 'Yes' }, $or: [{ year: course.academicyear }, { year: '' }, { year: null }] }).sort({ year: -1 }).lean(),
    Regulation.exists({ colid, regulation: course.regulation, isactive: { $ne: 'No' } })
  ]);
  if (!program || !regulation) throw Error('The selected program or regulation is not available in its master');
  const result = { colid, ...scope, coursemapid: course._id, program: program.program || course.program, course: course.course, coursetype: course.coursetype || '' };
  cache?.set(key, result); return result;
}
async function save(input, actor, cache = new Map()) {
  const numbers = values(input);
  const scope = await academic(input, actor, cache);
  const payload = { ...scope, ...numbers, user: actor.email };
  if (!input.id) return Model.create(payload);
  if (!mongoose.isValidObjectId(input.id)) throw Error('Invalid record ID');
  const result = await Model.findOneAndUpdate({ _id: input.id, colid: actor.colid }, { $set: payload }, { new: true, runValidators: true });
  if (!result) throw Error('Record not found in this institution');
  return result;
}
router.get('/options', handle(async (req, res) => {
  const colid = req.actor.colid;
  const [programs, courses, regulations] = await Promise.all([
    Program.find({ colid, excluded: { $ne: 'Yes' } }).select('year program programcode').sort({ program: 1, year: -1 }).lean(),
    Course.find({ colid, status: active }).select('academicyear regulation program programcode semester course coursecode coursetype type subject').sort({ academicyear: -1, semester: 1, course: 1 }).lean(),
    Regulation.find({ colid, isactive: { $ne: 'No' } }).select('regulation').sort({ regulation: 1 }).lean()
  ]);
  res.json({ programs, courses, regulations: [...new Set(regulations.map(row => row.regulation))], years: [...new Set([...programs.map(row => row.year), ...courses.map(row => row.academicyear)].filter(Boolean))].sort().reverse(), numericFields, template: template(courses[0]) });
}));
router.get('/', handle(async (req, res) => res.json({ data: await Model.find({ colid: req.actor.colid }).sort({ academicyear: -1, program: 1, semester: 1, coursecode: 1, component: 1, subcomponent: 1 }).lean() })));
router.post('/save', handle(async (req, res) => res.json({ success: true, data: await save(req.body, req.actor) })));
router.post('/bulk', handle(async (req, res) => {
  const rows = req.body.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) throw Error('Upload between 1 and 200 rows per batch');
  let saved = 0; const errors = [], cache = new Map();
  for (const [index, row] of rows.entries()) {
    try { await save(row || {}, req.actor, cache); saved++; }
    catch (error) { errors.push({ row: index + 2, message: error.code === 11000 ? 'Duplicate component and subcomponent for this course' : error.message }); }
  }
  res.json({ saved, failed: errors.length, errors });
}));
router.post('/delete', handle(async (req, res) => {
  const ids = req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(mongoose.isValidObjectId)) throw Error('Select up to 200 valid records');
  const result = await Model.deleteMany({ colid: req.actor.colid, _id: { $in: ids } });
  res.json({ success: true, deleted: result.deletedCount });
}));
module.exports = router;
module.exports.testing = { save, academic };
