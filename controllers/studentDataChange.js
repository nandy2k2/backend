// Repair and maintainance > Student data change, mounted at /api/v2/student-data-change. colid and the user come from the login token.
const router = require('express').Router(), { rowsOf, run, guard } = require('../services/staffGuard'), D = require('../services/studentDataChange');
const withRows = b => ({ ...b, rows: rowsOf(b?.rows) });
router.use(guard(() => ['/student-data-change']));
router.get('/options', run((req, a) => D.options(a)));
router.get('/history', run((req, a) => D.history(a)));
router.post('/student', run((req, a) => D.one(a, req.body?.email)));
router.post('/download', run((req, a) => D.download(a, req.body || {})));
router.post('/check', run(async (req, a) => ({ rows: (await D.check(a, withRows(req.body))).list.map(D.view) })));
router.post('/save', run((req, a) => D.save(a, withRows(req.body))));
router.post('/retry', run((req, a) => D.retry(a, req.body?.batch)));
router.post('/result', run((req, a) => D.result(a, req.body || {})));
router.post('/records', run((req, a) => D.records(a, req.body || {})));
module.exports = router;
