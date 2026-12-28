// Exam forms of one exam, for the Exam forms popup of both exam coordinator dashboards.
// Mounted on the dashboard router, so login, page access and program assignment are already checked.
const Form = require('../Models/conductexamformds'), Submission = require('../Models/conductexamformsubmissionds');
const { text, same, exact, design, matchExam } = require('../services/examFormDesign'), Archive = require('../services/examFormArchive');
const fail = (message, status = 400, errors) => { throw Object.assign(Error(message), { status, errors }); };

module.exports = (router, { examScope, oid }) => {
  const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(e.status || 400).json({ message: e.message, ...(e.errors ? { errors: e.errors } : {}) }); } };
  const scopeOf = async req => {
    const { a, exam, filter } = await examScope(req);
    return { a, exam, program: { colid: filter.colid, programcode: filter.programcode }, own: { colid: filter.colid, academicyear: filter.academicyear, programcode: filter.programcode, examcode: exam.examcode } };
  };
  const usedBy = (colid, formid) => Submission.exists({ colid, formid });
  const nameTaken = (own, formname, id) => Form.exists({ ...own, formname: exact(formname), ...(id ? { _id: { $ne: id } } : {}) });

  router.get('/forms', wrap(async (req, res) => {
    const { a, exam, program, own } = await scopeOf(req);
    const [forms, others, counts, submissions, archived] = await Promise.all([
      Form.find(own).sort({ status: 1, formname: 1 }).lean(),
      Form.find({ ...program, $or: [{ examcode: { $ne: exam.examcode } }, { academicyear: { $ne: own.academicyear } }] }).sort({ academicyear: -1, formname: 1 }).limit(200).lean(),
      Submission.aggregate([{ $match: { colid: own.colid, programcode: own.programcode } }, { $group: { _id: { formid: '$formid', status: '$status' }, n: { $sum: 1 } } }]),
      Submission.countDocuments(own), Archive.count(own)
    ]);
    const total = (formid, status) => counts.filter(c => c._id.formid === formid && (!status || c._id.status === status)).reduce((n, c) => n + c.n, 0);
    res.json({
      assignment: a, exam, totals: { submissions, archived },
      forms: forms.map(f => ({ ...f, submissions: total(f.formid), submitted: total(f.formid, 'Submitted'), outdated: !same(f.exam, exam.exam) })),
      others: others.map(f => ({ ...f, linkable: !text(f.examcode) && f.academicyear === own.academicyear && (f.examtype || 'Regular') === exam.type, submissions: total(f.formid) }))
    });
  }));

  router.post('/forms', wrap(async (req, res) => {
    const { a, exam, own } = await scopeOf(req), id = req.body.id ? oid(req.body.id) : '';
    const existing = id ? await Form.findOne({ ...own, _id: id }).lean() : null;
    if (id && !existing) fail('This form was not found for the selected exam', 404);
    if (existing && text(req.body.updatedAt) !== new Date(existing.updatedAt).toISOString()) fail('Someone else changed this form after you opened it. Close it and open it again.', 409);
    const { value, errors } = design(req.body.form, { existing, used: Boolean(existing && await usedBy(own.colid, existing.formid)) });
    if (!errors.formname && await nameTaken(own, value.formname, id)) errors.formname = 'This exam already has a form with this name';
    if (Object.keys(errors).length) fail(errors.form || 'Correct the highlighted items', 400, errors);
    const doc = { ...value, ...own, exam: exam.exam, program: a.program, examtype: exam.type, user: req.actor.email };
    let row;
    if (existing) {
      row = await Form.findOneAndUpdate({ ...own, _id: id, updatedAt: existing.updatedAt }, { $set: doc }, { new: true, runValidators: true }).lean();
      if (!row) fail('Someone else changed this form after you opened it. Close it and open it again.', 409);
    } else row = (await Form.create({ ...doc, formid: `EXAMFORM-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` })).toObject();
    res.json({ message: existing ? 'Form updated' : 'Form created', form: row });
  }));

  // Older forms have no exam. Linking sets it; the same call refreshes a form whose exam was renamed later.
  router.post('/forms/link', wrap(async (req, res) => {
    const { exam, own } = await scopeOf(req), _id = oid(req.body.id);
    const row = await Form.findOne({ _id, colid: own.colid, programcode: own.programcode, academicyear: own.academicyear }).lean();
    if (!row) fail('This form was not found for this program and academic year', 404);
    if (text(row.examcode) && row.examcode !== exam.examcode) fail('This form already belongs to another exam. Use Copy instead.', 409);
    if ((row.examtype || 'Regular') !== exam.type) fail(`This is a ${row.examtype} form, but the exam is ${exam.type}. Use Copy instead.`);
    if (await nameTaken(own, row.formname, _id)) fail('This exam already has a form with this name. Rename one of them first.', 409);
    const done = await Form.updateOne({ _id, colid: own.colid, examcode: { $in: [null, '', exam.examcode] } }, { $set: { exam: exam.exam, examcode: exam.examcode, user: req.actor.email } });
    if (!done.matchedCount) fail('This form was linked to another exam just now', 409);
    res.json({ message: `${row.formname} is linked to ${exam.exam}` });
  }));

  router.post('/forms/delete', wrap(async (req, res) => {
    const { own } = await scopeOf(req), row = await Form.findOne({ ...own, _id: oid(req.body.id) }).lean();
    if (!row) fail('This form was not found for the selected exam', 404);
    if (await usedBy(own.colid, row.formid)) fail('Students have already used this form, so it cannot be deleted. Make it Inactive instead.', 409);
    await Form.deleteOne({ ...own, _id: row._id });
    res.json({ message: `${row.formname} deleted` });
  }));

  router.get('/forms/submissions', wrap(async (req, res) => {
    const { exam, own } = await scopeOf(req), rows = await Submission.find(own).sort({ createdAt: -1 }).limit(5000).lean();
    const forms = await Form.find({ colid: own.colid, formid: { $in: [...new Set(rows.map(r => r.formid))] } }).select('formid tabs').lean();
    const labels = Object.fromEntries(forms.map(f => [f.formid, Object.fromEntries((f.tabs || []).flatMap(t => (t.fields || []).map(x => [x.fieldname, x.label])))]));
    res.json({ exam, rows, labels });
  }));
  // Deleting takes back the exam fee and the exam roll entries too, and keeps a copy in the archive. check shows what would happen.
  router.post('/forms/submissions/check', wrap(async (req, res) => { const { own } = await scopeOf(req); res.json(await Archive.check(own, req.body.ids)); }));
  router.post('/forms/submissions/delete', wrap(async (req, res) => { const { own } = await scopeOf(req); res.json(await Archive.remove(own, req.body.ids, { reason: req.body.reason, actor: req.actor })); }));
  router.get('/forms/submissions/archived', wrap(async (req, res) => { const { exam, own } = await scopeOf(req); res.json({ exam, rows: await Archive.list(own) }); }));
};
module.exports.matchExam = matchExam;
