const router = require('express').Router(), jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const service = require('../services/purchase2OpenPoReport');
const PO = require('../Models/storepoorderds2');
const page = '/purchase2-open-po-report';
const wrap = fn => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    let a;
    try {
      const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
      if (token.purpose) throw Error();
      a = await require('../services/linkedInstitutionSession').actor(token);
      if (!a || /^Student$/i.test(a.role)) throw Error();
      const user = await require('../Models/user').findOne({ _id: a._id, colid: a.authenticationcolid || a.colid }).select('status isdisabled').lean();
      if (!user || user.status === 0 || /^yes$/i.test(user.isdisabled || '')) throw Error();
    } catch { return res.status(401).json({ message: 'Please log in with an authorized staff account' }); }
    if (!/^Sysadmin$/i.test(a.role)) {
      const excluded = await require('../Models/userPageExclusion').exists({ colid: a.colid, userid: a._id, role: a.role, denied: page });
      if (excluded || (!/^All$/i.test(a.role) && !await require('../Models/menuaccessds').exists({ colid: a.colid, role: a.role, path: page, access: 'Allow' }) && !await require('../services/additionalAccess').hasPage(a, page))) return res.status(403).json({ message: 'Open PO report access required' });
    }
    await fn(req, res, a);
  } catch (e) { res.status(e.status || 400).json({ message: e.message }); }
};
async function load(colid, pos) {
  const ids = [...new Set(pos.map(p => p.poid).filter(Boolean))], scope = { colid }, linked = { colid, poid: { $in: ids } };
  const [items, stores, institutions, institution, users, vendors, qcs, legacyQcs, grns, grnItems, approvals] = await Promise.all([
    require('../Models/storepoitemsds2').find(linked).lean(), require('../Models/storemasterds2').find(scope).lean(),
    require('../Models/academicmasterinstitutionds').find(scope).select('institution').lean(), require('../Models/insdetails').findOne(scope).sort({ _id: -1 }).lean(),
    require('../Models/user').find({ ...scope, role: { $not: /^Student$/i } }).select('name email').lean(), require('../Models/vendords2').find(scope).select('vendorname name').lean(),
    require('../Models/storequalitycheckds2').find(linked).lean(), require('../Models/qualitycheckds2').find(linked).lean(), require('../Models/grnds2').find(linked).lean(), require('../Models/grnitemsds2').find(linked).lean(),
    require('../Models/storepoapprovalds2').find({ colid, poid: { $in: [...ids, ...pos.map(p => String(p._id))] } }).lean()
  ]);
  const qcItems = qcs.length ? await require('../Models/storequalitycheckitemsds2').find({ colid, qcno: { $in: qcs.map(q => q.qcno).filter(Boolean) } }).lean() : [];
  return { pos, items, stores, institutions, institution: institution || {}, users, vendors, qcs, qcItems, legacyQcs, grns, grnItems, approvals };
}
router.post('/search', wrap(async (req, res, a) => {
  const pos = await PO.find({ colid: a.colid }).sort({ createdAt: -1, _id: -1 }).lean();
  const data = await load(a.colid, pos.filter(service.approved));
  data.pos = pos;
  res.json(service.report(data, req.body || {}));
}));
router.get('/:id', wrap(async (req, res, a) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Select a valid PO' });
  const header = await PO.findOne({ colid: a.colid, _id: req.params.id }).lean();
  if (!header) return res.status(404).json({ message: 'PO not found in this institution' });
  const data = await load(a.colid, [header]);
  // Check duplicate PO numbers against the whole institution, not only this header.
  if (header.poid) data.pos = await PO.find({ colid: a.colid, poid: header.poid }).lean();
  const detail = service.evaluate(header, data);
  detail.grns = data.grns.map(g => ({ _id: String(g._id), grnNo: g.grnNo, grnDate: g.grnDate, gatePassNumber: g.gatePassNumber, receivedBy: g.receivedBy, status: g.status, remarks: g.remarks }));
  const approvals = data.approvals;
  detail.approvals = [...approvals.map(r => ({ _id: String(r._id), level: r.stepNumber, approver: r.approverEmail || r.user, decision: r.action, date: r.actionDate, remarks: r.remarks || '', source: 'Approval record' })), ...(header.approvalhistory || []).map((h, i) => ({ _id: 'history-' + i, level: h.level || h.stepNumber, approver: h.approvername || h.approveremail || h.actor || h.user, decision: h.action || h.decision || h.status, date: h.time || h.date || h.actionDate, remarks: h.justification || h.remarks || h.comments, source: 'PO history' }))];
  res.json(detail);
}));
module.exports = router;
