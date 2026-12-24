// University setup > Program master new, mounted at /api/v2/program-master-new. The same programs and checks as Program
// master, but always for academic year 2026-27: the year is set here and never read from the request.
const express = require('express'), { guard, exact, fail, oid, uniq } = require('../services/staffGuard'), PAGE = '/program-master-new', YEAR = '2026-27';
const router = express.Router();
router.use(guard(() => [PAGE]));
router.use((req, res, next) => {
  if (!/^\/setup\/(programs(\/(save|delete|change|upload-check|upload))?|staff)$/.test(req.path)) return res.status(404).json({ message: 'Not found' });
  if (req.method === 'POST') { const b = req.body = { ...(req.body || {}) }; delete b.year; if (/save$/.test(req.path)) b.year = YEAR; if (Array.isArray(b.rows)) b.rows = b.rows.map(r => (r && typeof r === 'object' ? { ...r, year: YEAR } : r)); }
  next();
});
const run = fn => async (req, res) => { try { await fn(req, res, req.actor); } catch (e) { res.status(e.status || 400).json({ message: e.code === 11000 ? 'This record already exists' : e.message, ...e.extra }); } };
require('./coordinatorSetup').attach(router, { run, exact, oid, uniq, fail: (m, status, extra) => Object.assign(fail(m, status), { extra }) }, { page: PAGE, year: YEAR });
module.exports = Object.assign(router, { PAGE, YEAR });
