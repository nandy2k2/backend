const express = require('express');
const multer = require('multer');
const AWS = require('aws-sdk');
const crypto = require('crypto');
const User = require('../Models/user');
const Awsconfig = require('../Models/awsconfig');
const Institution = require('../Models/insdetails');
const Regulation = require('../Models/regulationmasterds');
const Semester = require('../Models/semestermasterds');
const { fields, parseWorkbook, dateValue, text } = require('../services/studentUploadFormat1');
const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
const fail = message => Object.assign(new Error(message), { status: 400 });
const escape = value => text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const contextFields = ['academicyear', 'admissionyear', 'program', 'programcode', 'regulation', 'semester', 'section', 'department'];
function filteredQuery(req, excludedField) {
  const query = scope(req);
  let filters;
  try { filters = JSON.parse(req.query.filters || '[]'); } catch (_) { throw fail('Invalid filters'); }
  if (!Array.isArray(filters) || filters.length > 30) throw fail('Invalid filters');
  const allowed = [...Object.keys(fields), ...contextFields];
  const clauses = filters.filter(item => item && allowed.includes(item.field) && item.field !== excludedField && text(item.value)).map(item => ({ [item.field]: new RegExp(escape(item.value), 'i') }));
  if (clauses.length) query.$and = clauses;
  return query;
}
function scope(req) {
  const colid = Number(req.body?.colid ?? req.query.colid);
  if (!Number.isSafeInteger(colid) || colid <= 0) throw fail('A valid institution colid is required');
  if (req.user?.colid && Number(req.user.colid) !== colid) throw fail('Institution does not match the signed-in user');
  return { colid, role: 'Student' };
}
const run = handler => async (req, res) => { try { await handler(req, res); } catch (error) { res.status(error.status || (['ValidationError', 'CastError'].includes(error.name) || error.code === 11000 ? 400 : 500)).json({ message: error.message }); } };
router.get('/options', run(async (req, res) => {
  const { colid } = scope(req);
  const [regulations, semesters, sections, institution] = await Promise.all([
    Regulation.find({ colid, isactive: { $ne: 'No' } }).select('regulation').lean(),
    Semester.find({ colid, status: { $ne: 'Inactive' } }).select('semester').lean(),
    User.distinct('section', { colid, role: 'Student' }),
    Institution.findOne({ colid }).select('institutionname').lean()
  ]);
  const unique = values => [...new Set(values.map(text).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  res.json({ regulations: unique(regulations.map(row => row.regulation)), semesters: unique(semesters.map(row => row.semester)), sections: unique([...sections, ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']), institutionname: institution?.institutionname || '' });
}));
async function generatedEmail(colid, regno) {
  const institution = await Institution.findOne({ colid }).select('institutionname').lean();
  const domain = text(institution?.institutionname).toLowerCase().replace(/[^a-z0-9.-]/g, '').replace(/^[.-]+|[.-]+$/g, '');
  if (!domain) throw fail('Configure the institution name in Institution details before uploading new students');
  if (!/^[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+$/i.test(regno)) throw fail('Regno contains characters that cannot be used in an email');
  return `${regno}@${domain}`;
}
router.post('/preview', upload.single('file'), run(async (req, res) => {
  scope(req);
  if (!req.file || !/\.xlsx$/i.test(req.file.originalname)) throw fail('Select an .xlsx enrollment workbook');
  res.json(await parseWorkbook(req.file.buffer));
}));
router.get('/filter-options', run(async (req, res) => {
  const field = text(req.query.field);
  if (![...Object.keys(fields), ...contextFields].includes(field)) throw fail('Invalid filter field');
  const query = filteredQuery(req, field);
  query[field] = { $type: 'string', $ne: '', ...(text(req.query.search) ? { $regex: escape(req.query.search), $options: 'i' } : {}) };
  const rows = await User.aggregate([{ $match: query }, { $group: { _id: `$${field}` } }, { $sort: { _id: 1 } }, { $limit: 100 }]);
  res.json({ options: rows.map(row => row._id) });
}));
router.get('/', run(async (req, res) => {
  const query = filteredQuery(req);
  const page = Math.max(0, Number(req.query.page) || 0), limit = Math.min(500, Math.max(1, Number(req.query.limit) || 50));
  const [rows, total] = await Promise.all([User.find(query).select([...Object.keys(fields), ...contextFields].join(' ')).sort({ name: 1, _id: 1 }).skip(page * limit).limit(limit).lean(), User.countDocuments(query)]);
  res.json({ rows, total });
}));
async function uploadPhoto(colid, photo) {
  const buffer = Buffer.from(text(photo.base64), 'base64');
  const png = buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg = buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  if ((!png && !jpeg) || buffer.length > 8 * 1024 * 1024) throw fail('Photo must be a valid JPG/PNG up to 8 MB');
  const config = await Awsconfig.findOne({ colid, type: /^aws$/i, default: /^yes$/i }).lean();
  if (!config?.username || !config?.password || !config?.bucket || !config?.region) throw fail('Default AWS configuration is missing or incomplete');
  const s3 = new AWS.S3({ accessKeyId: config.username, secretAccessKey: config.password, region: config.region });
  const key = `${colid}/student-photos/${crypto.randomUUID()}.${png ? 'png' : 'jpg'}`;
  await s3.putObject({ Bucket: config.bucket, Key: key, Body: buffer, ContentType: png ? 'image/png' : 'image/jpeg' }).promise();
  return { url: `https://${config.bucket}.s3.${config.region}.amazonaws.com/${key}`, cleanup: () => s3.deleteObject({ Bucket: config.bucket, Key: key }).promise() };
}
router.post('/save', run(async (req, res) => {
  const query = scope(req), body = req.body;
  // Workbook IDs identify worksheet rows, never database students (including older clients).
  const studentId = body.studentId || (body.rowNumber === undefined ? body.id : undefined);
  const values = {};
  Object.keys(fields).filter(field => body[field] !== undefined).forEach(field => { values[field] = text(body[field]); });
  // Quota decides the fees, so it is saved only after Onboarding > Student upload has checked it with the quota list.
  if (!req.quotaChecked) delete values.quota;
  if (!values.name || !values.regno) throw fail('Name and Regno are required');
  if (body.dob !== undefined) values.dob = dateValue(values.dob);
  if (values.photo && !/^https?:\/\//i.test(values.photo)) throw fail('Photo link must be an http(s) URL');
  const matches = studentId ? [] : await User.find({ ...query, regno: values.regno }).limit(2);
  if (matches.length > 1) throw fail('Multiple student records have this Regno. Resolve duplicate Regno before uploading.');
  const existing = studentId ? await User.findOne({ ...query, _id: studentId }) : matches[0];
  if (body.createOnly && existing) throw fail('A student with this Regno already exists in this institution. Use Edit to update that student.');
  if (studentId && !existing) throw fail('Student was not found in this institution');
  if (await User.exists({ ...query, regno: values.regno, ...(existing ? { _id: { $ne: existing._id } } : {}) })) throw fail('Duplicate Regno in this institution');
  if (values.contact) values.phone = values.contact;
  if (!values.photo) delete values.photo;
  contextFields.forEach(field => { if (text(body.context?.[field])) values[field] = text(body.context[field]); });
  let student = existing;
  if (!student) {
    for (const field of ['academicyear', 'program', 'programcode', 'semester', 'section']) if (!values[field]) throw fail(`Select ${field} before importing new students`);
    if (!values.contact) throw fail('Contact Number is required for a new student');
    const password = text(body.defaultPassword);
    if (password.length < 8) throw fail('Enter an initial password of at least 8 characters for new students');
    const email = await generatedEmail(query.colid, values.regno);
    student = new User({ ...query, email, password, status: 1, admissionyear: values.admissionyear || values.academicyear, department: values.department || 'NA' });
  }
  // keepEmail (Onboarding > Student upload) leaves the login email of an existing student unchanged.
  if (existing && !body.keepEmail && (body.context || /@student\.invalid$/i.test(existing.email))) student.email = await generatedEmail(query.colid, values.regno);
  student.set(values);
  await student.validate();
  let photo;
  try {
    if (body.embeddedPhoto?.base64) { photo = await uploadPhoto(query.colid, body.embeddedPhoto); student.photo = photo.url; }
    await student.save();
  } catch (error) {
    if (photo) await photo.cleanup().catch(() => {});
    throw error;
  }
  res.json({ id: student._id, regno: student.regno, photo: student.photo, action: existing ? 'Updated' : 'Created', email: student.email });
}));
router.post('/delete', run(async (req, res) => {
  const query = scope(req), ids = req.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000) throw fail('Select 1 to 1,000 students');
  const result = await User.deleteMany({ ...query, _id: { $in: ids } });
  res.json({ deleted: result.deletedCount });
}));
router.use((error, req, res, next) => { res.status(400).json({ message: error.message }); });
module.exports = router;
