const router = require('express').Router();
const crypto = require('crypto'), multer = require('multer');
const Form = require('../Models/visitorpublicformds'), Visitor = require('../Models/visitormanagementds');
const User = require('../Models/user'), Institution = require('../Models/insdetails');
const v = require('../services/visitorPublic');
const paths = ['/visitor-public-forms'];
const activeHost = { role: { $not: /^Student$/i }, status: { $ne: 0 }, isdisabled: { $not: /^yes$/i } };
const wrap = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { await fn(req, res); }
  catch (e) { res.status(e.status || (e.code === 11000 ? 409 : 400)).json({ message: e.code === 11000 ? 'A submission already exists. Refresh your status link.' : e.message }); }
};
async function form(key) {
  if (!/^[a-f0-9]{64}$/.test(key || '')) throw Object.assign(Error('Visitor form not found or inactive'), { status: 404 });
  const row = await Form.findOne({ publickey: key, active: 'Yes' }).lean();
  if (!row) throw Object.assign(Error('Visitor form not found or inactive'), { status: 404 });
  return row;
}
const hostQuery = f => ({ colid: f.colid, ...activeHost, _id: { $in: f.hosts } });
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single('file');
async function storePhoto(req, colid) {
  await new Promise((resolve, reject) => upload(req, null, e => e ? reject(e) : resolve()));
  const f = req.file, b = f?.buffer;
  const jpg = f?.mimetype === 'image/jpeg' && b?.[0] === 255 && b?.[1] === 216 && b?.[2] === 255;
  const png = f?.mimetype === 'image/png' && b?.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  if (!jpg && !png) throw Error('Upload a JPG or PNG photo up to 5 MB');
  const c = await require('../Models/awsconfig').findOne({ colid, type: /^aws$/i, default: /^yes$/i }).lean();
  if (!c?.bucket || !c.region || !c.username || !c.password) throw Error('Configure default AWS storage for visitor photos');
  const key = `${colid}/visitor-photos/${crypto.randomUUID()}${png ? '.png' : '.jpg'}`;
  await new (require('aws-sdk').S3)({ region: c.region, accessKeyId: c.username, secretAccessKey: c.password }).putObject({ Bucket: c.bucket, Key: key, Body: b, ContentType: f.mimetype }).promise();
  return `https://${c.bucket}.s3.${c.region}.amazonaws.com/${key}`;
}
router.get('/forms', wrap(async (req, res) => {
  const a = await v.actor(req, paths);
  res.json({ rows: await Form.find({ colid: a.colid }).sort({ createdAt: -1 }).lean(), institution: v.institution(await Institution.findOne({ colid: a.colid }).sort({ _id: -1 }).lean()) });
}));
router.get('/hosts', wrap(async (req, res) => {
  const a = await v.actor(req, paths), q = v.text(req.query.search).slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const query = { colid: a.colid, ...activeHost };
  if (q) query.$or = ['name', 'email', 'department'].map(f => ({ [f]: new RegExp(q, 'i') }));
  if (req.query.ids) query._id = { $in: String(req.query.ids).split(',').filter(x => /^[a-f\d]{24}$/i.test(x)).slice(0, 500) };
  res.json({ rows: await User.find(query).select('name email department').sort({ name: 1 }).limit(500).lean() });
}));
router.post('/forms/save', wrap(async (req, res) => {
  const a = await v.actor(req, paths), b = req.body || {};
  if (b.id && (typeof b.id !== 'string' || !/^[a-f\d]{24}$/i.test(b.id))) throw Error('Select a valid form');
  if (!v.text(b.title) || b.title.length > 200 || v.text(b.instructions).length > 3000 || v.text(b.gate).length > 200 || !['Yes', 'No'].includes(b.active)) throw Error('Enter a title, valid active status and shorter instructions');
  const ids = [...new Set(Array.isArray(b.hosts) ? b.hosts : [])];
  if (!ids.length || ids.length > 500 || ids.some(id => !/^[a-f\d]{24}$/i.test(id))) throw Error('Select one or more target users');
  if (await User.countDocuments({ colid: a.colid, ...activeHost, _id: { $in: ids } }) !== ids.length) throw Error('Select active users from this institution');
  const changes = { title: v.text(b.title), instructions: v.text(b.instructions), gate: v.text(b.gate), active: b.active, hosts: ids, updatedby: a.email };
  const row = b.id ? await Form.findOneAndUpdate({ _id: b.id, colid: a.colid }, { $set: changes }, { new: true, runValidators: true }) : await Form.create({ ...changes, colid: a.colid, createdby: a.email, publickey: crypto.randomBytes(32).toString('hex') });
  if (!row) throw Error('Form not found');
  res.json({ row });
}));
router.post('/forms/delete', wrap(async (req, res) => {
  const a = await v.actor(req, paths), ids = req.body?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => !/^[a-f\d]{24}$/i.test(id))) throw Error('Select valid forms');
  res.json(await Form.deleteMany({ colid: a.colid, _id: { $in: ids } }));
}));
router.post('/photo', wrap(async (req, res) => {
  const a = await v.actor(req, ['/visitor-management']);
  res.json({ url: await storePhoto(req, a.colid) });
}));
router.get('/public/:key', wrap(async (req, res) => {
  v.limit(req, 'form-read', 200);
  const f = await form(req.params.key);
  res.json({ title: f.title, instructions: f.instructions, gate: f.gate,
    institution: v.institution(await Institution.findOne({ colid: f.colid }).sort({ _id: -1 }).lean()),
    hosts: await User.find(hostQuery(f)).select('name department').sort({ name: 1 }).lean(), challenge: v.challenge(f.publickey) });
}));
router.post('/public/:key/session', wrap(async (req, res) => {
  v.limit(req, 'captcha', 30); const f = await form(req.params.key);
  res.json({ session: v.authorize(f.publickey, req.body?.token, req.body?.answer) });
}));
router.post('/public/:key/photo', wrap(async (req, res) => {
  v.limit(req, 'photo', 15); const f = await form(req.params.key), s = v.formSession(req.get('x-visitor-session'), f.publickey);
  const url = await storePhoto(req, f.colid); res.json({ url, proof: v.photoProof(url, f.colid, s) });
}));
router.post('/public/:key/submit', wrap(async (req, res) => {
  v.limit(req, 'submit', 30); const f = await form(req.params.key), s = v.formSession(req.get('x-visitor-session'), f.publickey);
  const token = v.receiptToken(String(f._id), s.nonce), keyhash = v.hash(`${f._id}:${s.nonce}`);
  await Visitor.init();
  let row = await Visitor.findOne({ colid: f.colid, publicsubmissionkeyhash: keyhash });
  if (!row) {
    if (typeof req.body?.hostid !== 'string' || !/^[a-f\d]{24}$/i.test(req.body.hostid) || !f.hosts.some(id => String(id) === req.body.hostid)) throw Error('Select an available target user');
    const host = await User.findOne({ ...hostQuery(f), _id: req.body?.hostid }).select('name email department').lean();
    if (!host) throw Error('Select an available target user');
    const data = v.publicPayload(req.body || {}, f, host, s);
    let created = false;
    try { row = await Visitor.create({ ...data, gatepassno: `VGP-${f.colid}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`, publictokenhash: v.hash(token), publicsubmissionkeyhash: keyhash }); created = true; }
    catch (e) { if (e.code !== 11000) throw e; row = await Visitor.findOne({ colid: f.colid, publicsubmissionkeyhash: keyhash }); if (!row) throw e; }
    // A notification failure must not lose a successfully saved visitor request.
    if (created) await v.notify(row).catch(e => console.error('Visitor notification failed:', e.message));
  }
  res.json({ token, row: v.publicRecord(row) });
}));
router.get('/status/:token', wrap(async (req, res) => {
  v.limit(req, 'status', 300);
  if (!/^[a-f\d]{64}$/.test(req.params.token)) throw Object.assign(Error('Visitor record not found'), { status: 404 });
  const row = await Visitor.findOne({ publictokenhash: v.hash(req.params.token) }).lean();
  if (!row) throw Object.assign(Error('Visitor record not found'), { status: 404 });
  res.json({ row: v.publicRecord(row), institution: v.institution(await Institution.findOne({ colid: row.colid }).sort({ _id: -1 }).lean()) });
}));
module.exports = router;
