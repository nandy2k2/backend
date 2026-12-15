const router = require('express').Router();
const jwt = require('jsonwebtoken'), mongoose = require('mongoose');
const { Mapping, State, Posting, Failure } = require('../Models/feeaccountingds');
const Ledger = require('../Models/ledgerstud'), Journal = require('../Models/mjournal2'), Account = require('../Models/accountds');
const service = require('../services/feeAccounting'), plan = require('../services/feeAccountingPlan');
const pages = ['mapping', 'posting', 'reconciliation', 'log'].map(p => `/fee-accounting-${p}`);
const wrap = (page, fn) => async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    let a;
    try {
      const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
      if (token.purpose) throw Error();
      a = await require('../services/linkedInstitutionSession').actor(token);
      if (!a || /^student$/i.test(a.role)) throw Error();
      const user = await require('../Models/user').findOne({ _id: a._id, colid: a.authenticationcolid || a.colid }).select('status isdisabled').lean();
      if (!user || user.status === 0 || /^yes$/i.test(user.isdisabled || '')) throw Error();
    } catch { return res.status(401).json({ message: 'Please log in with an authorized staff account' }); }
    const wanted = page ? [`/fee-accounting-${page}`] : pages;
    if (!/^sysadmin$/i.test(a.role)) {
      let allowed = false;
      for (const path of wanted) {
        const excluded = await require('../Models/userPageExclusion').exists({ colid: a.colid, userid: a._id, role: a.role, denied: path });
        if (!excluded && (/^all$/i.test(a.role) || await require('../Models/menuaccessds').exists({ colid: a.colid, role: a.role, path, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(a, path))) { allowed = true; break; }
      }
      if (!allowed) return res.status(403).json({ message: 'Fee accounting page access required' });
    }
    if ((req.body.colid != null && Number(req.body.colid) !== Number(a.colid)) || (req.query.colid != null && Number(req.query.colid) !== Number(a.colid))) return res.status(403).json({ message: 'Institution does not match your login' });
    await fn(req, res, a);
  } catch (e) { res.status(400).json({ message: e.code === 11000 ? 'A mapping already exists for this fee category and item' : e.message }); }
};
router.get('/options', wrap(null, async (req, res, a) => {
  const values = {};
  for (const field of service.filterFields) values[field] = (await Ledger.distinct(field, { colid: a.colid })).filter(v => v != null && v !== '').sort();
  const Fees = require('../Models/fees');
  for (const [field, source] of [['feecategory', 'feecategory'], ['feeitem', 'feeeitem']]) values[field] = [...new Set([...values[field], ...await Fees.distinct(source, { colid: a.colid })].filter(Boolean))].sort();
  res.json({ accounts: await Account.find({ colid: a.colid }).sort({ account: 1 }).lean(), costcenters: await require('../Models/financecostcenterds').find({colid:a.colid}).select('costcenter institution').lean(), mappings: await Mapping.find({ colid: a.colid }).lean(), institution:await require('../Models/insdetails').findOne({colid:a.colid}).sort({_id:-1}).lean(), values, fields: service.filterFields });
}));
router.post('/mappings/list', wrap('mapping', async (req, res, a) => res.json({ rows: await Mapping.find({ colid: a.colid }).sort({ updatedAt: -1 }).lean() })));
router.post('/mappings/save', wrap('mapping', async (req, res, a) => {
  const payload = { colid: a.colid, name: a.name, user: a.email, enabled: req.body.enabled === true };
  for (const f of ['feecategory', 'feeitem', 'receivableAccount', 'incomeAccount', 'collectionAccount', 'concessionAccount', 'refundAccount', 'costcenter']) payload[f] = String(req.body[f] || '').trim();
  const names = ['receivableAccount', 'incomeAccount', 'collectionAccount', 'concessionAccount'];
  const accounts = await Account.find({ colid: a.colid }).lean();
  for (const f of [...names, ...(payload.refundAccount ? ['refundAccount'] : [])]) if (accounts.filter(v => v.account === payload[f]).length !== 1) throw Error(`Select a unique valid ${f}`);
  if (new Set(names.map(f => payload[f])).size !== names.length) throw Error('Receivable, income, collection and concession accounts must be different');
  if (payload.refundAccount && [payload.receivableAccount, payload.collectionAccount].includes(payload.refundAccount)) throw Error('Refund payable account must differ from receivable and collection');
  if (payload.costcenter && !await require('../Models/financecostcenterds').exists({ colid: a.colid, costcenter: payload.costcenter })) throw Error('Select a valid cost center');
  const id = req.body.id || req.body._id;
  if (id && !mongoose.isValidObjectId(id)) throw Error('Invalid mapping');
  if (payload.enabled) await service.ensureReady();
  const row = id ? await Mapping.findOneAndUpdate({ _id: id, colid: a.colid }, payload, { new: true, runValidators: true }) : await Mapping.create(payload);
  if (!row) throw Error('Mapping not found');
  service.requestSweep(); res.json({ success: true, row });
}));
router.post('/mappings/delete', wrap('mapping', async (req, res, a) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [req.body.id];
  if (!ids.length || ids.some(id => !mongoose.isValidObjectId(id))) throw Error('Select valid mappings');
  if (await State.exists({ colid: a.colid, mappingid: { $in: ids }, 'targets.0': { $exists: true } })) throw Error('Posted mappings cannot be deleted. Disable or edit the mapping instead.');
  const result = await Mapping.deleteMany({ colid: a.colid, _id: { $in: ids } });
  res.json({ success: true, deleted: result.deletedCount });
}));
async function report(colid, filters) {
  const scope = service.query(colid, filters), rows = [];
  const mappings = await Mapping.find({ colid }).lean(), accounts = await Account.find({ colid }).lean();
  const states = new Map((await State.find(service.stateQuery(scope)).lean()).map(s => [s.ledgerid, s]));
  const journals = await Journal.aggregate([{ $match: { colid: Number(colid), feeAccounting: true } }, { $group: { _id: { ledgerid: '$feeAccountingLedgerId', account: '$account' }, debit: { $sum: '$debit' }, credit: { $sum: '$credit' } } }]);
  const posted = new Map(journals.map(j => [`${j._id.ledgerid}|${j._id.account}`, (plan.paise(j.debit) - plan.paise(j.credit)) / 100]));
  const summary = { amount: 0, paid: 0, concession: 0, balance: 0, expectedReceivable: 0, postedReceivable: 0, difference: 0, errors: 0, count: 0 };
  for await (const row of Ledger.find(scope).lean().cursor()) {
    const ledgerid = String(row._id), mapping = plan.selectMapping(row, mappings), previous = states.get(ledgerid);
    let error = '', lines = [];
    try { if (!mapping) throw Error('No fee accounting mapping'); lines = plan.targets(row, mapping, accounts); } catch (e) { error = e.message; }
    const postedReceivable = mapping ? posted.get(`${ledgerid}|${mapping.receivableAccount}`) || 0 : 0;
    let expectedReceivable = plan.paise(row.balance) / 100;
    try { expectedReceivable = plan.amounts(row).balance / 100; } catch { /* Source inconsistency remains visible as an error. */ }
    const difference = (plan.paise(expectedReceivable) - plan.paise(postedReceivable)) / 100;
    const item = { ...row, ledgerid, expectedReceivable, postedReceivable, difference, state: error ? 'Error' : previous?.state || 'Unposted', error: error || previous?.error || '', mappingEnabled: Boolean(mapping?.enabled), pendingLines: error ? 0 : plan.delta(previous?.targets, lines).length };
    rows.push(item);
    for (const f of ['amount', 'paid', 'concession', 'balance', 'expectedReceivable', 'postedReceivable', 'difference']) summary[f] = (plan.paise(summary[f]) + plan.paise(item[f])) / 100;
    summary.errors += Number(Boolean(item.error)); summary.count++;
  }
  // Include deleted source entries until their reversal is posted.
  const liveIds = new Set((await Ledger.find({ colid, _id: { $in: [...states.keys()] } }).select('_id').lean()).map(r => String(r._id)));
  for (const state of states.values()) {
    if (!state.targets?.length || liveIds.has(state.ledgerid)) continue;
    const mapping = mappings.find(m => String(m._id) === state.mappingid);
    const postedReceivable = state.targets.filter(l => l.account === mapping?.receivableAccount).reduce((s, l) => s + l.paise, 0) / 100;
    rows.push({ ...state.snapshot, _id: state.ledgerid, ledgerid: state.ledgerid, amount: 0, paid: 0, balance: 0, expectedReceivable: 0, postedReceivable, difference: -postedReceivable, state: 'Deleted source', error: state.error || '', pendingLines: state.targets.length });
    summary.postedReceivable += postedReceivable; summary.difference -= postedReceivable; summary.count++;
  }
  return { rows, summary };
}
router.post('/posting/preview', wrap('posting', async (req, res, a) => res.json(await report(a.colid, req.body.filters))));
router.post('/posting/run', wrap('posting', async (req, res, a) => res.json(await service.run(a.colid, req.body.filters, a.email))));
router.post('/reconciliation', wrap('reconciliation', async (req, res, a) => res.json(await report(a.colid, req.body.filters))));
router.post('/log/list', wrap('log', async (req, res, a) => {
  const q = service.query(a.colid, req.body.filters);
  for (const f of ['institution', 'semester', 'programcode']) if (q[f]) { q[`snapshot.${f}`] = q[f]; delete q[f]; }
  const rows = await Posting.find(q).sort({ createdAt: -1 }).lean();
  const errors = await Failure.find(service.stateQuery(service.query(a.colid, req.body.filters))).sort({updatedAt:-1}).lean();
  res.json({ rows: [...errors.map(e => ({ ...e, _id: `error-${e._id}` })), ...rows] });
}));
module.exports = router;
