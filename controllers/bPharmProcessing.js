const router = require('express').Router();
const mongoose = require('mongoose');
const Setup = require('../Models/bpharmassessmentds');
const Marks = require('../Models/bpharmassessmentmarksds');
const User = require('../Models/user');
const Result = require('../Models/bpharmassessmentresultds');
const { setupFields } = require('../services/bPharmMarksEntry');
const { calculate, scopeKey } = require('../services/bPharmProcessing');
const { fieldsByView, validateScope, report } = require('../services/bPharmProcessingReport');
const handle = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(400).json({ message: error.message }); } };
async function source(scope, actor, targets) {
  const query = { colid: actor.colid, ...(scope.academicyear === '__all__' ? {} : { academicyear: scope.academicyear }) };
  let studentids;
  if (targets?.some(row => row.coursemapid || row.studentid)) {
    if (targets.some(row => !mongoose.isValidObjectId(row.coursemapid) || !mongoose.isValidObjectId(row.studentid))) throw Error('Invalid course or student in processing targets');
    query.coursemapid = { $in: [...new Set(targets.map(row => row.coursemapid))] };
    studentids = [...new Set(targets.map(row => row.studentid))];
  }
  const markQuery = { ...query, ...(studentids ? { studentid: { $in: studentids } } : {}) };
  const [setups, marks, results] = await Promise.all([
    Setup.find(query).select([...setupFields, 'coursetype'].join(' ')).lean(), Marks.find(markQuery).lean(), Result.find(markQuery).lean()
  ]);
  const academic = new Map([...setups, ...marks].map(row => [scopeKey(row), Object.fromEntries(['academicyear', 'regulation', 'programcode', 'semester'].map(field => [field, row[field]]))]));
  const ids = [...new Set(marks.map(row => String(row.studentid)))];
  const clauses = [...academic.values(), ...(ids.length ? [{ _id: { $in: ids } }] : [])];
  const students = clauses.length ? await User.find({ colid: actor.colid, role: /^Student$/i, $or: clauses, ...(studentids ? { _id: { $in: studentids } } : {}) }).select('name email regno rollno academicyear regulation programcode semester').lean() : [];
  return calculate(setups, marks, students, results);
}
router.get('/options', handle(async (req, res) => {
  const fields = ['academicyear', 'regulation', 'program', 'programcode', 'semester', 'course', 'coursecode', 'coursetype', 'component', 'subcomponent'];
  const [setups, marks] = await Promise.all([Setup.find({ colid: req.actor.colid }).select(fields.join(' ')).lean(), Marks.find({ colid: req.actor.colid }).select(fields.join(' ')).lean()]);
  const all = [...setups, ...marks], options = Object.fromEntries(fields.map(field => [field, [...new Set(all.map(row => row[field]).filter(Boolean))].sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }))]));
  res.json({ fieldsByView, options, years: options.academicyear.slice().reverse() });
}));
router.post('/load', handle(async (req, res) => {
  const scope = validateScope(req.body), groups = await source(scope, req.actor);
  res.json({ ...report(groups, scope), scope: { view: scope.view, academicyear: scope.academicyear, filters: (req.body.filters || []).map(({ field, operator, value }) => ({ field, operator, value })) } });
}));
router.post('/detail', handle(async (req, res) => {
  const scope = validateScope(req.body);
  if (typeof req.body.key !== 'string') throw Error('Select a result');
  const group = (await source(scope, req.actor)).find(row => row.key === req.body.key);
  if (!group) throw Error('Result no longer exists. Reload the report.');
  res.json({ data: group });
}));
router.post('/process', handle(async (req, res) => {
  const scope = validateScope(req.body);
  if (!Array.isArray(req.body.targets) || !req.body.targets.length || req.body.targets.length > 200 || req.body.targets.some(row => typeof row.key !== 'string' || typeof row.fingerprint !== 'string')) throw Error('Select between 1 and 200 course results per batch');
  const groups = await source(scope, req.actor, req.body.targets), allowed = new Set(report(groups, scope).rows.map(row => row.groupkey)), byKey = new Map(groups.map(row => [row.key, row]));
  await Result.init();
  const errors = [], seen = new Set(); let processed = 0;
  for (const target of req.body.targets) {
    try {
      if (seen.has(target.key)) continue; seen.add(target.key);
      const group = byKey.get(target.key);
      if (!group || !allowed.has(target.key)) throw Error('Result does not match the current filters');
      if (group.fingerprint !== target.fingerprint) throw Error('Question marks, student details or setup changed. Reload before processing.');
      const { key, processingstatus, processedat, processedby, ...data } = group;
      const payload = { ...data, colid: req.actor.colid, processedat: new Date(), processedby: req.actor.email };
      await Result.findOneAndUpdate({ colid: req.actor.colid, coursemapid: group.coursemapid, studentid: group.studentid }, { $set: payload }, { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true });
      processed++;
    } catch (error) { errors.push({ key: target.key, message: error.message }); }
  }
  res.json({ processed, errors });
}));
module.exports = router;
module.exports.testing = { source };
