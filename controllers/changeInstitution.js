const router = require('express').Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../Models/user');
const Audit = mongoose.models.userinstitutionchangeaudit || mongoose.model('userinstitutionchangeaudit', new mongoose.Schema({ actor: String, actorid: String, targetuserid: String, email: String, oldcolid: Number, newcolid: Number, status: String }, { timestamps: true }));
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
router.use(async (req, res, next) => {
  try {
    const identity = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    const actor = await require('../services/linkedInstitutionSession').actor(identity);
    if (!actor || !/^(All|Sysadmin|Super\s*admin)$/i.test(actor.role)) return res.status(403).json({ message: 'Super administrator access required' });
    if (req.body.password !== 'Pablo1803') return res.status(403).json({ message: 'Incorrect access password' });
    req.actor = actor;
    next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
});
router.post('/search', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim();
    if (!email || !email.includes('@')) throw Error('Enter a valid email');
    const rows = await User.find({ email: new RegExp(`^${escape(email)}$`, 'i') }).select('name email role colid institution department regno').lean();
    res.json({ rows, targetcolid: req.actor.colid });
  } catch (err) { res.status(400).json({ message: err.message }); }
});
router.post('/move', async (req, res) => {
  let session;
  try {
    if (!mongoose.isValidObjectId(req.body.userid)) throw Error('Select a user');
    if (String(req.actor._id) === req.body.userid) throw Error('You cannot move your own logged-in account');
    await Audit.init();
    session = await mongoose.startSession();
    await session.withTransaction(async () => {
      const row = await User.findById(req.body.userid).session(session).lean();
      if (!row) throw Error('User no longer exists');
      if (Number(row.colid) !== Number(req.body.oldcolid)) throw Error('User institution changed. Search again');
      if (Number(row.colid) === Number(req.actor.colid)) throw Error('User already belongs to this colid');
      if (await User.exists({ colid: req.actor.colid, email: new RegExp(`^${escape(String(row.email))}$`, 'i'), _id: { $ne: row._id } }).session(session)) throw Error('This email already exists in the target colid');
      const result = await User.updateOne({ _id: row._id, colid: row.colid }, { $set: { colid: req.actor.colid } }, { session });
      if (!result.modifiedCount) throw Error('User changed. Search again');
      await Audit.create([{ actor: req.actor.email, actorid: String(req.actor._id), targetuserid: String(row._id), email: row.email, oldcolid: row.colid, newcolid: req.actor.colid, status: 'Completed' }], { session });
    });
    res.json({ message: 'User colid changed successfully' });
  } catch (err) { res.status(400).json({ message: err.message }); }
  finally { if (session) await session.endSession(); }
});
module.exports = router;
