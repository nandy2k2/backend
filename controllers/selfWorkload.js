const router = require('express').Router();
const jwt = require('jsonwebtoken'), mongoose = require('mongoose'), multer = require('multer');
const { Workflow, Request, Publication, Lock } = require('../Models/selfworkloadds');
const User = require('../Models/user'), Course = require('../Models/regulationcoursemapds');
const Syllabus = require('../Models/syllabusds'), Workload = require('../Models/workloadassignmentds');
const logic = require('../services/selfWorkload');
const paths = { self: '/add-my-workload', workflow: '/workload-approval-workflow', review: '/workload-approvals' };
const views = Object.keys(paths);
const profile = 'name email role department designation status isdisabled';
const id = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw Error('Select a valid record'); return v; };
const conflict = () => Object.assign(Error('The record changed or was already processed. Reload before continuing.'), { status: 409 });
async function tx(fn) { const session = await mongoose.startSession(); try { return await session.withTransaction(() => fn(session)); } finally { await session.endSession(); } }
async function can(a, view) {
  if (/^Sysadmin$/i.test(a.role)) return true;
  if (await require('../Models/userPageExclusion').exists({ colid: a.colid, userid: a._id, role: a.role, denied: paths[view] })) return false;
  return /^All$/i.test(a.role) || await require('../Models/menuaccessds').exists({ colid: a.colid, role: a.role, path: paths[view], access: 'Allow' }) || await require('../services/additionalAccess').hasPage(a, paths[view]);
}
const wrap = (keys, fn) => async (req, res) => {
  let token;
  try { token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.sendStatus(401); }
  try {
    if (token.purpose || typeof token.user !== 'string') return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token);
    if (!login) return res.sendStatus(401);
    const person = await User.findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select(profile).lean();
    if (!person || /^Student$/i.test(person.role) || person.status === 0 || /^yes$/i.test(person.isdisabled || '')) return res.sendStatus(403);
    const a = { ...person, colid: login.colid }, view = logic.text(req.query.view || req.body?.view);
    if (view && !keys.includes(view)) return res.sendStatus(403);
    req.allowed = [];
    for (const key of view ? [view] : keys) if (await can(a, key)) req.allowed.push(key);
    if (!req.allowed.length) return res.sendStatus(403);
    res.set('Cache-Control', 'no-store'); await fn(req, res, a);
  } catch (e) {
    res.status(e.code === 11000 || e.status === 409 || e.name === 'VersionError' ? 409 : 400).json({ message: e.code === 11000 ? 'This workload or request already exists, or was saved concurrently. Reload before continuing.' : e.message });
  }
};
const event = (a, name, extra = {}) => ({ event: name, actorid: String(a._id), actor: a.name, email: a.email, date: new Date(), ...extra });
async function notify(a, recipient, title, link) {
  try { await require('../Models/userinboxnotification').create({ colid: a.colid, recipient, title, text: 'A faculty self-workload request was updated. Open the protected page to review details.', link }); } catch { /* The saved request history remains authoritative. */ }
}
function own(a) { return { colid: a.colid, facultyid: a._id }; }
function scope(a, view) { return view === 'self' ? own(a) : { colid: a.colid, $or: [{ currentreviewerid: String(a._id) }, { 'history.actorid': String(a._id) }] }; }
async function workflowFor(a, context, session) { const q = Workflow.find({ colid: a.colid, active: 'Yes' }); if (session) q.session(session); return logic.chooseWorkflow(await q.lean(), context); }
router.get('/options', wrap(['self', 'workflow'], async (req, res, a) => {
  const ctx = Object.fromEntries(logic.contextFields.map(f => [f, logic.text(req.query[f])])), base = { colid: a.colid, status: 'Active' };
  const years = [...new Set([...(await Course.distinct('academicyear', base)), ...(await require('../Models/mprograms').distinct('year', { colid: a.colid }))])].filter(Boolean).sort().reverse();
  const q = { ...base }, options = { years, regulations: [], programs: [], types: [], subjects: [], semesters: [], courses: [], modules: {} };
  if (ctx.academicyear) {
    q.academicyear = ctx.academicyear;
    options.regulations = (await Course.distinct('regulation', q)).filter(Boolean).sort();
    if (ctx.regulation) {
      q.regulation = ctx.regulation;
      options.programs = [...new Map((await Course.find(q).select('program programcode').lean()).map(p => [p.programcode, { _id: p.programcode, name: p.program + ' (' + p.programcode + ')', programcode: p.programcode }])).values()];
      if (ctx.programcode) {
        q.programcode = ctx.programcode; options.types = (await Course.distinct('type', q)).filter(Boolean).sort();
        if (ctx.type) {
          q.type = ctx.type; options.subjects = (await Course.distinct('subject', q)).filter(Boolean).sort();
          if (ctx.subject) {
            q.subject = ctx.subject; options.semesters = (await Course.distinct('semester', q)).filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
            if (ctx.semester) {
              q.semester = ctx.semester;
              options.courses = (await Course.find(q).select('academicyear regulation program programcode type subject semester course coursecode coursetype').sort({ course: 1 }).lean()).map(c => ({ ...c, name: c.course + ' (' + c.coursecode + ') - ' + c.coursetype }));
              const syllabi = await Syllabus.find(Object.fromEntries(Object.entries(q).filter(([k]) => k !== 'status'))).select('coursecode coursetype module').lean();
              for (const c of options.courses) options.modules[String(c._id)] = [...new Set(syllabi.filter(s => s.coursecode === c.coursecode && (!s.coursetype || s.coursetype === c.coursetype)).map(s => s.module).filter(Boolean))].sort();
            }
          }
        }
      }
    }
  }
  const workflow = ctx.academicyear && ctx.programcode ? await workflowFor(a, ctx) : null;
  res.json({ ...options, faculty: { name: a.name, email: a.email, department: a.department }, workflow: workflow ? { _id: workflow._id, name: workflow.name, revision: workflow.revision } : null });
}));
router.get('/workflow-options', wrap(['workflow'], async (req, res, a) => {
  const programs = await require('../Models/mprograms').find({ colid: a.colid, ...(req.query.academicyear ? { year: logic.text(req.query.academicyear) } : {}) }).select('year program programcode').lean();
  const years = (await require('../Models/mprograms').distinct('year', { colid: a.colid })).filter(Boolean).sort().reverse();
  res.json({ years, programs: [...new Set(programs.map(p => p.programcode).filter(Boolean))].sort() });
}));
router.get('/mine', wrap(['self'], async (req, res, a) => res.json({ faculty: { name: a.name, email: a.email, department: a.department }, rows: await Request.find(own(a)).select('-history -levels').sort({ createdAt: -1 }).lean() })));
router.get('/workflows', wrap(['workflow'], async (req, res, a) => res.json(await Workflow.find({ colid: a.colid }).sort({ name: 1 }).lean())));
router.get('/approvers', wrap(['workflow'], async (req, res, a) => {
  const search = new RegExp(logic.text(req.query.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  res.json(await User.find({ colid: a.colid, role: { $not: /^Student$/i }, $or: [{ name: search }, { email: search }] }).select('name email').sort({ name: 1 }).limit(50).lean());
}));
router.post('/workflow', wrap(['workflow'], async (req, res, a) => {
  const b = req.body, name = logic.text(b.name), academicyear = logic.text(b.academicyear);
  if (!name || name.length > 200 || !['Yes', 'No'].includes(b.active) || !Array.isArray(b.levels) || !b.levels.length || b.levels.length > 15 || !Array.isArray(b.programcodes) || b.programcodes.length > 200 || b.programcodes.some(c => typeof c !== 'string' || c.length > 200)) throw Error('Enter workflow name, status and 1 to 15 ordered approvers');
  b.levels.forEach(l => id(l.userid));
  const people = await User.find({ colid: a.colid, _id: { $in: b.levels.map(l => l.userid) }, role: { $not: /^Student$/i } }).select('name email role status isdisabled').lean();
  const values = { name, academicyear, programcodes: [...new Set(b.programcodes)], active: b.active, levels: logic.route({ levels: b.levels }, people, '') };
  if (values.programcodes.length) {
    const codes = await require('../Models/mprograms').distinct('programcode', { colid: a.colid, ...(academicyear ? { year: academicyear } : {}), programcode: { $in: values.programcodes } });
    if (codes.length !== values.programcodes.length) throw Error('Select program codes from Program master');
  }
  let row;
  if (b.id) { row = await Workflow.findOneAndUpdate({ _id: id(b.id), colid: a.colid, revision: b.revision }, { $set: values, $inc: { revision: 1 } }, { new: true, runValidators: true }); if (!row) throw conflict(); }
  else row = await Workflow.create({ colid: a.colid, ...values });
  res.json({ message: 'Workflow saved. Existing admin workload assignments are not affected.', row });
}));
router.post('/workflows/delete', wrap(['workflow'], async (req, res, a) => {
  const ids = req.body.ids; if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw Error('Select 1 to 100 workflows'); ids.forEach(id);
  await tx(async session => { if (await Request.exists({ colid: a.colid, workflowid: { $in: ids } }).session(session)) throw Error('Referenced workflows cannot be deleted; deactivate them'); await Workflow.deleteMany({ colid: a.colid, _id: { $in: ids } }, { session }); });
  res.json({ message: 'Unused workflows deleted' });
}));
async function courses(a, b, session) {
  if (!Array.isArray(b.rows) || !b.rows.length || b.rows.length > 100) throw Error('Add 1 to 100 courses');
  const result = [], seen = new Set();
  for (const r of b.rows) {
    const c = await Course.findOne({ _id: id(r.coursemapid), colid: a.colid, status: 'Active' }).session(session).lean();
    if (!c) throw Error('Select an active course from Regulation course map');
    const value = { coursemapid: c._id, ...Object.fromEntries([...logic.contextFields, 'program', 'course', 'coursecode', 'coursetype'].map(f => [f, c[f]])), modules: logic.modules(r.modules), hoursperweek: logic.hours(r.hoursperweek) };
    if (result.length && logic.contextFields.some(f => value[f] !== result[0][f])) throw Error('All selected courses must share academic year, regulation, program, type, subject and semester');
    if (seen.has(logic.key(value))) throw Error('A course can appear only once'); seen.add(logic.key(value));
    if (value.modules.length) {
      const allowed = await Syllabus.distinct('module', { colid: a.colid, ...Object.fromEntries(logic.contextFields.map(f => [f, c[f]])), coursecode: c.coursecode, $or: [{ coursetype: c.coursetype }, { coursetype: '' }, { coursetype: null }] }).session(session);
      if (value.modules.some(m => !allowed.includes(m))) throw Error('Selected modules are no longer present in the course syllabus');
    }
    result.push(value);
  }
  return result;
}
async function publish(row, a, session) {
  if (!logic.ready(row) || row.publishedat) throw Error('Final approval is required and workload can be published only once');
  const faculty = await User.findOne({ _id: row.facultyid, colid: row.colid, role: { $not: /^Student$/i } }).select(profile).session(session).lean();
  if (!faculty?.email || faculty.status === 0 || /^yes$/i.test(faculty.isdisabled || '')) throw Error('The faculty account is not available or enabled');
  const at = new Date();
  for (const c of row.rows) {
    const source = await Course.findOne({ _id: c.coursemapid, colid: row.colid, status: 'Active' }).session(session).lean();
    if (!source || logic.key(source) !== logic.key(c)) throw Error('The course mapping changed. Review the request before publication');
    const target = { colid: row.colid, ...Object.fromEntries(logic.keyFields.map(f => [f, c[f]])) };
    const email = new RegExp('^' + faculty.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'i');
    if (await Workload.exists({ ...target, facultyemail: email }).session(session) || await Publication.exists({ ...target, facultyid: row.facultyid }).session(session)) throw Error('Workload is already assigned for ' + c.coursecode + '. Existing admin assignments will not be overwritten.');
    const [workload] = await Workload.create([logic.payload(row, c, faculty, a)], { session });
    await Publication.create([{ ...target, facultyid: row.facultyid, requestid: row._id, rowid: String(c._id), workloadid: workload._id, actor: a.email }], { session });
    c.workloadid = workload._id; c.publishedat = at;
  }
  row.publishedat = at; row.history.push(event(a, 'Workload activated', { snapshot: row.rows.map(c => ({ coursecode: c.coursecode, workloadid: String(c.workloadid) })) }));
}
router.post('/save', wrap(['self'], async (req, res, a) => {
  const b = req.body, requestkey = logic.text(b.requestkey);
  if (!requestkey || requestkey.length > 100 || typeof b.submit !== 'boolean') throw Error('Invalid request identity or submit mode');
  await Lock.init(); await Publication.init();
  await Lock.updateOne(own(a), { $setOnInsert: { version: 0 } }, { upsert: true });
  let result, existing = false;
  await tx(async session => {
    await Lock.updateOne(own(a), { $inc: { version: 1 } }, { session });
    let row = b.id ? await Request.findOne({ _id: id(b.id), ...own(a) }).session(session) : null;
    if (b.id && (!row || !['Draft', 'Rejected'].includes(row.status) || row.revision !== b.revision)) throw conflict();
    if (!row) { const duplicate = await Request.findOne({ ...own(a), requestkey }).session(session); if (duplicate) { result = duplicate; existing = true; return; } }
    const selected = await courses(a, b, session), context = selected[0], flow = await workflowFor(a, context, session);
    if (b.submit) {
      const pending = await Request.find({ ...own(a), ...(row ? { _id: { $ne: row._id } } : {}), status: 'Pending approval', academicyear: context.academicyear, regulation: context.regulation, programcode: context.programcode, semester: context.semester }).select('rows').session(session).lean();
      const keys = new Set(pending.flatMap(p => p.rows.map(logic.key)));
      if (selected.some(c => keys.has(logic.key(c)))) throw Error('One of these courses is already awaiting approval');
    }
    row = row || new Request({ ...own(a), requestkey });
    Object.assign(row, { facultyname: a.name, facultyemail: a.email, facultydepartment: a.department || '', ...Object.fromEntries(['academicyear', 'regulation', 'program', 'programcode', 'semester'].map(f => [f, context[f]])), rows: selected, workflowid: flow?._id, workflowname: flow?.name || '', approvalmode: flow ? 'Workflow' : 'Not required', status: 'Draft', currentreviewerid: '', currentreviewer: '', levels: [] }); row.revision++;
    if (b.submit) {
      row.attempt++; row.submittedat = new Date(); row.step = 0;
      if (flow) {
        const people = await User.find({ colid: a.colid, _id: { $in: flow.levels.map(l => l.userid) } }).select('name email role status isdisabled').session(session).lean();
        row.levels = logic.route(flow, people, a._id); row.status = 'Pending approval'; row.currentreviewerid = row.levels[0].userid; row.currentreviewer = row.levels[0].email;
      } else { row.status = 'Approved'; row.approvedat = new Date(); }
    }
    row.history.push(event(a, b.submit ? 'Submitted' : 'Draft saved', { attempt: row.attempt, snapshot: { rows: selected, approvalmode: row.approvalmode, workflowname: row.workflowname, levels: row.levels } }));
    if (flow) await Workflow.updateOne({ _id: flow._id, colid: a.colid, revision: flow.revision }, { $inc: { locks: 1 } }, { session });
    if (b.submit && !flow) await publish(row, a, session);
    await row.save({ session }); result = row;
  });
  if (b.submit && !existing) await notify(a, result.status === 'Pending approval' ? result.currentreviewer : result.facultyemail, result.status === 'Pending approval' ? 'Workload awaiting approval' : 'Workload activated', result.status === 'Pending approval' ? paths.review : paths.self);
  res.json({ message: existing ? 'Request already saved' : !b.submit ? 'Draft saved' : result.status === 'Pending approval' ? 'Workload submitted for approval; it is not active yet' : 'Workload activated; no matching enabled approval workflow', row: result });
}));
router.get('/setup', wrap(['review'], async (req, res, a) => {
  const options = {};
  for (const f of logic.fields) options[f] = (await Request.distinct(f, scope(a, 'review'))).filter(Boolean).map(String);
  res.json(options);
}));
router.post('/search', wrap(['review'], async (req, res, a) => {
  const b = req.body, q = { $and: [scope(a, 'review'), logic.filters(b.filters), b.tab === 'Completed' ? { history: { $elemMatch: { event: 'Reviewed', actorid: String(a._id) } } } : { status: 'Pending approval', currentreviewerid: String(a._id) }] };
  const page = Math.max(0, Math.floor(Number(b.page) || 0));
  res.json({ rows: await Request.find(q).select('-history -levels').sort({ createdAt: -1 }).skip(page * 25).limit(25).lean(), total: await Request.countDocuments(q) });
}));
router.get('/requests/:id', wrap(['self', 'review'], async (req, res, a) => {
  const view = logic.text(req.query.view); if (!req.allowed.includes(view)) return res.sendStatus(403);
  const row = await Request.findOne({ _id: id(req.params.id), ...scope(a, view) }).lean();
  if (!row) throw Error('Request not available to you');
  res.json({ row, canreview: view === 'review' && row.status === 'Pending approval' && row.currentreviewerid === String(a._id) && String(row.facultyid) !== String(a._id) });
}));
router.post('/requests/:id/review', wrap(['review'], async (req, res, a) => {
  let result;
  await tx(async session => {
    const row = await Request.findOne({ _id: id(req.params.id), colid: a.colid }).session(session);
    if (!row || row.revision !== req.body.revision) throw conflict();
    const next = logic.approve(row.toObject(), a._id, req.body.decision), comment = logic.comment(req.body, req.body.decision === 'Rejected');
    row.history.push(event(a, 'Reviewed', { ...comment, attempt: row.attempt, level: row.step + 1, decision: req.body.decision })); Object.assign(row, next); row.revision++;
    if (row.status === 'Approved') await publish(row, a, session);
    await row.save({ session }); result = row;
  });
  await notify(a, result.status === 'Pending approval' ? result.currentreviewer : result.facultyemail, 'Workload ' + result.status.toLowerCase(), result.status === 'Pending approval' ? paths.review : paths.self);
  res.json({ message: result.status === 'Approved' ? 'Final approval recorded; workload is now active' : 'Review recorded', row: result });
}));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } }).single('file');
router.post('/upload', wrap(['review'], async (req, res, a) => {
  await new Promise((resolve, reject) => upload(req, res, e => e ? reject(e) : resolve()));
  const f = req.file, types = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg', 'application/msword': '.doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx' };
  if (!f || !types[f.mimetype]) throw Error('Upload PDF, Word, PNG or JPG up to 20 MB');
  const c = await require('../Models/awsconfig').findOne({ colid: a.colid, type: /^aws$/i, default: /^yes$/i }).lean();
  if (!c?.bucket || !c.region || !c.username || !c.password) throw Error('Configure default AWS storage');
  const key = a.colid + '/self-workload/' + require('crypto').randomUUID() + types[f.mimetype];
  await new (require('aws-sdk').S3)({ region: c.region, accessKeyId: c.username, secretAccessKey: c.password }).putObject({ Bucket: c.bucket, Key: key, Body: f.buffer, ContentType: f.mimetype }).promise();
  res.json({ name: f.originalname, url: 'https://' + c.bucket + '.s3.' + c.region + '.amazonaws.com/' + key });
}));
module.exports = router;
