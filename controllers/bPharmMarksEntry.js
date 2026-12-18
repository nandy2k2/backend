const router = require('express').Router();
const mongoose = require('mongoose');
const Setup = require('../Models/bpharmassessmentds');
const Marks = require('../Models/bpharmassessmentmarksds');
const User = require('../Models/user');
const logic = require('../services/bPharmMarksEntry');
const handle = fn => async (req, res) => { try { await fn(req, res); } catch (error) { res.status(error.status || 400).json({ message: error.message }); } };
async function selected(req) {
  if (!mongoose.isValidObjectId(req.body.setupid)) throw Error('Select an assessment subcomponent');
  const setup = await Setup.findOne({ _id: req.body.setupid, colid: req.actor.colid }).lean();
  if (!setup) throw Error('Assessment setup not found in this institution');
  if (!Number.isSafeInteger(setup.noofquestions) || setup.noofquestions < 1 || !Number.isFinite(setup.subcomponenttotal) || setup.subcomponenttotal < 0) throw Error('Correct the question count and total in Assessment setup');
  return setup;
}
router.get('/options', handle(async (req, res) => res.json({ setups: await Setup.find({ colid: req.actor.colid }).select(logic.setupFields.join(' ')).sort({ academicyear: -1, regulation: 1, program: 1, semester: 1, course: 1, component: 1, subcomponent: 1 }).lean() })));
router.post('/load', handle(async (req, res) => {
  const setup = await selected(req), colid = req.actor.colid;
  const students = await User.find(logic.studentScope(setup, colid)).select('name email regno rollno').sort({ regno: 1, rollno: 1, name: 1, _id: 1 }).lean();
  const saved = await Marks.find({ colid, setupid: setup._id, studentid: { $in: students.map(row => row._id) } }).lean();
  const byStudent = new Map(saved.map(row => [String(row.studentid), row]));
  const rows = students.map(student => {
    const previous = byStudent.get(String(student._id));
    return { studentid: String(student._id), student: student.name || '', regno: student.regno || '', email: student.email || '', rollno: student.rollno || '', marks: logic.preloaded(previous, setup), revision: previous ? previous.revision ?? 0 : null };
  });
  res.json({ setup, setupToken: logic.tokenFor(setup), rows });
}));
router.post('/save', handle(async (req, res) => {
  const setup = await selected(req), colid = req.actor.colid;
  if (req.body.setupToken !== logic.tokenFor(setup)) { const error = Error('Assessment setup changed. Reload marks before saving.'); error.status = 409; throw error; }
  const input = req.body.rows;
  if (!Array.isArray(input) || !input.length || input.length > 200) throw Error('Save between 1 and 200 students per batch');
  const ids = input.filter(row => mongoose.isValidObjectId(row?.studentid)).map(row => row.studentid);
  const students = await User.find({ ...logic.studentScope(setup, colid), _id: { $in: ids } }).select('name email regno rollno').lean();
  const profiles = new Map(students.map(row => [String(row._id), row]));
  await Marks.init();
  const previous = await Marks.find({ colid, setupid: setup._id, studentid: { $in: ids } }).lean();
  const existing = new Map(previous.map(row => [String(row.studentid), row]));
  const errors = [], data = [], seen = new Set();
  for (const row of input) {
    try {
      const student = profiles.get(row?.studentid);
      if (!student) throw Error('Student does not match the selected academic year, regulation, program and semester');
      if (seen.has(row.studentid)) throw Error('Student repeated in the save request');
      seen.add(row.studentid);
      const old = existing.get(row.studentid), revision = old ? old.revision ?? 0 : null;
      if (row.revision !== revision) throw Error('Marks were changed by another user. Reload before saving this student.');
      if (old) logic.preloaded(old, setup);
      const entry = logic.marksFor(row.marks, setup);
      const payload = { ...Object.fromEntries(logic.setupFields.map(key => [key, setup[key]])), ...entry, colid, setupid: setup._id, studentid: student._id, student: student.name || '', regno: student.regno || '', email: student.email || '', rollno: student.rollno || '', user: req.actor.email };
      let nextRevision = 0;
      if (old) {
        const updated = await Marks.updateOne({ _id: old._id, colid, revision }, { $set: payload, $inc: { revision: 1 } }, { runValidators: true });
        if (!updated.matchedCount) throw Error('Marks changed during save. Reload before saving this student.');
        nextRevision = revision + 1;
      } else await Marks.create({ ...payload, revision: 0 });
      data.push({ studentid: row.studentid, ...entry, revision: nextRevision });
    } catch (error) { errors.push({ studentid: row?.studentid || '', message: error.code === 11000 ? 'Marks already exist. Reload before saving this student.' : error.message }); }
  }
  res.json({ saved: data.length, errors, data });
}));
module.exports = router;
