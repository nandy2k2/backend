// CRM 2 form setup (/api/v2/crm2-form-setup): admission forms for CRM 2 applications, built in the drag-and-drop form
// builder on CRM 2 Admin Dashboard 2, with validation criteria and assignment to academic years and programs.
// Same records as Dynamic admission form and CRM 2 Program form mapping. Staff login, colid from the token; needs page
// access to CRM 2 Admin Dashboard 2, Dynamic admission form or Program form mapping (All / Sysadmin always).
const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const Form = require('../Models/admissiondynamicform');
const Field = require('../Models/admissionformfield');
const Criteria = require('../Models/admissionvalidationcriteria');
const Application = require('../Models/admissionapplicationdynamic');
const { FormMapping } = require('../Models/crm2configurationds');
const FormDocument = require('../Models/admissionformdocument');
const documentRules = require('../utils/admissionDocuments');
const admissionYears = require('../utils/admissionYears');
const formPrograms = require('../utils/admissionFormPrograms');
const setup = require('../services/crm2FormSetup');
const formAi = require('../services/admissionFormAi');
const formMail = require('../services/applicationFormMail');
const applicationNumber = require('../services/applicationNumber');
const pdfColours = require('../services/applicationPdfColours');
const { canOpen } = require('../services/crm2PageAccess');

const PAGES = ['/crm2-admin-dashboard-2', '/dynamic-admission-form', '/crm2-program-form-mapping'];
const NOT_STAFF = /^(Student|Agent|Publisher)$/i;
const { text, fail } = setup;
const router = express.Router();

const guard = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = text(req.get('authorization') || req.body?.token || req.query.token).replace(/^Bearer\s+/i, '');
    const identity = jwt.verify(token, process.env.JWT_SECRET);
    const actor = await User.findOne({ colid: Number(identity.colid), email: text(identity.user || identity.email).toLowerCase(), role: { $not: NOT_STAFF } }).select('_id role colid email name').lean();
    if (!actor) throw fail('Authorized staff login required', 401);
    if (!await canOpen(actor, PAGES)) throw fail('You do not have access to form setup. Ask an admin to grant /crm2-admin-dashboard-2 or /dynamic-admission-form in Menu access.', 403);
    req.actor = actor; req.colid = actor.colid;
    await fn(req, res);
  } catch (e) {
    const status = e.name === 'JsonWebTokenError' || e.name === 'TokenExpiredError' ? 401 : e.status || (e.code === 11000 ? 409 : 400);
    res.status(status).json({ success: false, message: e.code === 11000 ? 'A form with this ID already exists' : e.message, ...(e.errors && !e._message ? { errors: e.errors } : {}) });
  }
};
// Fields taken out of a form go to the end, so they never disturb the order of its pages and sections.
const REMOVED_ORDER = 1000000;
// The default form also owns old fields saved without a form id.
const formFilter = formid => (formid === 'default' ? { $or: [{ formid }, { formid: { $exists: false } }] } : { formid });
const formOf = async (colid, formid) => { const f = await Form.findOne({ colid, formid }).lean(); if (!f) throw fail('Form not found', 404); return f; };

router.get('/forms', guard(async (req, res) => {
  const colid = req.colid;
  const [forms, fieldStats, criteria, mappings, documentStats] = await Promise.all([
    Form.find({ colid }).sort({ title: 1 }).lean(),
    Field.aggregate([{ $match: { colid, isactive: 'Yes' } }, { $group: { _id: { $ifNull: ['$formid', 'default'] }, fields: { $sum: 1 }, required: { $sum: { $cond: [{ $eq: ['$isrequired', 'Yes'] }, 1, 0] } }, pages: { $addToSet: '$page' } } }]),
    Criteria.find({ colid }).select('formid mandatorycriteria validationcriteria ai').lean(),
    FormMapping.find({ colid }).select('formid academicyear programcode').lean(),
    FormDocument.aggregate([{ $match: { colid, status: 'Active' } }, { $group: { _id: '$formid', documents: { $sum: 1 } } }])
  ]);
  const emails = await formMail.states(colid);
  const documents = new Map(documentStats.map(d => [d._id, d.documents])), { rows, summary } = setup.summarise(forms, fieldStats, criteria, mappings);
  res.json({ success: true, rows: rows.map(r => ({ ...r, documents: documents.get(r.formid) || 0, emails: emails.has(r.formid) ? emails.get(r.formid) : null })), summary, types: setup.TYPES });
}));

router.get('/forms/:formid', guard(async (req, res) => {
  const colid = req.colid, form = await formOf(colid, text(req.params.formid));
  const [fields, criteria, mappings, documents] = await Promise.all([
    Field.find({ colid, ...formFilter(form.formid) }).sort({ order: 1, createdAt: 1, label: 1 }).lean(),
    Criteria.findOne({ colid, formid: form.formid }).lean(),
    FormMapping.find({ colid, formid: form.formid }).sort({ academicyear: -1, program: 1 }).lean(),
    FormDocument.find({ colid, formid: form.formid }).sort({ displayorder: 1, documentname: 1 }).lean()
  ]);
  res.json({ success: true, form, fields: fields.map(f => ({ ...f, _id: String(f._id) })), criteria: { mandatorycriteria: criteria?.mandatorycriteria || '', validationcriteria: criteria?.validationcriteria || '', ai: criteria?.ai?.provider ? criteria.ai : null }, mappings, documents: documents.map(d => ({ ...d, _id: String(d._id) })) });
}));

// What applicants see on the first step when the form offers only its linked programs.
router.get('/forms/:formid/linked-programs', guard(async (req, res) => { const form = await formOf(req.colid, text(req.params.formid)); res.json({ success: true, rows: await formPrograms.linkedPrograms(req.colid, form.formid) }); }));

// Create or update a form with all its fields (in builder order) and its validation criteria.
router.post('/forms/save', guard(async (req, res) => {
  const colid = req.colid, body = req.body || {}, input = body.form || {};
  const title = text(input.title);
  if (!title) throw fail('Enter the form title');
  if (title.length > 200) throw fail('Form title is too long');
  const fields = setup.normaliseFields(body.fields), criteria = setup.normaliseCriteria(body.criteria), documents = documentRules.normaliseDocuments(body.documents), choice = await formAi.cleanChoice(body.criteria?.ai, colid);
  const meta = { title, level: text(input.level), description: text(input.description).slice(0, 2000), isactive: input.isactive === 'No' ? 'No' : 'Yes', user: req.actor.email };
  // Left out by an older screen: the saved years stay as they are.
  if (input.academicyears !== undefined) Object.assign(meta, admissionYears.cleanYears(input.academicyears, input.defaultacademicyear, (await Program.distinct('year', { colid })).map(text)));
  if (input.programchoice !== undefined) meta.programchoice = formPrograms.cleanChoice(input.programchoice);
  let form;
  if (text(input.formid)) {
    form = await Form.findOneAndUpdate({ colid, formid: text(input.formid) }, { $set: meta }, { new: true }).lean();
    if (!form) throw fail('Form not found', 404);
  } else {
    const formid = setup.cleanFormId(text(input.newformid) || title);
    if (await Form.exists({ colid, formid })) throw fail(`A form with the ID "${formid}" already exists. Change the title or form ID.`, 409);
    form = (await Form.create({ colid, formid, ...meta })).toObject();
  }
  const filter = formFilter(form.formid);
  const existing = await Field.find({ colid, ...filter }).select('fieldname').lean();
  const keep = new Set(fields.map(f => f.fieldname));
  await Field.bulkWrite(fields.map(f => ({ updateOne: { filter: { colid, fieldname: f.fieldname, ...filter }, update: { $set: { ...f, formid: form.formid, colid } }, upsert: true } })), { ordered: false });
  // Fields taken out of the builder are switched off, not deleted: submitted applications still refer to them.
  const removed = existing.filter(f => !keep.has(f.fieldname)).map(f => f.fieldname);
  if (removed.length) await Field.updateMany({ colid, ...filter, fieldname: { $in: removed } }, { $set: { isactive: 'No', order: REMOVED_ORDER } });
  await Criteria.findOneAndUpdate({ colid, formid: form.formid }, { $set: { formname: form.title, ...criteria, user: req.actor.email, ...(choice ? { ai: choice } : {}) }, ...(choice === null ? { $unset: { ai: 1 } } : {}) }, { upsert: true });
  if (documents) await documentRules.saveDocuments(FormDocument, { colid, form, user: req.actor.email }, documents, body.removeddocuments);
  await FormMapping.updateMany({ colid, formid: form.formid }, { $set: { formtitle: form.title } });
  res.json({ success: true, message: `${form.title} saved · ${fields.filter(f => f.isactive === 'Yes').length} active fields`, formid: form.formid, removed });
}));

// A separate form with the same fields, documents, criteria and AI choice. Program assignments and applications stay
// with the original. An ID left over from an older form is refused, so the copy never picks up its records.
const taken = async (colid, formid) => (await Promise.all([Form, Field, Criteria, FormDocument, FormMapping, Application].map(M => M.exists({ colid, formid })))).some(Boolean);
router.post('/forms/:formid/duplicate', guard(async (req, res) => {
  const colid = req.colid, source = await formOf(colid, text(req.params.formid)), body = req.body || {}, title = text(body.title);
  if (!title) throw fail('Enter a title for the new form');
  if (title.length > 200) throw fail('Form title is too long');
  if ((await Form.find({ colid }).select('title').lean()).some(f => text(f.title).toLowerCase() === title.toLowerCase())) throw fail(`Another form is already named "${title}"`, 409);
  const asked = text(body.newformid), base = setup.cleanFormId(asked || title).slice(0, 100);
  let formid = base;
  if (asked && await taken(colid, formid)) throw fail(`The form ID "${formid}" is already used. Type a different one.`, 409);
  for (let n = 2; !asked && await taken(colid, formid); n += 1) { if (n > 200) throw fail('Type a form ID for the new form'); formid = `${base}_${n}`; }
  const [fields, documents, criteria] = await Promise.all([Field.find({ colid, ...formFilter(source.formid) }).sort({ order: 1, createdAt: 1, label: 1 }).lean(), FormDocument.find({ colid, formid: source.formid }).lean(), Criteria.findOne({ colid, formid: source.formid }).lean()]);
  if (!fields.length) throw fail('This form has no fields to copy');
  const user = req.actor.email, fresh = ({ _id, __v, createdAt, updatedAt, ...row }) => ({ ...row, colid, formid });
  const form = await Form.create({ colid, formid, title, level: body.level === undefined ? source.level : text(body.level), description: source.description, academicyears: source.academicyears, defaultacademicyear: source.defaultacademicyear, programchoice: formPrograms.choiceOf(source), isactive: body.active === true ? 'Yes' : 'No', user });
  try {
    await Field.insertMany(fields.map((f, i) => ({ ...fresh(f), order: (i + 1) * 10 })));
    if (documents.length) await FormDocument.insertMany(documents.map(d => ({ ...fresh(d), formname: title, user })));
    const { provider, keyid, model } = criteria?.ai || {};
    if (criteria) await Criteria.create({ colid, formid, formname: title, mandatorycriteria: criteria.mandatorycriteria, validationcriteria: criteria.validationcriteria, user, ...(provider ? { ai: { provider, keyid, model } } : {}) });
    await formMail.copy(colid, source.formid, formid, user);
  } catch (e) { // never leave half a copy
    await Promise.all([Field, FormDocument, Criteria].map(M => M.deleteMany({ colid, formid }))); await Form.deleteOne({ _id: form._id });
    throw e;
  }
  res.json({ success: true, message: `${title} created from ${source.title}${formPrograms.choiceOf(source) === 'Linked' ? '. It shows only linked programs, so assign programs to it.' : ''}`, formid });
}));

// Application number format of the institution, used by every application form.
router.get('/application-number', guard(async (req, res) => res.json({ success: true, data: await applicationNumber.read(req.colid) })));
router.post('/application-number', guard(async (req, res) => res.json({ success: true, message: 'Application number settings saved', data: await applicationNumber.save(req.actor, req.body) })));

// Colours of the filled form PDF and the fee receipt PDF that go with the emails of every form.
router.get('/pdf-colours', guard(async (req, res) => res.json({ success: true, data: await pdfColours.read(req.colid) })));
router.post('/pdf-colours', guard(async (req, res) => res.json({ success: true, message: 'Form and receipt design saved', data: await pdfColours.save(req.actor, req.body) })));
router.post('/pdf-colours/preview', guard(async (req, res) => res.json({ success: true, data: await pdfColours.preview(req.colid, req.body) })));

// Automatic emails of a form: registration, submission, application fee, provisional admission fee and entrance test fee.
router.get('/forms/:formid/emails', guard(async (req, res) => res.json({ success: true, data: await formMail.read(req.colid, text(req.params.formid)) })));
router.post('/forms/:formid/emails', guard(async (req, res) => res.json({ success: true, message: 'Email setup saved', data: await formMail.save(req.actor, text(req.params.formid), req.body, `${/https/i.test(req.get('x-forwarded-proto') || req.protocol) ? 'https' : 'http'}://${req.get('host')}`) })));
router.get('/forms/:formid/emails/targets', guard(async (req, res) => res.json({ success: true, data: await formMail.targets(req.colid, text(req.params.formid)) })));
router.post('/forms/:formid/emails/apply', guard(async (req, res) => { const data = await formMail.applyTo(req.actor, text(req.params.formid), req.body); res.json({ success: true, message: `${data.emails} email${data.emails === 1 ? '' : 's'} applied to ${data.forms} form${data.forms === 1 ? '' : 's'}`, data }); }));
router.post('/forms/:formid/emails/:event/preview', guard(async (req, res) => res.json({ success: true, data: await formMail.preview(req.colid, text(req.params.formid), req.params.event, req.body) })));
router.post('/forms/:formid/emails/:event/test', guard(async (req, res) => res.json({ success: true, data: await formMail.test(req.actor, text(req.params.formid), req.params.event, req.body) })));
// Images for the email editor, and how many emails were sent and opened (all forms, or one with ?formid=).
const upload = require('multer')({ storage: require('multer').memoryStorage(), limits: { fileSize: 1024 * 1024, files: 1 } }).single('image');
router.post('/email-images', (req, res, next) => upload(req, res, e => (e ? res.status(400).json({ success: false, message: e.code === 'LIMIT_FILE_SIZE' ? 'Choose an image of at most 1 MB' : 'The image could not be read' }) : next())), guard(async (req, res) => res.json({ success: true, data: await formMail.addImage(req.actor, req.file) })));
router.get('/email-analytics', guard(async (req, res) => res.json({ success: true, data: await formMail.analytics(req.colid, req.query) })));
router.get('/forms/:formid/email-log', guard(async (req, res) => { const form = await formOf(req.colid, text(req.params.formid)); res.json({ success: true, ...await formMail.log(req.colid, form.formid) }); }));
router.post('/forms/:formid/email-log/:id/resend', guard(async (req, res) => { const form = await formOf(req.colid, text(req.params.formid)); res.json({ success: true, data: await formMail.resend(req.actor, form.formid, req.params.id) }); }));

router.post('/forms/:formid/status', guard(async (req, res) => {
  const form = await Form.findOneAndUpdate({ colid: req.colid, formid: text(req.params.formid) }, { $set: { isactive: req.body?.active ? 'Yes' : 'No', user: req.actor.email } }, { new: true }).lean();
  if (!form) throw fail('Form not found', 404);
  res.json({ success: true, message: `${form.title} is now ${form.isactive === 'Yes' ? 'active' : 'inactive'}` });
}));

router.get('/programs', guard(async (req, res) => {
  const rows = await Program.find({ colid: req.colid }).select('year program programcode').lean();
  const years = [...new Set(rows.map(r => text(r.year)).filter(Boolean))].sort().reverse();
  const programs = new Map();
  for (const r of rows) { const code = text(r.programcode); if (code && !programs.has(code)) programs.set(code, { programcode: code, program: text(r.program) || code, years: [] }); if (code) programs.get(code).years.push(text(r.year)); }
  res.json({ success: true, years, programs: [...programs.values()].sort((a, b) => a.program.localeCompare(b.program)) });
}));

// Preview (dry run) or assign the form to every chosen academic year × program offered that year.
router.post('/forms/:formid/assign', guard(async (req, res) => {
  const colid = req.colid, form = await formOf(colid, text(req.params.formid));
  const years = req.body?.academicyears, codes = req.body?.programcodes;
  const [programs, existing] = await Promise.all([
    Program.find({ colid, year: { $in: (years || []).map(text) }, programcode: { $in: (codes || []).map(text) } }).select('year program programcode').lean(),
    FormMapping.find({ colid, academicyear: { $in: (years || []).map(text) }, programcode: { $in: (codes || []).map(text) } }).select('academicyear programcode formid formtitle').lean()
  ]);
  const plan = setup.assignmentPlan(years, codes, programs, existing, form.formid);
  if (req.body?.preview) return res.json({ success: true, preview: true, ...plan });
  if (!plan.create.length) return res.json({ success: true, message: 'Nothing new to assign', ...plan, created: 0 });
  const result = await FormMapping.bulkWrite(plan.create.map(p => ({ updateOne: { filter: { colid, academicyear: p.academicyear, programcode: p.programcode, formid: form.formid }, update: { $setOnInsert: { ...p, colid, formid: form.formid, formtitle: form.title, user: req.actor.email } }, upsert: true } })), { ordered: false });
  res.json({ success: true, message: `${form.title} assigned to ${result.upsertedCount} program-year${result.upsertedCount === 1 ? '' : 's'}`, created: result.upsertedCount, ...plan });
}));

router.post('/forms/:formid/unassign', guard(async (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 2000 || ids.some(id => !mongoose.isValidObjectId(id))) throw fail('Select assignments to remove');
  const result = await FormMapping.deleteMany({ colid: req.colid, formid: text(req.params.formid), _id: { $in: ids } });
  res.json({ success: true, message: `${result.deletedCount} assignment${result.deletedCount === 1 ? '' : 's'} removed`, removed: result.deletedCount });
}));

module.exports = router;
