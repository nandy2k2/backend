const router = require('express').Router(), jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const Component = require('../Models/admissionentrancecomponentds'), Application = require('../Models/admissionapplicationdynamic'), Marks = require('../Models/admissionentrancemarksds');
const s = require('../services/admissionCompetitiveMarks');
const page = '/admission-competitive-exam-marks';
const wrap = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    let a;
    try {
      const claims = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
      if (claims.purpose) throw Error();
      a = await require('../services/linkedInstitutionSession').actor(claims);
      if (!a || /^Student$/i.test(a.role)) throw Error();
      const u = await require('../Models/user').findOne({ _id: a._id, colid: a.authenticationcolid || a.colid }).select('status isdisabled').lean();
      if (!u || u.status === 0 || /^yes$/i.test(u.isdisabled || '')) throw Error();
    } catch { return res.status(401).json({ message: 'Please log in with an authorized non-student account' }); }
    if (!/^Sysadmin$/i.test(a.role)) {
      const denied = await require('../Models/userPageExclusion').exists({ colid: a.colid, userid: a._id, role: a.role, denied: page });
      if (denied || (!/^All$/i.test(a.role) && !await require('../Models/menuaccessds').exists({ colid: a.colid, role: a.role, path: page, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(a, page))) return res.status(403).json({ message: 'Competitive exam marks access required' });
    }
    await fn(req, res, a);
  } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
};
async function component(a, body) {
  if (typeof body.assessmentid !== 'string' || !mongoose.isValidObjectId(body.assessmentid)) throw Error('Select an entrance assessment component');
  const row = await Component.findOne({ _id: body.assessmentid, colid: a.colid, academicyear: s.year(body.academicyear), status: /^Active$/i }).lean();
  if (!row) throw Error('Active assessment component not found in the selected academic year');
  if (!row.programcode || !Number.isFinite(row.maxmarks) || row.maxmarks < 0) throw Error('Configure a valid program code and maximum marks for this assessment');
  return row;
}
const applicantQuery = (a, c, b) => ({ $and: [s.appScope(a, c), ...s.filters(b.filters, s.applicantFields)] });
const select = 'academicyear name email phone applicationid applicationnumber programapplied programcode category gender formid applicationstatus enrollmentstatus paymentstatus country_form state_form district_form';
router.get('/options', wrap(async (req, res, a) => {
  const years = await Promise.all([Component.distinct('academicyear', { colid: a.colid }), Application.distinct('academicyear', { colid: a.colid }), require('../Models/currenyear').distinct('year', { colid: a.colid })]);
  const savedExams = await Marks.distinct('marks.competitiveexam', { colid: a.colid });
  res.json({ academicyears: [...new Set(years.flat().map(s.text).filter(Boolean))].sort().reverse(), exams: [...new Set([...s.exams, ...savedExams.map(s.text).filter(Boolean)])].sort(), assessmentFields: s.assessmentFields, applicantFields: s.applicantFields, headers: s.headers });
}));
router.post('/assessments', wrap(async (req, res, a) => {
  const rows = await Component.find({ $and: [{ colid: a.colid, academicyear: s.year(req.body.academicyear) }, ...s.filters(req.body.filters, s.assessmentFields)] }).sort({ programcode: 1, order: 1, component: 1 }).lean();
  res.json({ rows });
}));
router.post('/filter-options', wrap(async (req, res, a) => {
  const b = req.body, isApp = b.kind === 'applicant', fields = isApp ? s.applicantFields : s.assessmentFields;
  if (!fields.includes(b.field)) throw Error('Select a valid filter field');
  let q = { colid: a.colid, academicyear: s.year(b.academicyear) };
  if (isApp) q = s.appScope(a, await component(a, b));
  const clauses = [q];
  if (s.text(b.search)) clauses.push({ [b.field]: { $regex: s.text(b.search).slice(0, 150).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } });
  const rows = await (isApp ? Application : Component).aggregate([{ $match: { $and: clauses } }, { $group: { _id: '$' + b.field } }, { $match: { _id: { $type: 'string', $ne: '' } } }, { $sort: { _id: 1 } }, { $limit: 100 }]);
  res.json({ values: rows.map(r => r._id) });
}));
router.post('/applicants', wrap(async (req, res, a) => {
  const c = await component(a, req.body), scope = s.scope(a, c);
  const [apps, identities, records] = await Promise.all([
    Application.find(applicantQuery(a, c, req.body)).select(select).sort({ name: 1, _id: 1 }).lean(),
    Application.find(s.appScope(a, c)).select('applicationid').lean(),
    Marks.find(scope).lean()
  ]);
  const count = new Map(); identities.forEach(app => { const k = s.applicationKey(app); count.set(k, (count.get(k) || 0) + 1); });
  const map = new Map(records.map(r => [r.applicationid, r]));
  res.json({ assessment: c, rows: apps.map(app => { const item = map.get(s.applicationKey(app))?.marks?.find(m => m.componentid === String(c._id)); return { ...app, applicationrecordid: String(app._id), entranceapplicationid: s.applicationKey(app), marks: item?.marks ?? '', savedcompetitiveexam: item?.competitiveexam || '', saved: !!item, updatedby: item?.competitivemarksupdatedby || '', updatedat: item?.competitivemarksupdatedat, conflict: count.get(s.applicationKey(app)) > 1 }; }) });
}));
router.post('/save', wrap(async (req, res, a) => {
  const c = await component(a, req.body);
  const [apps, identities] = await Promise.all([Application.find(applicantQuery(a, c, req.body)).select(select).lean(), Application.find(s.appScope(a, c)).select('applicationid').lean()]);
  const { accepted, errors } = s.prepare(req.body.rows, apps, identities, c, req.body.competitiveexam);
  await Marks.init(); let saved = 0;
  for (let start = 0; start < accepted.length; start += 250) {
    const batch = accepted.slice(start, start + 250);
    try { const r = await Marks.bulkWrite(batch.map(row => s.operation(a, c, row)), { ordered: false }); saved += r.matchedCount + r.upsertedCount; }
    catch (e) {
      const r = e.result; saved += (r?.matchedCount || 0) + (r?.upsertedCount || 0);
      const failures = e.writeErrors || [];
      if (!failures.length) throw e;
      for (const f of failures) { const row = batch[f.index ?? f.err?.index]; errors.push({ row: row?.row || start + 2, identifier: String(row?.app?._id || ''), message: f.code === 11000 ? 'Record changed concurrently; reload and retry this row' : 'Unable to save this mark; reload and retry' }); }
    }
  }
  res.json({ saved, skipped: errors.length, errors, total: req.body.rows.length });
}));
router.post('/delete', wrap(async (req, res, a) => {
  const c = await component(a, req.body), ids = req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 20000 || ids.some(id => typeof id !== 'string' || !mongoose.isValidObjectId(id))) throw Error('Select valid applicants');
  const apps = await Application.find({ $and: [applicantQuery(a, c, req.body), { _id: { $in: ids } }] }).select('applicationid').lean();
  if (apps.length !== new Set(ids).size) throw Error('One or more applicants no longer match this selection');
  const identities = await Application.find(s.appScope(a, c)).select('applicationid').lean();
  const counts = new Map(); identities.forEach(app => { const key = s.applicationKey(app); counts.set(key, (counts.get(key) || 0) + 1); });
  if (apps.some(app => counts.get(s.applicationKey(app)) !== 1)) throw Error('Resolve duplicate Application IDs before deleting assessment marks');
  const query = { ...s.scope(a, c), applicationid: { $in: apps.map(s.applicationKey) }, 'marks.componentid': String(c._id) };
  const audit = require('../services/deleteAudit');
  const info = await audit.capture(Marks.collection.collection, 'softDelete:competitiveAssessmentMark', query);
  try { const result = await Marks.updateMany(query, s.removePipeline(c._id), { timestamps: false }); await audit.finish(info, result); res.json({ removed: result.modifiedCount }); }
  catch (e) { await audit.finish(info, {}, e); throw e; }
}));
module.exports = router;
