const router = require('express').Router();
const mongoose = require('mongoose');
const { definitions, payloadFromFields, viewRow, templateFor } = require('../services/institutionCoordinatorSections');
const { context } = require('../services/institutionCoordinatorDashboard');
const Assignment = require('../Models/conductexamcoordinatords');
const Course = require('../Models/regulationcoursemapds');
const User = require('../Models/user');
const Resource = require('../Models/neplmsresourceds');
const Sequence = require('../Models/neplmslessoncontentds');
const text = value => String(value ?? '').trim();
const exact = value => new RegExp(`^${text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const wrap = handler => async (req, res) => { try { await handler(req, res); } catch (error) { res.status(error.status || 400).json({ message: error.message }); } };
const fail = (message, status = 400) => { const error = Error(message); error.status = status; throw error; };
async function locked(req, source) {
  if (!req.actor?.colid || !req.actor?.email) fail('Login required', 401);
  if (![source.assignmentid, source.courseid].every(mongoose.isValidObjectId)) fail('Select a program and course');
  const assignment = await Assignment.findOne({ _id: source.assignmentid, colid: req.actor.colid, facultyemail: exact(req.actor.email), status: /^Active$/i }).lean();
  if (!assignment) fail('This program is not assigned to you', 403);
  const academic = { colid: req.actor.colid, ...context(assignment) };
  const course = await Course.findOne({ ...academic, _id: source.courseid, status: { $not: /^(Inactive|No|Disabled)$/i } }).lean();
  if (!course) fail('Course not found in this assigned program', 403);
  return { assignment, course, academic, base: { ...academic, semester: course.semester, coursecode: course.coursecode } };
}
function definition(kind) { const value = Object.hasOwn(definitions, kind) && definitions[kind]; if (!value) fail('Unknown course section'); return value; }
function rowScope(def, selection) {
  return { ...selection.base, ...(def.resourcetype ? { resourcetype: def.resourcetype } : {}), $or: [{ [def.typefield]: exact(selection.course.coursetype || 'Theory') }, { [def.typefield]: { $in: ['', null] } }] };
}
const model = def => require(`../Models/${def.model}`);
async function references(def, payload, selection, actor, cache) {
  for (const field of def.fields.filter(f => f.type === 'reference')) {
    const value = payload[field.name]; if (!value) continue;
    if (field.reference === 'faculty') {
      const key = `faculty:${text(value).toLowerCase()}`;
      let faculty = cache.get(key);
      if (!faculty) {
        faculty = await User.findOne({ colid: actor.colid, email: exact(value), role: { $not: /^Student$/i } }).select('name email department').lean();
        if (!faculty) fail('Select faculty from this institution');
        cache.set(key, faculty);
      }
      payload.facultyemail = faculty.email;
      if (def === definitions.workload) { payload.facultyname = faculty.name || faculty.email; payload.facultydepartment = faculty.department || ''; }
      else payload.faculty = faculty.name || faculty.email;
    } else {
      if (!mongoose.isValidObjectId(value)) fail(`Select a valid ${field.label}`);
      const referenced = field.reference === 'lessons' ? Resource : field.reference === 'quizzes' ? require('../Models/neplmsquizds') : require('../Models/neplmsmindmapds');
      const filter = field.reference === 'lessons' ? rowScope(definitions.lessonplan, selection) : selection.base;
      const row = await referenced.findOne({ ...filter, _id: value }).select('title faculty facultyemail coursegroup status').lean();
      if (!row || /^Inactive$/i.test(row.status || '')) fail(`${field.label} must belong to the selected course and be active`);
      if (field.reference === 'lessons') Object.assign(payload, { lessonplantitle: row.title, faculty: row.faculty, facultyemail: row.facultyemail, coursegroup: row.coursegroup || '' });
      if (field.reference === 'quizzes') payload.quiztitle = row.title;
      if (field.reference === 'mindmaps') payload.mindmaptitle = row.title;
    }
  }
}
async function save(def, input, selection, actor, cache = new Map()) {
  const Model = model(def), scope = rowScope(def, selection);
  if (input.id && !mongoose.isValidObjectId(input.id)) fail('Invalid entry ID');
  const existing = input.id ? await Model.findOne({ ...scope, _id: input.id }).lean() : null;
  if (input.id && !existing) fail('Entry not found for this course', 404);
  const { payload, unset } = payloadFromFields(def, input);
  await references(def, payload, selection, actor, cache);
  const course = selection.course;
  Object.assign(payload, selection.base, { program: course.program || selection.assignment.program, course: course.course, type: course.type, subject: course.subject, [def.typefield]: course.coursetype || 'Theory', user: actor.email });
  if (def.resourcetype) payload.resourcetype = def.resourcetype;
  if (!existing && def.resourcetype) {
    payload.coursegroup = ''; payload.major = course.subject;
    if (!payload.facultyemail) Object.assign(payload, { faculty: actor.name, facultyemail: actor.email });
  }
  for (const key of Object.keys(payload)) delete unset[key];
  const identity = Object.fromEntries(def.identity.map(key => [key, payload[key] == null || payload[key] === '' ? { $in: ['', null] } : payload[key]]));
  if (await Model.exists({ ...scope, ...identity, ...(existing ? { _id: { $ne: existing._id } } : {}) })) fail('An entry with this identity already exists. Edit the existing entry.', 409);
  if (!existing) return Model.create(payload);
  const update = { $set: payload, ...(Object.keys(unset).length ? { $unset: unset } : {}) };
  const result = await Model.findOneAndUpdate({ ...scope, _id: existing._id }, update, { new: true, runValidators: true });
  if (!result) fail('Entry no longer exists', 404);
  return result;
}
router.get('/faculty', wrap(async (req, res) => {
  await locked(req, req.query);
  const search = text(req.query.search).slice(0, 100), regex = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const data = await User.find({ colid: req.actor.colid, role: { $not: /^Student$/i }, ...(search ? { $or: [{ name: regex }, { email: regex }] } : {}) }).select('name email').sort({ name: 1, _id: 1 }).limit(100).lean();
  res.json({ data });
}));
router.get('/:kind', wrap(async (req, res) => {
  const def = definition(req.params.kind), selection = await locked(req, req.query);
  const projection = [...new Set(def.fields.map(f => f.store || f.name).concat(['updatedAt', 'facultyname', 'faculty']))].join(' ');
  const rows = await model(def).find(rowScope(def, selection)).select(projection).sort({ order: 1, sequence: 1, module: 1, title: 1, _id: 1 }).lean();
  const options = {};
  if (def === definitions.sequence) {
    [options.lessons, options.quizzes, options.mindmaps] = await Promise.all([
      Resource.find({ ...rowScope(definitions.lessonplan, selection), status: { $ne: 'Inactive' } }).select('title').sort({ title: 1 }).lean(),
      require('../Models/neplmsquizds').find({ ...selection.base, status: { $ne: 'Inactive' } }).select('title').sort({ title: 1 }).lean(),
      require('../Models/neplmsmindmapds').find({ ...selection.base, status: { $ne: 'Inactive' } }).select('title').sort({ title: 1 }).lean()
    ]);
  }
  res.json({ title: def.title, fields: def.fields, data: rows.map(row => viewRow(def, row)), options, template: templateFor(def, options) });
}));
router.post('/:kind/save', wrap(async (req, res) => {
  const def = definition(req.params.kind), selection = await locked(req, req.body);
  const data = await save(def, req.body, selection, req.actor);
  res.json({ success: true, data });
}));
router.post('/:kind/bulk', wrap(async (req, res) => {
  const def = definition(req.params.kind), selection = await locked(req, req.body), rows = req.body.rows;
  if (!Array.isArray(rows) || !rows.length || rows.length > 200) fail('Upload between 1 and 200 rows per batch');
  let saved = 0; const errors = [], cache = new Map();
  for (const [index, input] of rows.entries()) {
    try { await save(def, input || {}, selection, req.actor, cache); saved++; }
    catch (error) { errors.push({ row: index + 2, message: error.message }); }
  }
  res.json({ success: true, saved, failed: errors.length, errors });
}));
router.post('/:kind/delete', wrap(async (req, res) => {
  const def = definition(req.params.kind), selection = await locked(req, req.body), ids = req.body.ids || [req.body.id];
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(mongoose.isValidObjectId)) fail('Select valid records (maximum 200 per delete)');
  const scope = { ...rowScope(def, selection), _id: { $in: ids } };
  const rows = await model(def).find(scope).select('_id').lean();
  if (rows.length !== new Set(ids).size) fail('Some entries do not belong to this course', 403);
  if (def === definitions.lessonplan && await Sequence.exists({ colid: req.actor.colid, lessonresourceid: { $in: ids } })) fail('Delete the linked sequence items before deleting their lesson plan');
  if (def === definitions.assignments && await require('../Models/neplmsassignmentsubmissionds').exists({ colid: req.actor.colid, assignmentid: { $in: ids } })) fail('Assignments with student submissions cannot be deleted');
  const result = await model(def).deleteMany(scope);
  if (def === definitions.sequence) await require('../Models/neplmslessoncontentprogressds').deleteMany({ colid: req.actor.colid, contentid: { $in: rows.map(row => row._id) } });
  res.json({ success: true, deleted: result.deletedCount });
}));
const upload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 50 * 1024 * 1024, files: 1 } }).single('file');
router.post('/:kind/upload', upload, wrap(async (req, res) => {
  const def = definition(req.params.kind); if (!def.fields.some(f => f.upload)) fail('Uploads are not supported for this section');
  const selection = await locked(req, req.body);
  req.body.colid = req.actor.colid; req.body.coursecode = selection.course.coursecode;
  return require('./neplmslessoncontentctlrds').uploadFile(req, res);
}));
module.exports = router;
module.exports.testing = { locked, rowScope, save };
