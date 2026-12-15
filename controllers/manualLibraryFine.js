const router = require('express').Router(), jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), logic = require('../services/manualLibraryFine');
const path = '/fees-library-fine';
let ready;
router.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const identity = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (identity.purpose) return res.sendStatus(403);
    const actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || /^student$/i.test(actor.role) || identity.institutionDashboardId) return res.sendStatus(403);
    const account = await User.findOne({ _id: actor._id, colid: actor.authenticationcolid || actor.colid }).select('status isdisabled').lean();
    if (!account || account.status === 0 || /^yes$/i.test(account.isdisabled || '')) return res.sendStatus(403);
    if (!/^sysadmin$/i.test(actor.role)) {
      if (await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path })) return res.sendStatus(403);
      if (!/^all$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, path)) return res.sendStatus(403);
    }
    for (const source of [req.body, req.query]) if (source?.colid != null && Number(source.colid) !== Number(actor.colid)) return res.sendStatus(403);
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please sign in with an authorized account' }); }
});
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ message: e.message }); } };
const projection = 'name regno academicyear admissionyear institution program programcode semester regulation email';
router.get('/student', wrap(async (req, res) => {
  const regno = typeof req.query.regno === 'string' ? req.query.regno.trim() : '';
  if (!regno || regno.length > 250) throw Error('Enter a valid enrollment number');
  const rows = await User.find({ colid: req.actor.colid, role: /^Student$/i, regno }).select(projection).limit(2).lean();
  if (!rows.length) throw Error('No student found for this enrollment number in your institution');
  if (rows.length > 1) throw Error('Multiple students have this enrollment number. Resolve the duplicate in User master before adding a fine');
  res.json({ student: rows[0], dueDate: logic.dates().yesterday });
}));
router.post('/save', wrap(async (req, res) => {
  const b = req.body;
  if (!mongoose.isValidObjectId(b.studentid) || typeof b.regno !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(b.requestkey || '')) throw Error('Load a student before saving');
  const student = await User.findOne({ _id: b.studentid, colid: req.actor.colid, role: /^Student$/i, regno: b.regno }).select(projection).lean();
  if (!student) throw Error('Student details changed. Load the student again');
  const key = `${req.actor._id}-${b.requestkey}`, row = logic.payload(student, req.actor, b.amount, key);
  if (!ready) ready = Ledger.collection.createIndex({ colid: 1, libraryfinekey: 1 }, { unique: true, partialFilterExpression: { libraryfinekey: { $type: 'string' } } }).catch(e => { ready = null; throw e; });
  await ready;
  let saved;
  try { saved = await Ledger.findOneAndUpdate({ colid: req.actor.colid, libraryfinekey: key }, { $setOnInsert: row }, { upsert: true, new: true, runValidators: true }).lean(); }
  catch (e) { if (e.code !== 11000) throw e; saved = await Ledger.findOne({ colid: req.actor.colid, libraryfinekey: key }).lean(); }
  if (!saved || saved.regno !== row.regno || saved.amount !== row.amount) throw Error('This submission was already used for different details. Start a new fine');
  res.json({ ledgerid: String(saved._id), amount: saved.amount, dueDate: logic.dates(saved.duedate).day, feeid: saved.feeid, message: 'Library fine added to student ledger' });
}));
module.exports = router;
