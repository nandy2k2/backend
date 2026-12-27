// Admission officer dashboard (/api/v2/crm2-admission-office). Staff login with page access to
// /crm2-admission-office-dashboard (All / Sysadmin always); everything is scoped to the user's colid.
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../Models/user');
const { Lead } = require('../Models/crm2ds');
const office = require('../services/crm2AdmissionOffice');
const awards = require('../services/feeAwards');
const { canOpen } = require('../services/crm2PageAccess');

const PAGES = ['/crm2-admission-office-dashboard'];
const NOT_STAFF = /^(Student|Agent|Publisher)$/i;
const text = v => String(v ?? '').trim();
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const oid = v => { if (!mongoose.isValidObjectId(v)) throw fail('Invalid lead'); return new mongoose.Types.ObjectId(String(v)); };

const router = express.Router();
const wrap = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = text(req.get('authorization') || req.body?.token || req.query.token).replace(/^Bearer\s+/i, '');
    const identity = jwt.verify(token, process.env.JWT_SECRET);
    const actor = await User.findOne({ colid: Number(identity.colid), email: text(identity.user || identity.email).toLowerCase(), role: { $not: NOT_STAFF } }).select('_id role colid email name').lean();
    if (!actor) throw fail('Authorized staff login required', 401);
    if (!(await canOpen(actor, PAGES))) throw fail('You do not have access to the Admission officer dashboard. Ask an admin to grant /crm2-admission-office-dashboard in Menu access.', 403);
    req.actor = actor; req.colid = actor.colid;
    await fn(req, res);
  } catch (e) {
    const status = e.name === 'JsonWebTokenError' || e.name === 'TokenExpiredError' ? 401 : e.status || 400;
    res.status(status).json({ success: false, message: e.message, ...(e.code && typeof e.code === 'string' ? { code: e.code } : {}), ...(e.email ? { email: e.email } : {}) });
  }
};

router.get('/dashboard', wrap(async (req, res) => {
  res.json({ success: true, ...(await office.dashboard(req.colid, { academicyear: text(req.query.academicyear) })) });
}));
router.get('/lead/:id', wrap(async (req, res) => {
  res.json({ success: true, ...(await office.details(req.colid, oid(req.params.id))) });
}));
router.post('/lead/:id/verify-profile', wrap(async (req, res) => {
  const profile = await office.setProfileVerified(req.colid, oid(req.params.id), { verified: req.body?.verified !== false, remarks: req.body?.remarks }, req.actor);
  res.json({ success: true, profile, message: profile.verified ? 'Profile verified' : 'Profile verification removed' });
}));
// Preview of the automatic registration number for a program (prefix defaults to program code + year).
router.get('/regno/next', wrap(async (req, res) => {
  const prefix = text(req.query.prefix) || office.defaultPrefix(req.query.programcode, req.query.academicyear);
  res.json({ success: true, prefix, regno: await office.nextRegno(req.colid, prefix) });
}));
// Scholarships and concessions this lead would get as a new student.
router.get('/lead/:id/awards', wrap(async (req, res) => {
  const lead = await Lead.findOne({ _id: oid(req.params.id), colid: req.colid }).select('category feecategory gender').lean(); if (!lead) throw fail('Lead not found', 404);
  res.json({ success: true, data: await awards.forNew(req.colid, lead, { academicyear: req.query.academicyear, programcode: req.query.programcode, semester: text(req.query.semester) || '1' }) });
}));
router.post('/lead/:id/admit', wrap(async (req, res) => {
  const result = await office.admit(req.colid, oid(req.params.id), req.body || {}, req.actor);
  result.awards = await awards.giveNew(req.actor, req.colid, result, req.body?.awards);
  res.json({ success: true, data: result, message: `${result.name} admitted as ${result.regno}` });
}));
// Admits several ready leads with automatic registration numbers. Leads that cannot be admitted (email already used,
// not ready) are reported one by one and left for the officer to open.
router.post('/admit-bulk', wrap(async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).slice(0, 200);
  if (!ids.length) throw fail('Select the leads to admit');
  const results = [];
  for (const id of ids) {
    try {
      const data = await office.admit(req.colid, oid(id), { regnomode: 'auto', prefix: req.body.prefix, semester: req.body.semester, section: req.body.section }, req.actor);
      data.awards = await awards.giveNew(req.actor, req.colid, data, req.body.awards === 'all' ? 'all' : []);
      results.push({ id, ok: true, data });
    } catch (e) {
      const lead = mongoose.isValidObjectId(id) ? await Lead.findOne({ _id: id, colid: req.colid }).select('name email').lean() : null;
      results.push({ id, ok: false, name: lead?.name || '', email: lead?.email || '', code: typeof e.code === 'string' ? e.code : '', message: e.message });
    }
  }
  const done = results.filter(r => r.ok).length;
  res.json({ success: true, results, admitted: done, failed: results.length - done, message: `${done} of ${results.length} admitted` });
}));

module.exports = router;
