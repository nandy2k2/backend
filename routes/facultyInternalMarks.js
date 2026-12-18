const router = require('express').Router();
const jwt = require('jsonwebtoken');
const Dates = require('../Models/facultyinternalmarksdatesds');
const Workload = require('../Models/workloadassignmentds');
const Assessment = require('../Models/assessmentcomponentds');
const User = require('../Models/user');
const controller = require('../controllers/conductexamcomponentallocationctlrds');
const fields = ['academicyear', 'regulation', 'examcode', 'programcode', 'semester', 'facultyemail'];
const clean = value => String(value ?? '').trim();
const exact = value => new RegExp(`^${clean(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
router.use(async (req, res, next) => {
  try {
    const token = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) throw new Error('Invalid session');
    req.actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!req.actor || /^Student$/i.test(req.actor.role)) return res.status(403).json({ message: 'Faculty login required' });
    req.query.colid = req.actor.colid;
    req.body = { ...req.body, colid: req.actor.colid, user: req.actor.email, username: req.actor.name };
    next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
const handle = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(400).json({ success: false, message: error.message }); } };
const scope = source => Object.fromEntries(['colid', ...fields].filter(key => source[key] !== undefined && source[key] !== '').map(key => [key, key === 'facultyemail' ? clean(source[key]).toLowerCase() : source[key]]));
async function save(source, actor) {
  const item = { ...scope(source), facultyname: clean(source.facultyname), program: clean(source.program), exam: clean(source.exam), startdate: clean(source.startdate), enddate: clean(source.enddate), user: actor.email };
  for (const key of [...fields, 'startdate', 'enddate']) if (!item[key]) throw new Error(`${key} is required`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(item.startdate) || !/^\d{4}-\d{2}-\d{2}$/.test(item.enddate) || item.startdate > item.enddate) throw new Error('Enter a valid date range');
  if (!await User.exists({ colid: actor.colid, email: exact(item.facultyemail), role: { $not: /^Student$/i } })) throw new Error('Select faculty from this institution');
  return Dates.findOneAndUpdate(source.id ? { _id: source.id, colid: actor.colid } : scope(item), item, { new: true, upsert: !source.id, runValidators: true });
}
router.get('/faculty', handle(async (req, res) => res.json({ data: await User.find({ colid: req.actor.colid, role: { $not: /^Student$/i } }).select('name email').sort({ name: 1 }).lean() })));
router.get('/dates', handle(async (req, res) => res.json({ data: await Dates.find(scope(req.query)).sort({ startdate: -1 }).lean() })));
router.post('/dates', handle(async (req, res) => res.json({ success: true, data: await save(req.body, req.actor) })));
router.post('/dates-delete', handle(async (req, res) => { await Dates.findOneAndDelete({ _id: req.body.id, colid: req.actor.colid }); res.json({ success: true }); }));
router.post('/dates-bulk', handle(async (req, res) => {
  let saved = 0; const errors = [];
  for (const [index, row] of (req.body.rows || []).entries()) {
    try { await save({ ...row, colid: req.actor.colid }, req.actor); saved++; }
    catch (error) { errors.push({ row: index + 2, message: error.message }); }
  }
  res.json({ saved, errors });
}));
async function windowFor(source, actor) {
  const filter = scope({ ...source, colid: actor.colid, facultyemail: actor.email });
  for (const key of fields) if (!filter[key]) throw new Error(`${key} is required`);
  const data = await Dates.findOne(filter).lean();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const allowed = Boolean(data && today >= data.startdate && today <= data.enddate);
  return { allowed, data, message: data ? `Faculty marks entry is ${allowed ? 'open' : 'closed'}: ${data.startdate} to ${data.enddate}.` : 'Faculty marks entry dates are not configured for this selection.' };
}
router.get('/dates-check', handle(async (req, res) => res.json(await windowFor(req.query, req.actor))));
router.get('/options', (req, res) => { req.query.facultyemail = req.actor.email; delete req.query.includeAllUsers; return controller.internalMarksOptions(req, res); });
for (const [path, method, handler] of [['components', 'get', 'internalMarksComponents'], ['students', 'get', 'internalMarksStudents'], ['save', 'post', 'saveInternalMarks'], ['submit', 'post', 'submitInternalMarksForApproval']]) {
  router[method](`/${path}`, handle(async (req, res) => {
    const source = method === 'get' ? req.query : req.body;
    const assessment = source.assessmentid ? await Assessment.findOne({ _id: source.assessmentid, colid: req.actor.colid }).lean() : source;
    if (!assessment) throw new Error('Assessment component not found');
    const filter = { colid: req.actor.colid, facultyemail: exact(req.actor.email), status: /^Active$/i };
    for (const field of ['academicyear', 'regulation', 'programcode', 'semester', 'coursecode']) {
      if (!clean(assessment[field])) throw new Error(`${field} is required`);
      filter[field] = assessment[field];
    }
    if (!await Workload.exists(filter)) return res.status(403).json({ message: 'This course is not assigned to you' });
    if (path !== 'components') {
      const window = await windowFor({ ...assessment, examcode: source.examcode }, req.actor);
      if (!window.allowed) return res.status(403).json(window);
    }
    return controller[handler](req, res);
  }));
}
module.exports = router;
