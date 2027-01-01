// Adding and changing data and documents of the student profile (/api/v2/academic-coordinator-2/student-records).
const multer = require('multer'), R = require('../services/studentProfileRecords'), { fail } = require('../services/staffGuard');
const receive = multer({ storage: multer.memoryStorage(), limits: { fileSize: R.MAXSIZE, files: R.MAXFILES, fields: 3, fieldSize: 200000 } }).array('files', R.MAXFILES);
const SIZE = { LIMIT_FILE_SIZE: 'Each file must be 15 MB or smaller', LIMIT_FILE_COUNT: `Add at most ${R.MAXFILES} files at a time`, LIMIT_UNEXPECTED_FILE: `Add at most ${R.MAXFILES} files at a time` };
function attach(router, { oid }) {
  const run = fn => async (req, res) => { try { const r = await fn(req, req.actor, res); if (r !== undefined) res.json(r); } catch (e) { const dup = e.code === 11000; if (!e.status && !dup) console.error('Student profile records', e); if (!res.headersSent) res.status(e.status || (dup ? 409 : 500)).json({ message: dup ? 'This is already added' : e.status ? e.message : 'Something went wrong. Try again.', ...(e.errors ? { errors: e.errors } : {}) }); } };
  const ids = (b, ...names) => { for (const n of names) oid(b[n]); return b; }, body = req => (req.body && typeof req.body === 'object' ? req.body : {});
  const form = async (req, res) => { await new Promise((ok, no) => receive(req, res, e => (e ? no(fail(SIZE[e.code] || 'The files could not be read', 400, { files: SIZE[e.code] || 'The files could not be read' })) : ok()))); let b; try { b = JSON.parse(req.body?.details || ''); } catch { b = null; } if (!b || typeof b !== 'object' || Array.isArray(b)) throw fail('The details are missing'); ids(b, 'studentid'); if (b.id) oid(b.id); return b; };
  router.get('/student-records/forms', run(async () => R.forms()));
  router.get('/student-records/options/:id', run((req, a) => R.options(a, oid(req.params.id))));
  router.get('/student-records/details/:id', run((req, a) => R.details(a, oid(req.params.id))));
  router.post('/student-records/details', run((req, a) => R.saveDetails(a, ids(body(req), 'studentid'))));
  router.post('/student-records/ids', run((req, a) => R.saveIds(a, ids(body(req), 'studentid'))));
  router.post('/student-records/save', run(async (req, a, res) => { const b = await form(req, res); return R.save(a, b, req.files || []); }));
  router.post('/student-records/delete', run((req, a) => R.remove(a, ids(body(req), 'studentid', 'id'))));
  router.post('/student-records/files', run(async (req, a, res) => { const b = await form(req, res); if (b.recordid && typeof b.recordid !== 'string') throw fail('Invalid record'); return R.addFiles(a, b, req.files || []); }));
  router.post('/student-records/files/delete', run((req, a) => R.removeFile(a, oid(body(req).id))));
  router.get('/student-records/file/:id', run(async (req, a, res) => { const { f, data } = await R.openFile(a, oid(req.params.id)); res.set('Content-Type', f.mime || 'application/octet-stream'); res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.filename)}`); res.send(data); }));
  router.post('/student-records/upload/:kind/check', run((req, a) => R.uploadCheck(a, req.params.kind, body(req).rows)));
  router.post('/student-records/upload/:kind', run((req, a) => R.upload(a, req.params.kind, body(req).rows)));
}
module.exports = { attach };
