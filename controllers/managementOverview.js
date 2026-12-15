const router = require('express').Router(), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Program = require('../Models/mprograms'), Ledger = require('../Models/ledgerstud');
const R = require('../services/managementOverview');
const PAGE = '/management-overview-dashboard';
router.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose) return res.sendStatus(403);
    const actor = await require('../services/linkedInstitutionSession').actor(token);
    if (!actor || /^student$/i.test(actor.role)) return res.sendStatus(403);
    const active = await User.findOne({ _id: actor._id, colid: actor.authenticationcolid || actor.colid }).select('status isdisabled').lean();
    if (!active || active.status === 0 || /^yes$/i.test(active.isdisabled || '')) return res.sendStatus(403);
    if (req.query.colid != null && Number(req.query.colid) !== Number(actor.colid)) return res.sendStatus(403);
    if (!/^sysadmin$/i.test(actor.role)) {
      if (await require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: PAGE })) return res.sendStatus(403);
      if (!/^all$/i.test(actor.role) && !await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path: PAGE, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(actor, PAGE)) return res.sendStatus(403);
    }
    req.scope = { colid: actor.colid };
    if (token.institutionDashboardId) {
      const institution = await require('../Models/academicmasterinstitutionds').findOne({ _id: token.institutionDashboardId, colid: actor.colid }).select('institution').lean();
      if (!institution) return res.sendStatus(403);
      req.scope.institution = institution.institution;
    }
    next();
  } catch { res.status(401).json({ message: 'Please sign in with an authorized account' }); }
});
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ message: e.message }); } };
router.get('/options', wrap(async (req, res) => {
  const [users, programs, fees] = await Promise.all([User.find(req.scope).select('academicyear institution programcode semester').lean(), Program.find(req.scope).select('year institution program programcode').lean(), Ledger.find(req.scope).select('academicyear institution programcode semester').lean()]);
  const unique = list => [...new Set(list.filter(v => v != null && String(v).trim()).map(String))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  res.json({ years: unique([...users.map(u => u.academicyear), ...programs.map(p => p.year), ...fees.map(f => f.academicyear)]), institutions: unique([...users, ...programs, ...fees].map(r => r.institution)), programs: [...new Map(programs.filter(p => p.programcode).map(p => [p.programcode, { code: p.programcode, label: `${p.program || p.programcode} (${p.programcode})` }])).values()], semesters: unique([...users, ...fees].map(r => r.semester)) });
}));
router.get('/report', wrap(async (req, res) => {
  const filters = {};
  for (const key of ['academicyear', 'institution', 'programcode', 'semester', 'asof']) if (req.query[key] != null) { if (typeof req.query[key] !== 'string' || req.query[key].length > 250) throw Error('Invalid filter'); filters[key] = req.query[key]; }
  if (req.scope.institution) filters.institution = req.scope.institution;
  const [users, programs, ledger] = await Promise.all([
    User.find(req.scope).select('name email regno role institution department program programcode academicyear semester status').lean(),
    Program.find(req.scope).select('year program programcode institution department semestertype noofsemesters').lean(),
    Ledger.find({ ...req.scope, ...(filters.academicyear ? { academicyear: filters.academicyear } : {}), ...(filters.programcode ? { programcode: filters.programcode } : {}), ...(filters.semester ? { semester: filters.semester } : {}) }).select('student regno academicyear institution program programcode semester feecategory feeitem amount paid concession balance duedate feeid feetransferretired').lean()
  ]);
  res.json(R.report({ users, programs, ledger }, filters));
}));
module.exports = router;
