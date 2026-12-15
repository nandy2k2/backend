const router = require('express').Router();
const jwt = require('jsonwebtoken'), mongoose = require('mongoose'), multer = require('multer'), crypto = require('node:crypto');
const User = require('../Models/user'), Custom = require('../Models/usercustomfieldds');
const M = require('../Models/enrollmentProfileds'), R = require('../services/enrollmentProfileRules');
const pages = { documents: '/enrollment-program-documents', preferences: '/enrollment-profile-preferences', workflows: '/enrollment-profile-workflow', review: '/enrollment-profile-approvals', self: '/enrollment-my-profile' };
router.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) throw Error();
    const actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!actor) throw Error();
    const active = await User.findOne({ _id: actor._id, colid: actor.authenticationcolid || actor.colid }).select('status isdisabled').lean();
    if (!active || active.status === 0 || /^yes$/i.test(active.isdisabled || '')) throw Error();
    for (const input of [req.body, req.query]) if (input?.colid != null && Number(input.colid) !== Number(actor.colid)) return res.status(403).json({ message: 'Institution does not match your login' });
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please sign in with an active account' }); }
});
const wrap = fn => async (req, res) => { try { await fn(req, res, req.actor); } catch (e) { res.status(e.status || 400).json({ message: e.code === 11000 ? 'A matching record or pending profile request already exists' : e.message }); } };
async function access(actor, kind) {
  if (/^Student$/i.test(actor.role)) { if (kind === 'self') return; throw Error('Staff page access required'); }
  if (/^Sysadmin$/i.test(actor.role)) return;
  const path = pages[kind];
  if (await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path })) throw Error('Page access excluded for this account');
  if (/^All$/i.test(actor.role) || await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, path)) return;
  throw Error('Enrollment page access required');
}
async function own(actor, session = null) {
  const owner = await User.findOne({ _id: actor._id, colid: actor.colid }).session(session).lean();
  if (!owner) throw Error('Sign in to your own institution to edit your profile');
  return owner;
}
async function policy(colid, role, session = null) {
  const [custom, saved] = await Promise.all([Custom.find({ colid }).session(session).lean(), M.Preferences.findOne({ colid, role }).session(session).lean()]);
  return R.policies(R.fieldCatalog(User, custom), saved?.fields);
}
function validId(id) { if (!mongoose.isValidObjectId(id)) throw Error('Select a valid record'); return String(id); }
function requiredText(value, label) { const s = R.text(value); if (!s || s.length > 250) throw Error(`${label} is required (maximum 250 characters)`); return s; }
function scopedFilters(colid, filters = []) {
  if (!Array.isArray(filters) || filters.length > 20) throw Error('Invalid filters');
  const q = { colid };
  for (const f of filters) {
    if (!['academicyear', 'programcode', 'semester', 'role', 'kind', 'document'].includes(f.field)) throw Error('Invalid filter field');
    const values = Array.isArray(f.value) ? f.value : [f.value];
    if (values.some(v => typeof v !== 'string')) throw Error('Invalid filter value');
    if (values.length) q[f.field] = { $in: values };
  }
  return q;
}
router.get('/options', wrap(async (req, res, a) => {
  let allowed = false;
  for (const key of ['documents', 'preferences', 'workflows', 'review']) try { await access(a, key); allowed = true; break; } catch { /* Try the other Enrollment configuration pages. */ }
  if (!allowed) throw Error('Enrollment configuration access required');
  const programs = await require('../Models/mprograms').find({ colid: a.colid }).select('year program programcode').lean();
  res.json({ roles: [...new Set(['Student', ...await User.distinct('role', { colid: a.colid })])].filter(Boolean).sort(), years: [...new Set(programs.map(p => p.year).filter(Boolean))].sort(), programs: programs.filter(p => p.program && p.programcode), semesters: await require('../Models/semestermasterds').distinct('semester', { colid: a.colid }), approvers: await User.find({ colid: a.colid, role: { $not: /^Student$/i }, status: { $ne: 0 }, isdisabled: { $not: /^yes$/i } }).select('_id name email role').lean() });
}));
router.get('/preferences', wrap(async (req, res, a) => { await access(a, 'preferences'); const role = requiredText(req.query.role, 'Role'); res.json({ fields: await policy(a.colid, role) }); }));
router.post('/preferences/save', wrap(async (req, res, a) => {
  await access(a, 'preferences'); const role = requiredText(req.body.role, 'Role');
  const catalog = await policy(a.colid, role);
  if (!Array.isArray(req.body.fields) || req.body.fields.length > 500) throw Error('Invalid preferences');
  const fields = [], seen = new Set();
  for (const f of req.body.fields) {
    const c = catalog.find(c => c.field === f.field);
    if (!c || seen.has(f.field) || typeof f.display !== 'boolean' || typeof f.editable !== 'boolean') throw Error('Invalid or duplicate preference field');
    seen.add(f.field);
    const display = !c.hidden && f.display;
    fields.push({ field: c.field, display, editable: display && !c.protected && f.editable });
  }
  await M.Preferences.findOneAndUpdate({ colid: a.colid, role }, { $set: { fields, updatedby: a.email } }, { upsert: true, runValidators: true });
  res.json({ success: true });
}));
for (const kind of ['documents', 'workflows']) {
  const Model = kind === 'documents' ? M.Requirement : M.Workflow;
  router.post(`/${kind}/list`, wrap(async (req, res, a) => { await access(a, kind); res.json({ rows: await Model.find(scopedFilters(a.colid, req.body.filters)).sort({ academicyear: 1, programcode: 1, level: 1 }).lean() }); }));
  router.post(`/${kind}/delete`, wrap(async (req, res, a) => {
    await access(a, kind); const ids = req.body.ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000) throw Error('Select 1 to 1000 rows'); ids.forEach(validId);
    res.json({ deleted: (await Model.deleteMany({ colid: a.colid, _id: { $in: ids } })).deletedCount });
  }));
  router.post(`/${kind}/save`, wrap(async (req, res, a) => {
    await access(a, kind);
    const year = R.text(req.body.academicyear), codes = req.body.programcodes;
    if (!Array.isArray(codes) || !codes.length || codes.length > 100) throw Error('Select one or more programs');
    const programs = await require('../Models/mprograms').find({ colid: a.colid, ...(year ? { year } : {}) }).select('program programcode year').lean();
    const terms = kind === 'documents' ? req.body.semesters : [''];
    if (!Array.isArray(terms) || !terms.length || terms.length > 100) throw Error('Select semesters');
    const validTerms = await require('../Models/semestermasterds').distinct('semester', { colid: a.colid });
    if (kind === 'documents' && (!year || terms.some(s => !validTerms.includes(s)))) throw Error('Select an academic year and valid semesters');
    let reviewer;
    if (kind === 'workflows') {
      reviewer = await User.findOne({ _id: validId(req.body.approverid), colid: a.colid, role: { $not: /^Student$/i }, status: { $ne: 0 }, isdisabled: { $not: /^yes$/i } }).select('_id name email').lean();
      if (!reviewer) throw Error('Select an active staff approver');
      if (!['Profile', 'Documents'].includes(req.body.kind) || !Number.isSafeInteger(Number(req.body.level)) || Number(req.body.level) < 1 || Number(req.body.level) > 100) throw Error('Select approval type and a level from 1 to 100');
    }
    const rows = [];
    for (const code of [...new Set(codes)]) {
      const p = programs.find(p => p.programcode === code);
      if ((!p && !(kind === 'workflows' && code === '')) || typeof code !== 'string') throw Error('Select a program from the master');
      for (const semester of [...new Set(terms)]) rows.push({ colid: a.colid, academicyear: year, programcode: code, program: p?.program || 'All programs', ...(kind === 'documents' ? { semester, document: requiredText(req.body.document, 'Document'), required: req.body.required !== false } : { role: requiredText(req.body.role, 'Role'), kind: req.body.kind, level: Number(req.body.level), active: req.body.active !== false, approverid: String(reviewer._id), approvername: reviewer.name, approveremail: reviewer.email }) });
    }
    const id = req.body.id;
    if (id && rows.length !== 1) throw Error('Edit one record at a time');
    // A single transaction keeps multi-program/semester edits all-or-nothing.
    const session = await mongoose.startSession();
    try { await session.withTransaction(async () => {
      for (const row of rows) {
        const q = id ? { _id: validId(id), colid: a.colid } : kind === 'documents' ? { colid: a.colid, academicyear: year, programcode: row.programcode, semester: row.semester, document: row.document } : { colid: a.colid, role: row.role, academicyear: year, programcode: row.programcode, kind: row.kind, level: row.level };
        const saved = await Model.findOneAndUpdate(q, { $set: row }, { session, upsert: !id, new: true, runValidators: true });
        if (!saved) throw Error('Record not found');
      }
    }); } finally { await session.endSession(); }
    res.json({ saved: rows.length });
  }));
}
router.get('/self', wrap(async (req, res, a) => {
  await access(a, 'self'); const owner = await own(a), fields = (await policy(a.colid, owner.role)).filter(f => f.display);
  const requirements = /^Student$/i.test(owner.role) ? await M.Requirement.find({ colid: a.colid, academicyear: owner.academicyear, programcode: owner.programcode, semester: owner.semester }).lean() : [];
  res.json({ identity: { name: owner.name, role: owner.role, academicyear: owner.academicyear, program: owner.program, programcode: owner.programcode, semester: owner.semester }, fields: fields.map(f => ({ ...f, value: R.valueAt(owner, f.field) })), requirements, approvedDocuments: await M.ApprovedDocument.find({ colid: a.colid, ownerid: String(owner._id) }).lean(), requests: await M.Request.find({ colid: a.colid, ownerid: String(owner._id) }).sort({ createdAt: -1 }).lean() });
}));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
router.post('/assets', (req, res, next) => { upload.single('file')(req, res, error => error ? res.status(400).json({ message: error.message }) : next()); }, wrap(async (req, res, a) => {
  await access(a, 'self'); const owner = await own(a);
  if (!/^Student$/i.test(owner.role)) throw Error('Document uploads are only available on the student profile page');
  const requirement = await M.Requirement.findOne({ _id: validId(req.body.requirementid), colid: a.colid, academicyear: owner.academicyear, programcode: owner.programcode, semester: owner.semester }).lean();
  const file = req.file;
  if (!requirement || !file) throw Error('Select a matching required document and file');
  const ext = String(file.originalname).split('.').pop().toLowerCase();
  const ok = ext === 'pdf' ? file.buffer.subarray(0, 5).toString() === '%PDF-' : ['jpg', 'jpeg'].includes(ext) ? file.buffer[0] === 255 && file.buffer[1] === 216 : ext === 'png' && file.buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!ok) throw Error('Upload a valid PDF, JPG or PNG, maximum 10 MB');
  const config = await require('../Models/awsconfig').findOne({ colid: a.colid, type: /^aws$/i }).sort({ default: -1, _id: -1 }).lean();
  if (!config?.username || !config.password || !config.bucket || !config.region) throw Error('Ask the administrator to configure AWS storage');
  const key = `${a.colid}/enrollment/${owner._id}/${crypto.randomUUID()}.${ext}`;
  await new (require('aws-sdk').S3)({ accessKeyId: config.username, secretAccessKey: config.password, region: config.region }).putObject({ Bucket: config.bucket, Key: key, Body: file.buffer, ContentType: ext === 'pdf' ? 'application/pdf' : ext === 'png' ? 'image/png' : 'image/jpeg' }).promise();
  const asset = await M.Asset.create({ colid: a.colid, ownerid: String(owner._id), requirementid: String(requirement._id), configid: String(config._id), bucket: config.bucket, region: config.region, key, originalname: String(file.originalname).slice(0, 250), size: file.size, mimetype: file.mimetype });
  res.json({ assetid: String(asset._id), name: asset.originalname });
}));
router.get('/assets/:id/link', wrap(async (req, res, a) => {
  const asset = await M.Asset.findOne({ _id: validId(req.params.id), colid: a.colid }).lean();
  if (!asset) throw Error('File not found');
  if (String(a._id) !== asset.ownerid) {
    await access(a, 'review');
    if (!await M.Request.exists({ colid: a.colid, 'documents.assetid': String(asset._id), 'tracks.levels.approverid': String(a._id) })) throw Error('File is not assigned for your review');
  }
  const config = await require('../Models/awsconfig').findOne({ _id: asset.configid, colid: a.colid }).lean();
  if (!config) throw Error('Storage configuration is unavailable');
  const url = await new (require('aws-sdk').S3)({ accessKeyId: config.username, secretAccessKey: config.password, region: asset.region }).getSignedUrlPromise('getObject', { Bucket: asset.bucket, Key: asset.key, Expires: 300, ResponseContentDisposition: 'inline' });
  res.json({ url });
}));
router.post('/submit', wrap(async (req, res, a) => {
  await access(a, 'self');
  if (!/^[a-zA-Z0-9-]{16,100}$/.test(req.body.requestkey || '')) throw Error('A valid submission key is required');
  const fingerprint = R.fingerprint([req.body.changes, req.body.documents]);
  const session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    const owner = await own(a, session), ownerid = String(owner._id), old = await M.Request.findOne({ colid: a.colid, ownerid, requestkey: req.body.requestkey }).session(session).lean();
    if (old) { if (old.fingerprint !== fingerprint) throw Error('This submission key was used for different data'); result = old; return; }
    if (await M.Request.exists({ colid: a.colid, ownerid, status: 'Pending' }).session(session)) throw Error('A profile request is already pending. Cancel it before submitting another');
    const changes = R.changesFor(owner, req.body.changes || {}, await policy(a.colid, owner.role, session));
    const documents = [], inputs = req.body.documents || [];
    if (!Array.isArray(inputs) || inputs.length > 100 || new Set(inputs.map(d => d.requirementid)).size !== inputs.length) throw Error('Invalid or duplicate documents');
    if (inputs.length && !/^Student$/i.test(owner.role)) throw Error('Staff profile editing does not accept documents');
    const requirements = /^Student$/i.test(owner.role) ? await M.Requirement.find({ colid: a.colid, academicyear: owner.academicyear, programcode: owner.programcode, semester: owner.semester }).session(session).lean() : [];
    const approved = await M.ApprovedDocument.find({ colid: a.colid, ownerid }).session(session).lean();
    for (const input of inputs) {
      const requirement = requirements.find(r => String(r._id) === input.requirementid);
      const asset = await M.Asset.findOne({ _id: validId(input.assetid), colid: a.colid, ownerid, requirementid: input.requirementid }).session(session).lean();
      if (!requirement || !asset) throw Error('Document does not belong to your current program and account');
      documents.push({ requirementid: String(requirement._id), document: requirement.document, assetid: String(asset._id) });
    }
    if (requirements.some(r => r.required && !documents.some(d => d.requirementid === String(r._id)) && !approved.some(d => d.requirementid === String(r._id)))) throw Error('Upload all mandatory program documents before submitting');
    if (!changes.length && !documents.length) throw Error('No changes to submit');
    const workflows = await M.Workflow.find({ colid: a.colid }).session(session).lean(), tracks = [];
    if (changes.length) tracks.push(R.selectWorkflow(workflows, owner, 'Profile'));
    if (documents.length) tracks.push(R.selectWorkflow(workflows, owner, 'Documents'));
    [result] = await M.Request.create([{ colid: a.colid, ownerid, ownername: owner.name, owneremail: owner.email, regno: owner.regno, role: owner.role, academicyear: owner.academicyear, program: owner.program, programcode: owner.programcode, semester: owner.semester, requestkey: req.body.requestkey, fingerprint, changes, documents, tracks, history: [{ action: 'Submitted', actor: a.email, date: new Date() }] }], { session });
  }); } finally { await session.endSession(); }
  res.json({ request: result });
}));
router.post('/cancel', wrap(async (req, res, a) => {
  await access(a, 'self'); const owner = await own(a);
  const row = await M.Request.findOneAndUpdate({ _id: validId(req.body.id), colid: a.colid, ownerid: String(owner._id), status: 'Pending' }, { $set: { status: 'Cancelled' }, $inc: { revision: 1 }, $push: { history: { action: 'Cancelled', actor: a.email, date: new Date() } } }, { new: true });
  if (!row) throw Error('Pending request not found'); res.json({ request: row });
}));
router.get('/reviews', wrap(async (req, res, a) => {
  await access(a, 'review');
  const rows = await M.Request.find({ colid: a.colid, 'tracks.levels.approverid': String(a._id) }).sort({ createdAt: -1 }).lean();
  res.json({ rows, actorid: String(a._id) });
}));
router.post('/review', wrap(async (req, res, a) => {
  await access(a, 'review'); const session = await mongoose.startSession(); let result;
  try { await session.withTransaction(async () => {
    const request = await M.Request.findOne({ _id: validId(req.body.id), colid: a.colid }).session(session).lean();
    if (!request || req.body.revision !== request.revision) throw Error('Request changed. Reload before reviewing');
    const decision = R.review(request, a, req.body.kind, req.body.action, req.body.comments);
    if (decision.status === 'Approved') {
      const owner = await User.findOne({ _id: request.ownerid, colid: a.colid }).session(session).lean();
      if (!owner || ['role', 'academicyear', 'programcode', 'semester'].some(k => R.text(owner[k]) !== R.text(request[k]))) throw Error('Applicant context changed. Reject or cancel this request and submit again');
      const fields = await policy(a.colid, owner.role, session), updates = {};
      for (const change of request.changes) {
        if (!fields.some(f => f.field === change.field && f.display && f.editable && !f.protected) || !R.equal(R.valueAt(owner, change.field), change.oldvalue)) throw Error(`Profile or preferences changed for ${change.field}; reject and resubmit`);
        updates[change.field] = change.newvalue;
      }
      {
        const guard = { _id: owner._id, colid: a.colid, role: owner.role, academicyear: owner.academicyear, programcode: owner.programcode, semester: owner.semester };
        for (const c of request.changes) guard[c.field] = c.oldvalue === null ? null : c.oldvalue;
        const write = await User.updateOne(guard, { ...(Object.keys(updates).length ? { $set: updates } : {}), $inc: { enrollmentprofilerevision: 1 } }, { session, runValidators: true });
        if (write.matchedCount !== 1) throw Error('Profile changed while approving. Reload and review');
      }
      for (const d of request.documents) await M.ApprovedDocument.updateOne({ colid: a.colid, ownerid: request.ownerid, requirementid: d.requirementid }, { $set: { ...d, requestid: String(request._id), academicyear: request.academicyear, programcode: request.programcode, semester: request.semester, approvedAt: new Date() } }, { upsert: true, session });
    }
    result = await M.Request.findOneAndUpdate({ _id: request._id, colid: a.colid, status: 'Pending', revision: request.revision }, { $set: { ...decision, ...(decision.status === 'Approved' ? { appliedAt: new Date() } : {}) }, $inc: { revision: 1 }, $push: { history: { action: req.body.action, kind: req.body.kind, comments: R.text(req.body.comments), actor: a.email, date: new Date() } } }, { new: true, session });
    if (!result) throw Error('Request changed while reviewing');
  }); } finally { await session.endSession(); }
  res.json({ request: result });
}));
module.exports = router;
