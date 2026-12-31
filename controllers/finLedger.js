// API for the standalone modules: Financial Accounting & Statements (/fa-statements/*),
// Budgeting & Budgetary Control (/budget-control/*) and Cost Accounting & Cost Centres (/cost-accounting/*).
// The institution (colid) always comes from the signed-in token, never from the request body.
const router = require('express').Router(), jwt = require('jsonwebtoken'), crypto = require('crypto');
const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds');
const store = require('../services/finLedgerStore'), { nextNumber } = store;
const contract = require('../services/finLedgerContract'), engine = require('../services/finLedgerEngine'), validation = require('../services/finLedgerValidation');

async function guard(req, res, next) {
  try {
    const definition = contract.view(req.params.module, req.params.view);
    const token = jwt.verify(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET);
    if (token.purpose || typeof token.user !== 'string') return res.sendStatus(401);
    const login = await require('../services/linkedInstitutionSession').actor(token);
    if (!login) return res.sendStatus(401);
    const user = await require('../Models/user').findOne({ _id: login._id, colid: login.authenticationcolid || login.colid }).select('name email role status isdisabled').lean();
    if (!user || /^Student$/i.test(user.role) || user.status === 0 || /^yes$/i.test(user.isdisabled || '')) return res.sendStatus(403);
    if (!definition) return res.status(404).json({ message: 'Unknown page' });
    const actor = { ...user, colid: Number(login.colid) };
    if (!/^Sysadmin$/i.test(user.role)) {
      const denied = path => require('../Models/userPageExclusion').exists({ colid: actor.colid, userid: actor._id, role: actor.role, denied: path });
      const allowed = async path => /^All$/i.test(user.role) || await require('../Models/menuaccessds').exists({ colid: actor.colid, role: actor.role, path, access: 'Allow' }) || await require('../services/additionalAccess').hasPage(actor, path);
      // The Financial Accounting Dashboard shows every finance page, so access to it opens them too.
      const desk = contract.modules.desk.path, open = !await denied(definition.path) && (await allowed(definition.path) || (definition.path !== desk && !await denied(desk) && await allowed(desk)));
      if (!open) return res.sendStatus(403);
    }
    req.actor = actor; req.definition = definition; res.set('Cache-Control', 'no-store'); next();
  } catch { res.status(401).json({ message: 'Please log in again' }); }
}
router.use('/:module/:view', guard);

const handle = fn => async (req, res) => {
  try { await fn(req, res); } catch (err) { res.status(err.status || (err.code === 11000 ? 409 : 400)).json({ message: err.code === 11000 ? 'A record with the same details already exists.' : err.message }); }
};
const fail = (message, status = 400) => Object.assign(Error(message), { status });
const actorName = actor => actor.email || actor.name || String(actor._id);
const flat = row => ({ ...row.data, _id: String(row._id), revision: row.revision, createdBy: row.createdBy || '', updatedAt: row.updatedAt });
const allKinds = ['account', 'party', 'voucher', 'costcentre', 'budget', 'revision', 'commitment', 'allocation', 'strength'];
async function load(colid, kinds = allKinds) {
  const rows = await Record.find({ colid, void: false, kind: { $in: kinds } }).select('kind data revision createdBy updatedAt').lean();
  const out = Object.fromEntries(kinds.map(k => [k, []]));
  for (const row of rows) out[row.kind].push(flat(row));
  return out;
}
const asData = all => ({ accounts: all.account || [], parties: all.party || [], vouchers: all.voucher || [], costcentres: all.costcentre || [], budgets: all.budget || [], revisions: all.revision || [], commitments: all.commitment || [], allocations: all.allocation || [], strengths: all.strength || [] });
const amountOf = (kind, data) => (kind === 'voucher' ? Number(data?.amount || 0) : kind === 'revision' ? Number(data?.change || 0) : Number(data?.amount ?? NaN));
async function audit(req, kind, recordid, action, before, after, extra = {}) {
  const data = after || before || {};
  const label = kind === 'voucher' ? `${data.vouchertype || ''} ${data.voucherno || ''}`.trim() : kind === 'budget' ? [data.financialyear, data.department, data.costcentre, data.account].filter(Boolean).join(' / ') : data.code || data.pono || data.name || data.reason || String(recordid);
  const before$ = amountOf(kind, before), after$ = amountOf(kind, after);
  await Audit.create({ colid: req.actor.colid, module: req.definition.module, kind, recordid: String(recordid), label, action, actor: actorName(req.actor), reason: extra.reason || '', financialyear: data.financialyear || '', before: before || null, after: after || null, ...(Number.isFinite(before$) ? { beforeamount: before$ } : {}), ...(Number.isFinite(after$) ? { afteramount: after$ } : {}) });
}

// ---------- normalisation per record type ----------
function clean(kind, input) {
  const out = {};
  for (const f of contract.kinds[kind].fields) {
    let value = input?.[f.key];
    if (f.type !== 'number' && f.type !== 'select') { value = String(value ?? '').trim(); if (f.upper) value = value.toUpperCase(); if (f.lower) value = value.toLowerCase(); }
    const problem = validation.fieldError(f, value);
    if (problem) throw fail(problem);
    if (f.type === 'number') {
      value = engine.r2(value === '' || value === undefined || value === null ? 0 : Number(value));
    } else {
      value = String(value ?? '').trim().slice(0, 1000);
      if (f.type === 'select' && value && !f.options.includes(value)) throw fail(`${f.label} must be one of: ${f.options.filter(Boolean).join(', ')}`);
      if (f.type === 'select' && !value && f.required) value = f.options[0];
    }
    if (f.required && value === '') throw fail(`${f.label} is required`);
    out[f.key] = value;
  }
  return out;
}
const checkFY = fy => { engine.fyRange(fy); return fy; };
async function normalize(req, kind, input, existing) {
  const colid = req.actor.colid, data = clean(kind, input);
  const codes = async k => new Set((await Record.find({ colid, kind: k, void: false }).select('data.code').lean()).map(r => r.data.code));
  if (kind === 'budget' || kind === 'commitment' || kind === 'allocation' || kind === 'strength') checkFY(data.financialyear);
  if (kind === 'budget' || kind === 'commitment') {
    if (!(await codes('account')).has(data.account)) throw fail(`Account ${data.account} is not in the chart of accounts`);
    if (data.costcentre && !(await codes('costcentre')).has(data.costcentre)) throw fail(`Cost centre ${data.costcentre} is not in the cost centre master`);
    if (!(data.amount > 0)) throw fail('Amount must be more than zero');
  }
  if (kind === 'budget') {
    if (existing && existing.data.status === 'Approved') throw fail('An approved budget cannot be edited. Raise a budget revision instead.');
    const phasing = data.phasing || 'Even';
    if (!/^even$/i.test(phasing)) { const parts = phasing.split(',').map(Number); if (parts.length !== 12 || parts.some(n => !(n >= 0)) || Math.abs(parts.reduce((a, b) => a + b, 0) - 100) > 0.01) throw fail('Phasing must be Even or 12 percentages (April to March) adding up to 100'); }
    data.phasing = /^even$/i.test(phasing) ? 'Even' : phasing;
    data.status = 'Submitted';
  }
  if (kind === 'commitment' && data.settled > data.amount) throw fail('Settled amount cannot exceed the PO amount');
  if (kind === 'revision') {
    const budget = await Record.findOne({ _id: data.budget, colid, kind: 'budget', void: false }).lean().catch(() => null);
    if (!budget) throw fail('Choose an existing budget line');
    if (budget.data.status !== 'Approved') throw fail('Only an approved budget can be revised');
    if (!data.change) throw fail('Enter a non-zero change amount');
    if (existing && existing.data.status !== 'Pending') throw fail('Only a pending revision can be edited');
    data.financialyear = budget.data.financialyear; data.status = 'Pending';
  }
  if (kind === 'allocation') {
    const centres = await codes('costcentre'), targets = engine.parseTargets(data.targets);
    if (!centres.has(data.source)) throw fail(`Source cost centre ${data.source} is not in the cost centre master`);
    for (const t of targets) { if (!centres.has(t.code)) throw fail(`Target cost centre ${t.code} is not in the cost centre master`); if (t.code === data.source) throw fail('A target cannot be the source cost centre'); }
  }
  if (kind === 'strength' && !Number.isInteger(data.students)) throw fail('Students must be a whole number');
  if (kind === 'voucher') {
    const accounts = (await Record.find({ colid, kind: 'account', void: false }).select('data').lean()).map(r => r.data);
    const lines = (Array.isArray(input.lines) ? input.lines : []).slice(0, 500).map(l => Object.fromEntries(contract.lineFields.map(f => [f.key, f.type === 'number' ? Number(l?.[f.key] || 0) : String(l?.[f.key] ?? '').trim().slice(0, 300)])));
    const parties = await codes('party'), centres = await codes('costcentre');
    lines.forEach((l, i) => { if (l.party && !parties.has(l.party)) throw fail(`Line ${i + 1}: party ${l.party} is not in the party master`); if (l.costcentre && !centres.has(l.costcentre)) throw fail(`Line ${i + 1}: cost centre ${l.costcentre} is not in the cost centre master`); });
    const voucher = engine.validateVoucher({ ...data, lines, reversalof: existing?.data.reversalof || '', reversedby: existing?.data.reversedby || '' }, accounts);
    if (existing && existing.data.reversedby) throw fail('This voucher has been reversed and cannot be edited');
    if (existing && existing.data.financialyear !== voucher.financialyear) throw fail('A voucher cannot be moved to another financial year. Delete it and enter a new voucher.');
    const peers = (await Record.find({ colid, kind: 'voucher', void: false, 'data.financialyear': voucher.financialyear, ...(existing ? { _id: { $ne: existing._id } } : {}) }).select('data').lean()).map(r => r.data);
    validation.checkVoucher(voucher, peers, accounts);
    if (!voucher.voucherno) voucher.voucherno = existing?.data.voucherno || (req.numbering ? req.numbering(voucher.vouchertype) : await nextNumber(colid, voucher.financialyear, voucher.vouchertype)); // req.numbering: dummy data keeps its own numbers
    return voucher;
  }
  if (kind === 'bankline') {
    if (existing?.data.vouchers?.length) throw fail('This line is matched. Undo the match before editing it.');
    const [account, finished] = await Promise.all([Record.find({ colid, kind: 'account', void: false, 'data.code': data.account }).lean(), require('../services/finBankRecon').finishedOn(colid, data.account)]);
    if (existing && existing.data.account !== data.account) throw fail('A statement line cannot be moved to another bank account');
    if (existing && finished && existing.data.date <= finished) throw fail(`This bank account is reconciled up to ${finished}. Reopen that reconciliation first.`, 409);
    validation.checkRecord(kind, data, { accounts: account.map(flat), finished, today: engine.today() });
    return { ...data, vouchers: [], matchid: '' };
  }
  const rows = async k => (await Record.find({ colid, kind: k, void: false }).lean()).map(flat);
  const peers = (await rows(kind)).filter(r => !existing || String(r._id) !== String(existing._id));
  validation.checkRecord(kind, data, { peers, accounts: ['budget', 'commitment', 'feemap', 'feemode'].includes(kind) ? await rows('account') : [], costcentres: ['budget', 'commitment', 'allocation', 'strength', 'feemap'].includes(kind) ? await rows('costcentre') : [], budgets: kind === 'revision' ? await rows('budget') : [] });
  return data;
}
const keyOf = (kind, data) => (kind === 'revision' ? `${data.budget}|${crypto.randomUUID()}` : contract.kinds[kind].key.map(k => String(data[k] ?? '').toLowerCase()).join('|'));

async function saveRecord(req, kind, input, id, revision) {
  const colid = req.actor.colid, who = actorName(req.actor);
  if (id) {
    const existing = await Record.findOne({ _id: id, colid, kind, void: false }).lean();
    if (!existing) throw fail('Record not found', 404);
    if (kind === 'voucher') await store.protectVoucher(colid, existing);
    const data = await normalize(req, kind, input, existing);
    const updated = await Record.findOneAndUpdate({ _id: id, colid, kind, void: false, revision: Number(revision) }, { $set: { data, key: kind === 'revision' ? existing.key : keyOf(kind, data), updatedBy: who }, $inc: { revision: 1 } }, { new: true }).lean();
    if (!updated) throw fail('This record was changed by someone else. Reload before editing.', 409);
    await audit(req, kind, id, 'Modify', existing.data, data, { reason: input.reason });
    return flat(updated);
  }
  const data = await normalize(req, kind, input);
  const created = await Record.create({ colid, module: req.definition.module, kind, key: keyOf(kind, data), data, createdBy: who, updatedBy: who });
  await audit(req, kind, created._id, 'Create', null, data);
  return flat(created.toObject());
}

const options = all => {
  const distinct = key => [...new Set([...all.voucher.flatMap(v => (v.lines || []).map(l => l[key])), ...all.costcentre.map(c => c[key]), ...all.budget.map(b => b[key]), ...all.strength.map(s => s[key])].filter(Boolean))].sort();
  const years = new Set([...all.voucher.map(v => v.financialyear), ...all.budget.map(b => b.financialyear), engine.fyOf(new Date().toISOString().slice(0, 10))].filter(Boolean));
  return {
    accounts: all.account.map(a => ({ code: a.code, name: a.name, nature: a.nature, subtype: a.subtype, active: a.active })), parties: all.party.map(p => ({ code: p.code, name: p.name })),
    costcentres: all.costcentre.map(c => ({ code: c.code, name: c.name })), budgets: all.budget.filter(b => b.status === 'Approved').map(b => ({ id: b._id, label: [b.financialyear, b.department, b.costcentre, b.project, b.account].filter(Boolean).join(' / ') + ` (${b.amount})` })),
    department: distinct('department'), project: distinct('project'), campus: distinct('campus'), program: distinct('program'), financialyears: [...years].sort().reverse()
  };
};

router.get('/:module/:view/meta', handle(async (req, res) => {
  const d = req.definition, m = contract.modules[d.module], all = await load(req.actor.colid);
  const opts = options(all); if (d.kind === 'feemap' || d.kind === 'feemode') Object.assign(opts, await require('../services/finFeePosting').lists(req.actor.colid));
  res.json({ title: d.title, module: d.module, moduleTitle: m.title, kind: d.kind || null, report: !!d.report, filters: d.filters || [], fields: d.kind ? contract.kinds[d.kind].fields : [], lineFields: d.kind === 'voucher' ? contract.lineFields : [], approval: !!(d.kind && contract.kinds[d.kind].approval), options: opts, dashboard: !!d.dashboard, pages: [{ view: 'dashboard', title: 'Dashboard', dashboard: true }, ...Object.entries(m.setup).map(([view, kind]) => ({ view, title: contract.kinds[kind].title, setup: true })), ...Object.entries(m.reports).map(([view, title]) => ({ view, title, setup: false }))] });
}));
router.post('/:module/:view/report', handle(async (req, res) => {
  if (!req.definition.report) throw fail('This page is not a report');
  const all = await load(req.actor.colid), data = asData(all);
  if (['audit-trail', 'voucher-modifications', 'approval-history'].includes(req.definition.name)) data.audit = await Audit.find({ colid: req.actor.colid }).sort({ date: 1 }).limit(50000).lean();
  const input = Object.fromEntries(['financialyear', 'from', 'to', 'account', 'party', 'department', 'costcentre', 'project', 'campus', 'program', 'method', 'period', 'threshold'].map(k => [k, String(req.body?.[k] ?? '').trim()]).filter(([, v]) => v));
  validation.checkReportInput(input);
  res.json(engine.report(req.definition.module, req.definition.name, data, input));
}));
router.post('/:module/:view/summary', handle(async (req, res) => {
  if (!req.definition.dashboard) throw fail('This page is not a dashboard');
  const all = await load(req.actor.colid), data = asData(all);
  if (req.definition.module !== 'cost') data.audit = await Audit.find({ colid: req.actor.colid, module: req.definition.module }).sort({ date: 1 }).limit(20000).lean();
  const input = validation.checkReportInput({ financialyear: String(req.body?.financialyear || '').trim() });
  res.json(engine.dashboard(req.definition.module, data, input));
}));
router.post('/:module/:view/list', handle(async (req, res) => {
  const kind = req.definition.kind; if (!kind) throw fail('This page has no records');
  const query = { colid: req.actor.colid, kind, void: false }, fy = String(req.body?.financialyear || '').trim();
  if (fy && !['feemap', 'feemode', 'bankline'].includes(kind) && kind !== 'account' && kind !== 'party' && kind !== 'costcentre') query['data.financialyear'] = fy;
  const rows = (await Record.find(query).sort({ 'data.date': -1, updatedAt: -1 }).limit(5000).lean()).map(flat);
  res.json({ rows: kind === 'voucher' ? rows.map(r => ({ ...r, lineCount: (r.lines || []).length })) : rows });
}));
router.post('/:module/:view/save', handle(async (req, res) => {
  const kind = req.definition.kind; if (!kind) throw fail('This page has no records');
  res.json({ row: await saveRecord(req, kind, req.body?.data || {}, req.body?.id, req.body?.revision) });
}));
router.post('/:module/:view/delete', handle(async (req, res) => {
  const kind = req.definition.kind, colid = req.actor.colid, reason = String(req.body?.reason || '').trim();
  if (!kind) throw fail('This page has no records');
  const existing = await Record.findOne({ _id: req.body?.id, colid, kind, void: false }).lean().catch(() => null);
  if (!existing) throw fail('Record not found', 404);
  if (kind === 'voucher' && reason.length < 5) throw fail('Enter a reason of at least 5 characters for deleting the voucher');
  if (kind === 'voucher' && (existing.data.reversedby || existing.data.reversalof)) throw fail('Reversed vouchers and reversal vouchers cannot be deleted');
  if (kind === 'voucher') await store.protectVoucher(colid, existing);
  if (kind === 'bankline') { if (existing.data.vouchers?.length) throw fail('This line is matched. Undo the match before deleting it.'); const finished = await require('../services/finBankRecon').finishedOn(colid, existing.data.account); if (finished && existing.data.date <= finished) throw fail(`This bank account is reconciled up to ${finished}. Reopen that reconciliation first.`, 409); }
  if (kind === 'account') { const c = existing.data.code; if (await Record.exists({ colid, void: false, $or: [{ kind: { $in: ['bankline', 'feemode'] }, 'data.account': c }, { kind: 'feemap', $or: ['receivable', 'income', 'collection', 'concession', 'refundaccount'].map(k => ({ [`data.${k}`]: c })) }] })) throw fail('This account is used in fees mapping or a bank statement. Mark it inactive instead.'); if (await require('../Models/feeledgermapds').exists({ colid, account: c })) throw fail('This account is used in Fees dashboard admin > Ledger mapping. Mark it inactive instead.'); }
  if (kind === 'budget' && existing.data.status === 'Approved') throw fail('An approved budget cannot be deleted. Raise a budget revision instead.');
  if (kind === 'revision' && existing.data.status !== 'Pending') throw fail('Only a pending revision can be deleted');
  if (kind === 'account' && await Record.exists({ colid, kind: { $in: ['voucher'] }, void: false, 'data.lines.account': existing.data.code })) throw fail('This account is used in vouchers. Mark it inactive instead.');
  if (kind === 'account' && await Record.exists({ colid, kind: { $in: ['budget', 'commitment'] }, void: false, 'data.account': existing.data.code })) throw fail('This account is used in budgets or commitments. Mark it inactive instead.');
  if (kind === 'costcentre' && await Record.exists({ colid, void: false, $or: [{ 'data.lines.costcentre': existing.data.code }, { 'data.costcentre': existing.data.code }, { 'data.source': existing.data.code }] })) throw fail('This cost centre is in use. Mark it inactive instead.');
  if (kind === 'budget' && await Record.exists({ colid, kind: 'revision', void: false, 'data.budget': String(existing._id) })) throw fail('This budget has revisions and cannot be deleted');
  const done = await Record.findOneAndUpdate({ _id: existing._id, colid, void: false, revision: Number(req.body?.revision) }, { $set: { void: true, updatedBy: actorName(req.actor) }, $inc: { revision: 1 } }, { new: true });
  if (!done) throw fail('This record was changed by someone else. Reload before deleting.', 409);
  await audit(req, kind, existing._id, 'Delete', existing.data, null, { reason });
  res.json({ ok: true });
}));
router.post('/:module/:view/reverse', handle(async (req, res) => {
  if (req.definition.kind !== 'voucher') throw fail('Only vouchers can be reversed');
  const colid = req.actor.colid, reason = String(req.body?.reason || '').trim(), date = String(req.body?.date || '').trim();
  if (reason.length < 5) throw fail('Enter a reason of at least 5 characters for the reversal');
  const original = await Record.findOne({ _id: req.body?.id, colid, kind: 'voucher', void: false }).lean().catch(() => null);
  if (!original) throw fail('Voucher not found', 404);
  await store.protectVoucher(colid, original, true);
  if (original.data.reversedby) throw fail('This voucher is already reversed');
  if (original.data.reversalof) throw fail('A reversal voucher cannot itself be reversed');
  if (date && date < original.data.date) throw fail(`The reversal date cannot be before the voucher date ${original.data.date}`);
  const created = await saveRecord(req, 'voucher', { vouchertype: 'Journal', date: date || original.data.date, reference: original.data.voucherno, narration: `Reversal of ${original.data.voucherno}: ${reason}`, lines: original.data.lines.map(l => ({ ...l, debit: l.credit, credit: l.debit })) });
  await Record.updateOne({ _id: created._id, colid }, { $set: { 'data.reversalof': original.data.voucherno } });
  const marked = await Record.findOneAndUpdate({ _id: original._id, colid, void: false, 'data.reversedby': { $in: ['', null] } }, { $set: { 'data.reversedby': created.voucherno }, $inc: { revision: 1 } });
  if (!marked) { await Record.updateOne({ _id: created._id, colid }, { $set: { void: true } }); throw fail('This voucher was reversed by someone else', 409); }
  await audit(req, 'voucher', original._id, 'Reverse', original.data, { ...original.data, reversedby: created.voucherno }, { reason });
  res.json({ row: { ...created, reversalof: original.data.voucherno } });
}));
router.post('/:module/:view/decide', handle(async (req, res) => {
  const kind = req.definition.kind, colid = req.actor.colid, decision = req.body?.decision, remarks = String(req.body?.remarks || '').trim();
  if (!contract.kinds[kind]?.approval) throw fail('This record type has no approval');
  if (!['Approve', 'Reject'].includes(decision)) throw fail('Choose Approve or Reject');
  if (decision === 'Reject' && remarks.length < 5) throw fail('Enter remarks of at least 5 characters when rejecting');
  const existing = await Record.findOne({ _id: req.body?.id, colid, kind, void: false }).lean().catch(() => null);
  if (!existing) throw fail('Record not found', 404);
  const waiting = kind === 'budget' ? 'Submitted' : 'Pending';
  if (existing.data.status !== waiting) throw fail(`Only ${waiting.toLowerCase()} records can be approved or rejected`);
  if (!/^Sysadmin$/i.test(req.actor.role) && existing.createdBy === actorName(req.actor)) throw fail('You cannot approve or reject a record you created (maker-checker)', 403);
  const data = { ...existing.data, status: decision === 'Approve' ? 'Approved' : 'Rejected', decidedby: actorName(req.actor), decidedon: new Date().toISOString(), remarks };
  const done = await Record.findOneAndUpdate({ _id: existing._id, colid, void: false, revision: existing.revision }, { $set: { data }, $inc: { revision: 1 } }, { new: true }).lean();
  if (!done) throw fail('This record was changed by someone else. Reload and try again.', 409);
  await audit(req, kind, existing._id, decision, existing.data, data, { reason: remarks });
  res.json({ row: flat(done) });
}));
router.post('/:module/:view/import', handle(async (req, res) => {
  const kind = req.definition.kind, rows = req.body?.rows;
  if (!kind || kind === 'voucher' || kind === 'revision') throw fail('Excel import is not available for this page');
  if (!Array.isArray(rows) || !rows.length || rows.length > 500) throw fail('Send between 1 and 500 rows per request');
  let saved = 0, skipped = 0; const errors = [];
  for (let i = 0; i < rows.length; i++) {
    try { await saveRecord(req, kind, rows[i]); saved++; } catch (err) { if (err.code === 11000 || err.duplicate) skipped++; else errors.push({ row: i + 1, message: err.message }); }
  }
  res.json({ saved, skipped, errors });
}));
router.get('/:module/:view/history/:id', handle(async (req, res) => {
  res.json({ history: await Audit.find({ colid: req.actor.colid, recordid: String(req.params.id) }).sort({ date: -1 }).limit(200).lean() });
}));

module.exports = router;
module.exports.guard = guard;
module.exports.normalize = normalize;
module.exports.loadAll = async colid => asData(await load(colid));
module.exports.wrap = handle;
