const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Batch = require('../Models/purchasenewsamplebatch'), L = require('../services/purchaseNewSampleData');
const models = Object.fromEntries(Object.entries({ Category: 'newbudgetcategoryds', Budget: 'newbudgetitemds', Store: 'purchasenewstoreds', Item: 'purchasenewitemmasterds', StoreUser: 'purchasenewstoreuserds', Officer: 'purchasenewcategoryofficerds', Vendor: 'purchasenewvendords', Indent: 'purchasenewindentds', Audit: 'purchasenewindentauditds', RFP: 'purchasenewrfpds', Assignment: 'purchasenewrfpvendords', Submission: 'purchasenewrfpsubmissionds', PO: 'purchasenewpurchaseorderds', Delivery: 'purchasenewdeliveryscheduleds', Invoice: 'purchasenewinvoiceds' }).map(([key, name]) => [key, require(`../Models/${name}`)]));
const attempts = new Map(); let ready;
models.Institution = require('../Models/academicmasterinstitutionds');
models.InventoryStore = require('../Models/storemasterds2');
models.Stock = require('../Models/storeitemds2');
router.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const identity = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (identity.purpose || identity.institutionDashboardId) return res.sendStatus(403);
    const actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || !/^(All|Sysadmin)$/i.test(actor.role)) return res.status(403).json({ message: 'Only All or Sysadmin can create or inspect sample purchase data and logins' });
    const account = await User.findOne({ _id: actor._id, colid: actor.authenticationcolid || actor.colid }).select('status isdisabled').lean();
    if (!account || account.status === 0 || /^yes$/i.test(account.isdisabled || '')) return res.sendStatus(403);
    if (!/^sysadmin$/i.test(actor.role) && await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: '/settings-dummy-purchase-new-data' })) return res.sendStatus(403);
    for (const source of [req.body, req.query]) if (source?.colid != null && Number(source.colid) !== Number(actor.colid)) return res.sendStatus(403);
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please sign in with an authorized account' }); }
});
function unlock(req) {
  const key = `${req.actor.colid}:${req.actor._id}`, now = Date.now();
  for (const [id, entry] of attempts) if (entry.until < now) attempts.delete(id);
  if (attempts.get(key)?.count >= 10) throw Error('Too many password attempts. Try again in 15 minutes');
  if (!require('../services/allRoleLogin').validPassword(req.body.password)) { const record = attempts.get(key) || { count: 0, until: now + 900000 }; record.count++; attempts.set(key, record); throw Error('Incorrect administrator confirmation password'); }
  attempts.delete(key);
}
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ message: e.message }); } };
async function selected(req) {
  if (!mongoose.isValidObjectId(req.params.id)) throw Error('Select a valid sample batch');
  const batch = await Batch.findOne({ _id: req.params.id, colid: req.actor.colid }).lean();
  if (!batch) throw Error('Sample batch not found in your institution'); return batch;
}
router.get('/options', wrap(async (req, res) => {
  const users = await User.find({ colid: req.actor.colid, role: { $not: /^Student$/i }, status: { $ne: 0 }, isdisabled: { $not: /^yes$/i } }).select('name email role department institution').sort({ name: 1 }).lean();
  res.json({ users, roles: L.ROLES, scenarios: L.SCENARIOS.map(([label]) => label), batches: await Batch.find({ colid: req.actor.colid }).select('label academicyear createdby createdAt prefix').sort({ createdAt: -1 }).lean() });
}));
router.post('/create', wrap(async (req, res) => {
  unlock(req);
  if (req.body.confirm !== true) throw Error('Confirm that real sample records will be added to this institution');
  const input = L.input(req.body), colid = req.actor.colid;
  if (!ready) ready = Batch.createIndexes().catch(e => { ready = null; throw e; }); await ready;
  const session = await mongoose.startSession(); let batchid;
  try { await session.withTransaction(async () => {
    const old = await Batch.findOne({ colid, createdby: req.actor.email, requestkey: input.requestkey }).session(session).lean();
    if (old) { if (old.fingerprint !== input.fingerprint) throw Error('Creation key already used for different selections. Start a new batch'); batchid = old._id; return; }
    const users = await User.find({ colid, _id: { $in: Object.values(input.actors) }, role: { $not: /^Student$/i }, status: { $ne: 0 }, isdisabled: { $not: /^yes$/i } }).select('name email role department institution').session(session).lean();
    const actors = Object.fromEntries(L.ROLES.map(key => { const user = users.find(u => String(u._id) === input.actors[key]); if (!user?.email || !user.role) throw Error(`Select an active existing user for ${key}`); return [key, user]; }));
    const [batch] = await Batch.create([{ colid, label: input.label, academicyear: input.academicyear, requestkey: input.requestkey, fingerprint: input.fingerprint, createdby: req.actor.email, actors }], { session });
    const data = await L.seed({ models, session, batch, actors, administrator: req.actor });
    await Batch.updateOne({ _id: batch._id, colid }, { $set: data }, { session }); batchid = batch._id;
  }); } catch (e) {
    if (e.code !== 11000) throw e;
    const old = await Batch.findOne({ colid, createdby: req.actor.email, requestkey: input.requestkey }).lean();
    if (!old || old.fingerprint !== input.fingerprint) throw e; batchid = old._id;
  } finally { await session.endSession(); }
  res.json({ id: String(batchid), message: 'Sample purchase batch created. No User records were created or changed.' });
}));
router.get('/:id', wrap(async (req, res) => {
  const batch = await selected(req), live = new Map();
  for (const [kind, Model] of Object.entries(models)) {
    const ids = batch.records.filter(r => r.kind === kind).map(r => r.id); if (!ids.length) continue;
    for (const row of await Model.find({ colid: req.actor.colid, _id: { $in: ids } }).select('-password').lean()) live.set(`${kind}:${row._id}`, row);
  }
  const records = batch.records.map(r => { const row = live.get(`${r.kind}:${r.id}`); return { ...r, status: row?.status || row?.active || (row ? r.status : 'Removed'), details: row || null }; });
  const scenarios = batch.scenarios.map(s => {
    const row = live.get(`${s.kind}:${s.id}`), level = row?.sampleworkflow?.[row.stage]?.find(l => l.level === row.currentlevel);
    const changed = row && row.status !== s.status;
    const next = { Indent: ['/purchasenewofficerworkbench', batch.actors.officer.email], RFP: ['/purchasenewapprovedrfps', batch.actors.officer.email], PO: ['/purchasenewapprovedpo', row?.vendorusername], Invoice: ['/purchasenewinvoicepayment', batch.actors.payer.email], Delivery: ['/purchasenewquality', batch.actors.quality.email] }[s.kind];
    return { ...s, details: row || null, status: row?.status || 'Removed', stage: row?.stage || s.stage, level: row?.currentlevel || 0, assigned: level?.approveremail || (row?.status === 'Paid' ? 'Completed' : changed ? next?.[1] || '' : s.assigned), route: !row ? '' : row.status === 'Rejected' ? '/settings-dummy-purchase-new-data' : level ? L.ROUTES[row.stage] : row.status === 'Paid' ? '/purchasenewinvoicestatus' : changed ? next?.[0] || s.route : s.route };
  });
  const actors = batch.actors;
  const ids = [...new Set(Object.values(actors).map(u => String(u._id)))];
  const menus = await require('../Models/menuaccessds').find({ colid: req.actor.colid, role: { $in: [...new Set(Object.values(actors).map(u => u.role))] }, access: 'Allow' }).select('role path').lean();
  const exclusions = await require('../Models/userPageExclusion').find({ colid: req.actor.colid, userid: { $in: ids } }).lean();
  const checks = [...batch.walkthrough.filter(step => actors[step.actor]).map(step => ({ user: actors[step.actor], path: step.path })), ...Object.entries(L.workflows(actors)).flatMap(([kind, levels]) => levels.map(level => ({ user: Object.values(actors).find(u => u.email === level.approveremail), path: L.ROUTES[kind] })))];
  const warnings = [...new Set(checks.flatMap(step => { const u = step.user; const denied = exclusions.some(x => String(x.userid) === String(u._id) && x.denied.includes(step.path)); return denied || (!/^(All|Sysadmin)$/i.test(u.role) && !menus.some(m => m.role === u.role && m.path === step.path)) ? [`${u.email}: check menu access for ${step.path}; the generator does not change role/page permissions.`] : []; }))];
  res.json({ ...batch, requestkey: undefined, fingerprint: undefined, records, scenarios, workflow: L.workflows(actors), warnings });
}));
router.post('/:id/credentials', wrap(async (req, res) => {
  unlock(req); const batch = await selected(req), ids = [...new Set(Object.values(batch.actors).map(u => String(u._id)))];
  const users = await User.find({ colid: req.actor.colid, _id: { $in: ids } }).select('name email role password status isdisabled lastlogin authenticator').lean();
  const credentials = Object.entries(batch.actors).map(([step, old]) => {
    const u = users.find(u => String(u._id) === String(old._id));
    const recoverable = typeof u?.password === 'string' && !/^\$(?:2[aby]|argon2)|^[a-f\d]{64,}$/i.test(u.password);
    return { step, name: u?.name || old.name, login: u?.email || old.email, role: u?.role || old.role, password: recoverable ? u.password : '', note: !u ? 'User removed' : !recoverable ? 'Password unavailable or hashed; use the existing password/reset process' : 'Existing password, unchanged. Existing MFA, expiry and All-role login rules still apply.' };
  });
  const vendors = await models.Vendor.find({ colid: req.actor.colid, _id: { $in: batch.vendorids } }).select('companyname username password').lean();
  for (const v of vendors) credentials.push({ step: 'vendor', name: v.companyname, login: v.username, password: v.password, role: 'Vendor portal', note: `Use /purchase-new-vendor-login and institution colid ${req.actor.colid}` });
  res.json({ credentials });
}));
module.exports = router;
