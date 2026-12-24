// Saves one application: from the public form, by staff or from Excel. The same checks run for all three.
const { Form, Candidate, File, Counter } = require('../Models/recruitdashds'), R = require('./recruitRules'), files = require('./examFileStore'), mailer = require('./recruitMail');
const { fail, text } = R;
function bodyOf(req) { let b; try { b = JSON.parse(req.body?.data || '{}'); } catch { throw fail('Reload the page and try again'); } return b && typeof b === 'object' ? b : {}; }
async function duplicate(job, v) { const old = await Candidate.findOne({ colid: job.colid, jobid: String(job._id), $or: [{ email: v.email }, { phone: v.phone }] }).select('email').lean(); if (old) { const f = old.email === v.email ? 'email' : 'phone', m = `An application with this ${f === 'email' ? 'email' : 'mobile number'} is already received for this job`; throw fail(m, 409, { errors: { [f]: m } }); } }
async function store(job, form, v, docs, { by, source }) {
  await Candidate.init(); await duplicate(job, v); const colid = job.colid, n = (await Counter.findOneAndUpdate({ _id: `app:${colid}` }, { $inc: { n: 1 } }, { upsert: true, new: true }).lean()).n, appno = `APP${R.today().slice(0, 4)}-${String(n).padStart(5, '0')}`;
  const c = new Candidate({ colid, jobid: String(job._id), appno, name: v.name, email: v.email, phone: v.phone, answers: v.answers, flags: v.flags, source, ugc: R.ugcScore(job.ugc, form, v.answers), history: [{ at: new Date(), by, action: 'Applied', note: source }] }), saved = [];
  try {
    for (const d of docs) { const f = await File.create({ colid, candidateid: String(c._id), token: R.token(), isphoto: /^photo/i.test(d.name), filename: d.filename, mime: d.mime, size: d.size, ...await files.put(colid, { data: d.buffer, mime: d.mime }) }); saved.push(f); c.files.push({ name: d.name, fileid: String(f._id), filename: d.filename, mime: d.mime, size: d.size }); }
    await c.save(); return c.toObject();
  } catch (e) { for (const f of saved) { await files.remove(f).catch(() => {}); await File.deleteOne({ _id: f._id }); } if (e.code === 11000) await duplicate(job, v); throw e; }
}
async function apply(job, body, uploads, { by, staff = false }) {
  const form = job.formid ? await Form.findOne({ _id: job.formid, colid: job.colid }).lean() : null; if (!form) throw fail('This job has no application form yet');
  const names = Array.isArray(body.documents) ? body.documents.map(text) : [], a = R.cleanApplication(form, body), d = R.cleanFiles(form, (uploads || []).map(f => ({ name: names[Number(f.fieldname.replace(/^doc/, ''))], originalname: f.originalname, buffer: f.buffer })), { required: !staff });
  const errors = { ...a.errors, ...Object.fromEntries(Object.entries(d.errors).map(([k, m]) => [`doc:${k}`, m])) }; if (Object.keys(errors).length) throw fail('Correct the fields marked in red', 400, { errors });
  const c = await store(job, form, a.value, d.value, { by, source: staff ? 'Added by staff' : 'Online' });
  if (!staff && (await mailer.settingOf(job.colid)).acknowledge) { const ins = await mailer.institutionOf(job.colid); await mailer.send(job.colid, [{ kind: 'Application received', candidateid: String(c._id), jobid: String(job._id), to: c.email, name: c.name, subject: `Application received: ${job.title}`, heading: 'We received your application', body: `Dear ${c.name},\n\nThank you for applying to ${ins.name}. We will write to this email about the next steps.`, rows: [['Application number', c.appno], ['Job', job.title], ['Department', job.department]] }]).catch(e => console.error('Recruitment email failed', e.message)); }
  return { _id: String(c._id), appno: c.appno, message: staff ? `${c.name} added` : 'Your application is received' };
}
module.exports = { bodyOf, store, apply };
