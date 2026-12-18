const router = require('express').Router();
const jwt = require('jsonwebtoken');
const Assignment = require('../Models/conductexamcoordinatords');
const Program = require('../Models/mprograms');
const Course = require('../Models/regulationcoursemapds');
const Assessment = require('../Models/assessmentcomponentds');
const Syllabus = require('../Models/syllabusds');
const { assemble, context } = require('../services/institutionCoordinatorDashboard');
const exact = value => new RegExp(`^${String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
router.use(async (req, res, next) => {
  try {
    const token = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) return res.sendStatus(401);
    const actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!actor || /^Student$/i.test(actor.role)) return res.sendStatus(403);
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
router.use('/sections', require('./institutionCoordinatorSections'));
router.get('/', async (req, res) => {
  try {
    const scope = { colid: req.actor.colid };
    const filter = { ...scope, facultyemail: exact(req.actor.email), status: /^Active$/i };
    if (req.query.assignmentid) filter._id = req.query.assignmentid;
    const assignments = await Assignment.find(filter).sort({ academicyear: -1, program: 1, regulation: 1 }).lean();
    if (!assignments.length) return res.json({ data: [] });
    const academic = { ...scope, $or: assignments.map(context) };
    const [programs, courses, assessments, syllabuses, workload, resources, sequence] = await Promise.all([
      Program.find({ ...scope, programcode: { $in: assignments.map(row => row.programcode) } }).select('year program programcode institution totalcredits noofsemesters').lean(),
      Course.find(academic).select('academicyear regulation programcode semester course coursecode coursetype type subject credit status deliverytype').lean(),
      Assessment.find(academic).select('academicyear regulation programcode semester coursecode componenttype assessmentcomponent assessmentgroup grouptype scoretype marks passmarks weightage credits status').lean(),
      Syllabus.find(academic).select(req.query.assignmentid ? 'academicyear regulation programcode semester coursecode coursetype unit module syllabus chaptercontent chaptercontentslno referencebook term lhweightage nlhweightage coveragepercentage sourcefilelink sourcefilename' : 'academicyear regulation programcode semester coursecode coursetype syllabus chaptercontent sourcefilelink').lean(),
      require('../Models/workloadassignmentds').find(academic).select('academicyear regulation programcode semester coursecode coursetype facultyemail facultyname status').lean(),
      require('../Models/neplmsresourceds').find({ ...academic, resourcetype: { $in: ['Course Material', 'Lesson Plan', 'Assignment'] } }).select('academicyear regulation programcode semester coursecode coursetype resourcetype status title').lean(),
      require('../Models/neplmslessoncontentds').find(academic).select('academicyear regulation programcode semester coursecode coursetype status lessonresourceid title').lean()
    ]);
    const data = assignments.map(row => assemble(row, programs, courses, assessments, syllabuses, { workload, resources, sequence }));
    if (!req.query.assignmentid) data.forEach(row => { delete row.courses; });
    res.json({ data });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
router.post('/courses', async (req, res) => {
  try {
    const assignment = await Assignment.findOne({ _id: req.body.assignmentid, colid: req.actor.colid, facultyemail: exact(req.actor.email), status: /^Active$/i }).lean();
    if (!assignment) return res.status(403).json({ message: 'This program is not assigned to you' });
    const text = value => String(value ?? '').trim();
    const semester = text(req.body.semester);
    if (!semester) throw Error('Select a semester');
    const item = { ...context(assignment), colid: req.actor.colid, program: assignment.program, semester, user: req.actor.email, status: 'Active' };
    for (const field of ['course', 'coursecode', 'subject', 'type', 'coursetype', 'deliverytype', 'coursemastercode']) item[field] = text(req.body[field]);
    for (const field of ['course', 'coursecode', 'subject', 'type', 'coursetype', 'deliverytype']) if (!item[field]) throw Error(`${field} is required`);
    item.credit = Number(req.body.credit);
    if (req.body.credit === '' || !Number.isFinite(item.credit) || item.credit < 0) throw Error('Credits must be a non-negative number');
    const duplicate = { colid: item.colid, ...context(assignment), semester, coursecode: exact(item.coursecode), coursetype: item.coursetype };
    if (await Course.exists(duplicate)) return res.status(409).json({ message: 'This course and course type already exist in the selected semester' });
    const data = await Course.create(item);
    res.status(201).json({ success: true, data });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
for (const kind of ['assessment', 'syllabus']) router.post(`/${kind}`, async (req, res) => {
  try {
    const validId = require('mongoose').isValidObjectId;
    if (!validId(req.body.assignmentid) || !validId(req.body.courseid) || (req.body.id && !validId(req.body.id))) throw Error('Select a valid program, course and entry');
    const assignment = await Assignment.findOne({ _id: req.body.assignmentid, colid: req.actor.colid, facultyemail: exact(req.actor.email), status: /^Active$/i }).lean();
    if (!assignment) return res.status(403).json({ message: 'This program is not assigned to you' });
    const academic = { colid: req.actor.colid, ...context(assignment) };
    const course = await Course.findOne({ ...academic, _id: req.body.courseid, status: { $nin: ['Inactive', 'No', 'Disabled'] } }).lean();
    if (!course) return res.status(403).json({ message: 'Select an active course from this assigned program' });
    const Model = kind === 'assessment' ? Assessment : Syllabus;
    const text = value => String(value ?? '').trim();
    const scope = { ...academic, semester: course.semester, coursecode: course.coursecode };
    const typefield = kind === 'assessment' ? 'componenttype' : 'coursetype';
    const rowScope = { ...scope, $or: [{ [typefield]: course.coursetype || 'Theory' }, { [typefield]: '' }, { [typefield]: { $exists: false } }] };
    let existing;
    if (req.body.id) {
      existing = await Model.findOne({ ...rowScope, _id: req.body.id }).lean();
      if (!existing) return res.status(404).json({ message: 'Entry not found for this course' });
    }
    const payload = { ...scope, program: course.program || assignment.program, course: course.course, subject: course.subject, type: course.type, [typefield]: course.coursetype || 'Theory', user: req.actor.email };
    const number = (field, min, max) => {
      const value = Number(req.body[field]);
      if (req.body[field] === '' || req.body[field] == null || !Number.isFinite(value) || value < min || value > max) throw Error(`Enter a valid ${field} between ${min} and ${max}`);
      payload[field] = value;
    };
    if (kind === 'assessment') {
      for (const field of ['assessmentcomponent', 'assessmentgroup', 'scoretype', 'status']) payload[field] = text(req.body[field]);
      if (!payload.assessmentcomponent) throw Error('Assessment component is required');
      if (!['Internal', 'External'].includes(payload.scoretype)) throw Error('Select score type');
      if (!['Active', 'Inactive'].includes(payload.status)) throw Error('Select status');
      const group = text(req.body.grouptype);
      if (group && !['Best', 'Average'].includes(group)) throw Error('Select a valid group type');
      if (group) payload.grouptype = group;
      number('marks', 0, Number.MAX_SAFE_INTEGER); number('passmarks', 0, payload.marks); number('weightage', 0, 1); number('credits', 0, Number.MAX_SAFE_INTEGER);
    } else {
      for (const field of ['unit', 'module', 'syllabus', 'referencebook', 'sourcefilelink', 'sourcefilename', 'chaptercontent', 'chaptercontentslno']) payload[field] = text(req.body[field]);
      if (!payload.module || !(payload.syllabus || payload.chaptercontent)) throw Error('Module and syllabus content are required');
      if (!payload.syllabus) payload.syllabus = payload.chaptercontent;
      if (payload.sourcefilelink && !/^https?:\/\//i.test(payload.sourcefilelink)) throw Error('Enter an http or https document link');
      number('coveragepercentage', 0, 100);
      for (const field of ['term', 'lhweightage', 'nlhweightage']) if (req.body[field] !== '' && req.body[field] != null) number(field, field === 'term' ? 1 : 0, field === 'term' ? 3 : Number.MAX_SAFE_INTEGER);
    }
    let data;
    if (existing) {
      const update = { $set: payload };
      if (kind === 'assessment' && !text(req.body.grouptype)) update.$unset = { grouptype: 1 };
      if (kind === 'syllabus') for (const field of ['term', 'lhweightage', 'nlhweightage']) if (req.body[field] === '') update.$unset = { ...update.$unset, [field]: 1 };
      data = await Model.findOneAndUpdate({ ...rowScope, _id: existing._id }, update, { new: true, runValidators: true });
      if (!data) return res.status(404).json({ message: 'Entry no longer exists' });
    } else {
      const identity = kind === 'assessment' ? { assessmentcomponent: payload.assessmentcomponent, assessmentgroup: payload.assessmentgroup, scoretype: payload.scoretype } : { unit: payload.unit, module: payload.module };
      if (await Model.exists({ ...rowScope, ...identity })) return res.status(409).json({ message: 'This entry already exists. Use Edit to update it.' });
      data = await Model.create(payload);
    }
    res.json({ success: true, data });
  } catch (error) { res.status(400).json({ message: error.message }); }
});
module.exports = router;
