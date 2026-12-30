// Predesigned lead forms. Added to /api/v2/crm2-lead-forms/ready, behind the same staff check as lead forms, so colid always
// comes from the login. The public part has the same request limit and CAPTCHA as lead forms.
const crypto = require('node:crypto'), multer = require('multer');
const R = require('../services/crm2ReadyForms'), { addImage } = require('../services/applicationFormMail');
const origin = req => { const o = String(req.get?.('origin') || '').trim(); return /^https?:\/\/[^\s/]+$/i.test(o) ? o : ''; };
// The file is read only after the staff check.
const take = (req, res, field, fileSize, limit) => new Promise((done, stop) => { multer({ storage: multer.memoryStorage(), limits: { fileSize, files: 1 } }).single(field)(req, res, e => (e ? stop(Error(e.code === 'LIMIT_FILE_SIZE' ? `Choose a file of at most ${limit}` : 'The file could not be read')) : done(req.file))); });
module.exports = function register(router, auth, { limitPublic, Captcha }) {
  router.get('/ready/setup', auth(async (req, res, a) => res.json(await R.setup(a.colid))));
  router.post('/ready/save', auth(async (req, res, a) => res.json(await R.save(a, req.body, origin(req)))));
  router.post('/ready/delete', auth(async (req, res, a) => res.json(await R.remove(a, req.body?.id))));
  router.post('/ready/bulk', auth(async (req, res, a) => res.json(await R.bulk(a, req.body?.rows, origin(req)))));
  router.post('/ready/images', auth(async (req, res, a) => res.json(await addImage(a, await take(req, res, 'image', 1024 * 1024, '1 MB')))));
  router.post('/ready/files', auth(async (req, res, a) => res.json(await R.addFile(a, await take(req, res, 'file', R.FILEBYTES, '5 MB')))));
  router.post('/ready/preview', auth(async (req, res, a) => res.json(await R.preview(a.colid, req.body, origin(req)))));
  router.post('/ready/test', auth(async (req, res, a) => res.json(await R.test(a, req.body, origin(req)))));
  router.get('/ready/:id/responses', auth(async (req, res, a) => res.json(await R.responses(a.colid, req.params.id))));
  router.get('/ready/:id/emails', auth(async (req, res, a) => res.json(await R.emails(a.colid, req.params.id))));
  router.post('/ready/emails/resend', auth(async (req, res, a) => res.json(await R.resend(a, req.body?.id))));

  const open = fn => async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { const form = await R.openForm(req.params.key); if (!form) return res.status(404).json({ message: 'This form is not available' }); return await fn(req, res, form); }
    catch (e) { if (!e.status) console.error('Predesigned form:', e.message); return res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Please try again.', ...(e.errors ? { errors: e.errors } : {}) }); }
  };
  const captcha = async form => { const x = crypto.randomInt(10, 50), y = crypto.randomInt(1, 10), id = crypto.randomBytes(24).toString('hex'); await Captcha.create({ _id: id, formid: String(form._id), answer: String(x + y), expires: new Date(Date.now() + 15 * 60000) }); return { id, question: `${x} + ${y}` }; };
  router.get('/ready/public/:key', limitPublic, open(async (req, res, form) => res.json({ ...await R.view(form), captcha: await captcha(form) })));
  router.get('/ready/public/:key/captcha', limitPublic, open(async (req, res, form) => res.json(await captcha(form))));
  router.post('/ready/public/:key', limitPublic, open(async (req, res, form) => {
    // Field mistakes are shown first, so they never use up the CAPTCHA.
    await R.inputOf(form, req.body);
    const id = String(req.body?.captchaid || ''), row = await Captcha.findOneAndDelete({ _id: id, formid: String(form._id), expires: { $gt: new Date() } });
    if (!row || row.answer !== String(req.body?.captchaanswer ?? '').trim()) return res.status(400).json({ message: 'The answer to the sum is wrong or too old. Try the new one.', errors: { captcha: 'Try the new sum' } });
    return res.json(await R.submit(form, req.body));
  }));
};
