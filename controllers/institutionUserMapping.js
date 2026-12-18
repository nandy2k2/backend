const router = require('express').Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const Mapping = require('../Models/institutionusermappingds');
const Institution = require('../Models/academicmasterinstitutionds');
const User = require('../Models/user');
const page = '/institution-user-mapping';
const escape = value => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
router.use(async (req, res, next) => {
  try {
    const identity = jwt.verify((req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (identity.purpose) return res.sendStatus(401);
    const actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || /^Student$/i.test(actor.role)) return res.sendStatus(403);
    if (!/^(All|Sysadmin)$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path: page, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, page)) return res.sendStatus(403);
    if (await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: page })) return res.sendStatus(403);
    req.actor = actor; next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(400).json({ message: error.message }); } };
router.get('/options', wrap(async (req, res) => res.json({ institutions: await Institution.find({ colid: req.actor.colid }).select('institution institutioncode').sort({ institution: 1 }).lean() })));
router.get('/users', wrap(async (req, res) => {
  const search = String(req.query.search || '').trim().slice(0, 100);
  const filter = { colid: req.actor.colid };
  if (search) filter.$or = [{ name: new RegExp(escape(search), 'i') }, { email: new RegExp(escape(search), 'i') }];
  res.json({ data: await User.find(filter).select('name email role').sort({ name: 1, _id: 1 }).limit(100).lean() });
}));
router.get('/', wrap(async (req, res) => res.json({ data: await Mapping.find({ colid: req.actor.colid }).sort({ institution: 1, username: 1 }).lean() })));
router.post('/save', wrap(async (req, res) => {
  const { institutionid, userid, id } = req.body;
  if (![institutionid, userid, ...(id ? [id] : [])].every(mongoose.isValidObjectId)) throw Error('Select an institution and user');
  const colid = req.actor.colid;
  const [institution, user] = await Promise.all([
    Institution.findOne({ _id: institutionid, colid }).select('institution').lean(),
    User.findOne({ _id: userid, colid }).select('name email').lean()
  ]);
  if (!institution || !user?.email) throw Error('Select an institution and user from the current institution account');
  const values = { colid, institutionid, institution: institution.institution, userid, username: user.name || '', useremail: user.email, updatedby: req.actor.email };
  try {
    const data = await Mapping.findOneAndUpdate(id ? { _id: id, colid } : { colid, institutionid, userid }, { $set: values }, { new: true, upsert: !id, runValidators: true });
    if (!data) return res.status(404).json({ message: 'Mapping not found' });
    res.json({ success: true, data });
  } catch (error) { if (error.code === 11000) throw Error('This institution and user are already mapped'); throw error; }
}));
module.exports = router;
