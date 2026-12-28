// Settings > GST data generator. Fills every GST entry page from sample figures or from the Financial Accounting vouchers.
// Everything belongs to its own made-up GSTIN (…DUMMY1234…), so it never mixes with the institution's own GST records.
const crypto = require('crypto'), mongoose = require('mongoose');
const Record = require('../Models/indirecttaxds'), Run = require('../Models/indirecttaxdummyrunds'), Fin = require('../Models/finledgerds'), Account = require('../Models/accountds'), Journal = require('../Models/mjournal2'), Institution = require('../Models/academicmasterinstitutionds');
const math = require('./indirectTaxMath'), contract = require('./indirectTaxContract'), { report } = require('./indirectTaxReports'), engine = require('./finLedgerEngine'), C = require('./gstDummyContent');
const fail = (message, status = 400) => Object.assign(Error(message), { status }), text = v => String(v ?? '').trim(), many = (n, word, words = `${word}s`) => `${n} ${n === 1 ? word : words}`;
const LIMIT = { permonth: [2, 40], lines: 5000 };

// ---------- What can be chosen ----------
const years = (today = engine.today()) => { const now = engine.fyOf(today), list = [now, engine.previousFY(now)]; return { list, suggested: today < `${now.slice(0, 4)}-07-01` ? list[1] : now }; };
async function finance(colid, fy) {
  const { from, to } = engine.fyRange(fy), until = [engine.today(), to].sort()[0], q = { colid, void: false };
  const [vouchers, accounts, parties] = await Promise.all([Fin.find({ ...q, kind: 'voucher', 'data.date': { $gte: from, $lte: until } }).select('data').sort({ 'data.date': 1, _id: 1 }).lean(), Fin.find({ ...q, kind: 'account' }).select('data').lean(), Fin.find({ ...q, kind: 'party' }).select('data.code data.name data.gstin').lean()]);
  return { vouchers: vouchers.map(v => v.data).filter(v => Array.isArray(v.lines)), accounts: accounts.map(a => a.data), parties: parties.map(p => p.data) };
}
async function accounts(colid, fy) { if (!years().list.includes(fy)) throw fail('Choose the financial year'); const d = await finance(colid, fy); return { vouchers: d.vouchers.length, accounts: C.accountList(d.vouchers, d.accounts) }; }
async function setup(colid) {
  const y = years(), [institutions, registrations, records, journals, vouchers] = await Promise.all([Institution.find({ colid, institution: { $nin: [null, ''] } }).distinct('institution'), Record.find({ colid, kind: 'registration', void: false }).select('data.statecode').lean(), Record.countDocuments({ colid, void: false, kind: { $ne: 'lock' } }), Journal.countDocuments({ colid }), Promise.all(y.list.map(fy => { const { from, to } = engine.fyRange(fy); return Fin.countDocuments({ colid, kind: 'voucher', void: false, 'data.date': { $gte: from, $lte: [to, engine.today()].sort()[0] } }); }))]);
  const state = registrations.map(r => r.data.statecode).find(s => C.STATES[s]) || '29';
  return { years: y, vouchers: Object.fromEntries(y.list.map((fy, i) => [fy, vouchers[i]])), institutions: institutions.sort(), statecode: state, states: Object.entries(C.STATES).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name)), own: { records, journals }, treatments: Object.keys(C.TREATMENTS), itc: C.ITC, limit: LIMIT };
}

// ---------- Steps ----------
function ctx(run) { return { run, tag: run.tag, gstin: run.gstin, state: run.statecode, institution: run.institution, cal: C.calendar(run.financialyear, run.data.today) }; }
// Same field rules and the same identity as the GST pages, so a second record with the same key is refused by the database.
async function put(c, kind, rows, words) {
  const user = `${c.tag} generator`, date = new Date();
  for (let i = 0; i < rows.length; i += 500) await Record.insertMany(rows.slice(i, i + 500).map(data => ({ colid: c.run.colid, kind, key: math.key(kind, data), data, user, history: [{ actor: user, action: 'Created', date, after: data }] })));
  return many(rows.length, ...words);
}
const mine = c => Record.find({ colid: c.run.colid, void: false, 'data.gstin': c.gstin }).select('kind data revision void').lean();
const books = async c => (await mine(c)).filter(r => r.kind === 'books').map(r => r.data);
const steps = [
  ['Registration and GL accounts', 'GST registrations and GL mapping, Chart of accounts', async c => {
    const { colid } = c.run, name = `${c.tag} generator`;
    if (c.run.newinstitution) await Institution.create({ colid, institution: c.institution, institutiontype: 'Dummy data', description: 'GST data generator', user: name });
    await Account.insertMany(C.ACCOUNTS.map(([h]) => ({ colid, name, user: name, account: C.account(c.tag, h), description: 'GST data generator', acctype: h === 'control' ? 'Asset' : 'Liability', accountgroup: `${c.tag} GST` })));
    await put(c, 'registration', [math.normalize('registration', { gstin: c.gstin, legalname: `${c.tag} ${c.institution}`, institution: c.institution, statecode: c.state, ...Object.fromEntries(math.heads.map(h => [`${h}account`, C.account(c.tag, h)])), active: 'Yes' })], ['registration']);
    return `Registration ${c.gstin} for ${c.institution}, ${C.ACCOUNTS.length} accounts mapped`;
  }],
  ['Tax master', 'GST and TDS tax master', async c => put(c, 'taxmaster', C.taxmaster(c.tag, c.run.financialyear), ['sample GST and TDS rate'])],
  ['Sales and purchase entries', 'GST book entries, Sales, Purchase, ITC, RCM, HSN and rate reports', async c => {
    if (c.run.source === 'sample') return put(c, 'books', C.sampleBooks(c, c.run.permonth), ['entry', 'entries']);
    const d = await finance(c.run.colid, c.run.financialyear), { rows, amount } = C.fromVouchers(c, { ...d, choices: c.run.choices, inclusive: c.run.inclusive });
    if (!rows.length) throw fail('No voucher has a chosen account now'); if (rows.length > LIMIT.lines) throw fail(`The vouchers give ${rows.length} entries. Leave out some accounts, the limit is ${LIMIT.lines}`);
    c.run.data.fromaccounts = { rows: rows.length, amount }; return `${await put(c, 'books', rows, ['entry', 'entries'])} from ${many(new Set(rows.map(r => r.docno)).size, 'voucher')}`;
  }],
  ['Exports, reverse charge and other missing kinds', 'B2B, B2C, export and exempt supplies, RCM register, Blocked ITC', async c => (c.run.extras ? `${await put(c, 'books', C.missingKinds(c, await books(c)), ['sample entry', 'sample entries'])} added` : 'Not chosen')],
  ['Credit and debit notes', 'Credit/Debit note reconciliation', async c => (c.run.extras ? put(c, 'books', C.notes(c, await books(c)), ['sample note']) : 'Not chosen')],
  ['ITC reversals and reclaims', 'ITC adjustment entries, ITC reversal and reclaim report', async c => (c.run.extras ? put(c, 'adjustment', C.adjustments(c, await mine(c)), ['adjustment']) : 'Not chosen')],
  ['GSTR-1 and GSTR-2B statements', 'Statement imports and their reconciliations', async c => { const rows = C.statements(c, await mine(c)), of = k => rows.filter(r => r[0] === k).map(r => r[1]); return `${await put(c, 'gstr1', of('gstr1'), ['GSTR-1 line'])} and ${await put(c, 'gstr2b', of('gstr2b'), ['GSTR-2B line'])}, with a few differences for you to find`; }],
  ['GSTR-3B summaries', 'GSTR-3B summary import and reconciliation', async c => put(c, 'gstr3b', C.gstr3b(c, await mine(c)), ['summary row'])],
  ['Payments and challans', 'GST payment and challan register', async c => put(c, 'payment', C.payments(c, await mine(c)), ['payment row'])],
  ['Return filing', 'GST return filing status', async c => put(c, 'filing', C.filings(c, c.run.financialyear), ['return'])],
  ['Ledger entries', 'GST liability reconciliation with general ledger', async c => {
    const rows = C.journals(c, await mine(c)), user = `${c.tag} generator`; if (rows.length) await Journal.insertMany(rows.map(({ activitydate, period, ...j }) => ({ ...j, colid: c.run.colid, name: user, user, year: c.run.financialyear, institution: c.institution, accgroup: `${c.tag} GST`, activitydate: new Date(`${activitydate}T00:00:00Z`), amount: j.debit || j.credit, transaction: 'GST', type: 'GST', status1: 'Active' })));
    return many(rows.length, 'ledger line');
  }],
  ['Checking the reports', 'All GST reports', async c => { c.run.result = await results(c); const bad = c.run.result.checks.filter(x => !x.ok); if (bad.length) throw fail(`These figures do not agree: ${bad.map(x => x.label).join(', ')}`); return `${c.run.result.reports.filter(r => r.count).length} of ${c.run.result.reports.length} reports have data`; }]
];

// ---------- Result: the figures of the generated records alone, read with the reports of the GST module ----------
async function results(c) {
  const records = await mine(c), journals = await Journal.find({ colid: c.run.colid, institution: c.institution, account: { $in: C.ACCOUNTS.map(([h]) => C.account(c.tag, h)) } }).lean(), all = Object.fromEntries(Object.keys(contract.reports).map(v => [v, report(v, records, journals).rows]));
  const sum = (rows, k) => C.r2(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0)), count = (label, kind) => ({ label, count: records.filter(r => r.kind === kind).length }), f = c.run.data.fromaccounts;
  const inBooks = all.sales.concat(all.purchase), entered = inBooks.filter(r => !String(r.docno).startsWith(`${c.tag}/`)), filed = k => all[k].filter(r => c.cal.gstr1.includes(r.period) && r.status !== 'Matched' && !(k === 'gstr2b-reconciliation' && !r.partygstin));
  const debit = sum(journals, 'debit'), credit = sum(journals, 'credit'), open = c.cal.paid[c.cal.paid.length - 1];
  const checks = [
    { label: 'Output tax: books and liability report', ok: C.r2(sum(all.sales, 'tax') + sum(all.rcm, 'tax') - sum(all.output, 'tax')) === 0 },
    { label: 'GSTR-1 and GSTR-2B: only the planned differences', ok: filed('gstr1-reconciliation').length <= 3 && filed('gstr2b-reconciliation').length <= 3 },
    { label: 'GSTR-3B: agrees with the books except one month', ok: all['gstr3b-reconciliation'].filter(r => c.cal.paid.includes(r.period) && r.status !== 'Matched').length <= 1 },
    { label: 'Ledger: debit and credit', ok: C.r2(debit - credit) === 0 }, { label: 'Ledger: agrees with GST except the last paid month', ok: all.gl.every(r => r.status === 'Matched movement' || r.period === open) },
    // RCM and GST-extra vouchers count at their full value; the split of an amount that includes GST can round by a paisa a line.
    ...(f ? [{ label: 'Books agree with the accounting vouchers', ok: entered.length === f.rows && Math.abs(entered.reduce((t, r) => t + r.taxable + (c.run.inclusive && r.rcm !== 'Yes' ? r.tax : 0), 0) - f.amount) <= f.rows * 0.02 + 0.01 }] : [])
  ];
  return {
    sales: sum(all.sales, 'taxable'), purchases: sum(all.purchase, 'taxable'), output: sum(all.output, 'tax'), credit: sum(all.itc, 'netcredit'), paid: sum(all.payments.filter(p => p.purpose === 'Deposit'), 'tax'), checks,
    months: c.cal.periods.map(period => ({ period, output: sum(all.output.filter(r => r.period === period), 'tax'), credit: sum(all.itc.filter(r => r.period === period), 'netcredit') })),
    reports: Object.entries(contract.reports).map(([view, title]) => ({ view, title, count: all[view].length })),
    counts: [count('Registrations', 'registration'), count('Tax master rows', 'taxmaster'), count('Book entries', 'books'), count('GSTR-1 lines', 'gstr1'), count('GSTR-2B lines', 'gstr2b'), count('GSTR-3B rows', 'gstr3b'), count('ITC adjustments', 'adjustment'), count('Payment rows', 'payment'), count('Returns', 'filing'), { label: 'Ledger lines', count: journals.length }, { label: 'Ledger accounts', count: C.ACCOUNTS.length }].map(x => (x.label === 'Tax master rows' ? { ...x, count: C.taxmaster(c.tag, c.run.financialyear).length } : x))
  };
}

// ---------- Delete ----------
async function remove(run) {
  const { colid, tag, gstin } = run, accountsOf = C.ACCOUNTS.map(([h]) => C.account(tag, h)), ownLine = await Journal.findOne({ colid, account: { $in: accountsOf }, user: { $ne: `${tag} generator` } }).select('account').lean();
  if (ownLine) throw fail(`One of your own ledger entries uses the account ${ownLine.account}. Change or delete it first.`, 409);
  if (await Record.exists({ colid, kind: 'registration', 'data.gstin': { $ne: gstin }, $or: math.heads.map(h => ({ [`data.${h}account`]: { $in: accountsOf } })) })) throw fail('One of your own GST registrations uses a generated GL account. Change it first.', 409);
  if (run.newinstitution && await Record.exists({ colid, kind: 'registration', 'data.gstin': { $ne: gstin }, 'data.institution': run.institution })) throw fail(`One of your own GST registrations uses the institution ${run.institution}. Change it first.`, 409);
  let deleted = 0; const drop = async (M, q) => { deleted += (await M.deleteMany(q)).deletedCount; };
  await drop(Record, { colid, $or: [{ 'data.gstin': gstin }, { kind: 'taxmaster', user: `${tag} generator`, 'data.name': new RegExp(`^${tag} `) }] });
  await drop(Journal, { colid, account: { $in: accountsOf }, user: `${tag} generator` }); await drop(Account, { colid, account: { $in: accountsOf } });
  if (run.newinstitution) await drop(Institution, { colid, institution: run.institution, institutiontype: 'Dummy data' });
  await Run.deleteOne({ _id: run._id, colid }); return deleted;
}

// ---------- Run ----------
async function start(admin, b = {}) {
  const colid = admin.colid, info = await setup(colid), source = text(b.source), fy = text(b.financialyear), statecode = text(b.statecode), extras = b.extras !== false, set = { colid, source, financialyear: fy, statecode, extras, createdBy: admin.email };
  if (!['sample', 'accounts'].includes(source)) throw fail('Choose sample figures or financial accounting');
  if (!info.years.list.includes(fy)) throw fail(`Choose the financial year ${info.years.list.join(' or ')}`);
  if (!C.STATES[statecode]) throw fail('Choose the state');
  if ((info.own.records || info.own.journals) && b.acknowledge !== true) throw fail('Tick the box to confirm that generated figures will be added to your data');
  if (source === 'sample') { const n = Number(b.permonth), [min, max] = LIMIT.permonth; if (!Number.isInteger(n) || n < min || n > max) throw fail(`Entries for each month must be from ${min} to ${max}`); Object.assign(set, { permonth: n, extras: true }); }
  else {
    if (typeof b.inclusive !== 'boolean') throw fail('Say whether the voucher amounts include GST');
    const list = (await accounts(colid, fy)).accounts, known = new Map(list.map(a => [a.code, a])), rows = Array.isArray(b.choices) ? b.choices : [], seen = new Set();
    if (!list.length) throw fail(`Financial Accounting has no income or expense vouchers in ${fy}`);
    set.inclusive = b.inclusive; set.choices = rows.map(x => {
      const code = text(x?.code), a = known.get(code), treatment = text(x?.treatment), hsn = text(x?.hsn), itc = a?.direction === 'Purchase' ? text(x?.itc) : 'Eligible', name = a?.name || code;
      if (!a || seen.has(code)) throw fail('The accounts have changed. Choose the financial year again to load them.', 409); seen.add(code);
      if (!Object.hasOwn(C.TREATMENTS, treatment)) throw fail(`${name}: choose the GST treatment`); if (treatment === 'Leave out') return { code, treatment, hsn: '', itc: 'Eligible' };
      if (a.direction === 'Sales' && C.TREATMENTS[treatment].rcm) throw fail(`${name}: reverse charge is only for expenses`);
      if (!/^\d{4,8}$/.test(hsn)) throw fail(`${name}: enter the HSN or SAC, 4 to 8 numbers`); if (!C.ITC.includes(itc)) throw fail(`${name}: choose the input credit`);
      return { code, treatment, hsn, itc };
    });
    if (seen.size !== list.length) throw fail('The accounts have changed. Choose the financial year again to load them.', 409);
    if (set.choices.every(x => x.treatment === 'Leave out')) throw fail('Choose a GST treatment for at least one account');
    const used = new Set(set.choices.filter(x => x.treatment !== 'Leave out').map(x => x.code)), lines = list.reduce((t, a) => t + (used.has(a.code) ? a.lines : 0), 0); if (lines > LIMIT.lines) throw fail(`The vouchers give ${lines} entries. Leave out some accounts, the limit is ${LIMIT.lines}`);
  }
  if (await Run.exists({ colid })) throw fail('Generated GST data already exists. Delete it before generating again.', 409);
  for (let i = 0; i < 20 && !set.tag; i++) { const t = `DUMMY${crypto.randomInt(1000, 10000)}`, rx = new RegExp(`^${t}`), used = await Promise.all([Record.exists({ colid, $or: [{ 'data.gstin': C.ownGstin(t, statecode) }, { 'data.name': rx }] }), Account.exists({ colid, account: rx }), Institution.exists({ colid, institution: rx }), Fin.exists({ colid, 'data.code': rx }), require('../Models/finledgerdummyrunds').exists({ colid, tag: t })]); if (!used.some(Boolean)) set.tag = t; }
  if (!set.tag) throw fail('A free code could not be found. Try again.', 409);
  const chosen = text(b.institution); if (chosen && !info.institutions.includes(chosen)) throw fail('Choose the institution from Institution master');
  Object.assign(set, { institution: chosen || `${set.tag} Institution`, newinstitution: !chosen, gstin: C.ownGstin(set.tag, statecode), data: { today: engine.today() } });
  await Promise.all([Run.init(), Record.init()]);
  try { return (await Run.create(set)).toObject(); } catch (err) { if (err.code === 11000) throw fail('GST data is already being generated by someone else.', 409); throw err; }
}
async function next(admin, id) {
  const colid = admin.colid, run = await Run.findOneAndUpdate({ _id: id, colid, status: 'Running', busyAt: null }, { $set: { busyAt: new Date() } }, { new: true }).lean();
  if (!run) { const now = await Run.findOne({ _id: id, colid }).lean(); if (!now) throw fail('This generated data was deleted', 404); if (now.status !== 'Running') return now; if (Date.now() - new Date(now.busyAt) < 300000) throw fail('A step is already running. Wait a moment.', 409); // cut off by a server restart
    return Run.findOneAndUpdate({ _id: id, colid, status: 'Running' }, { $set: { status: 'Failed', busyAt: null, error: `${steps[now.step][0]}: the server stopped during this step` } }, { new: true }).lean(); }
  const [title, , work] = steps[run.step], began = Date.now(); let set;
  try { const message = await work(ctx(run)), done = [...run.done, { title, message, ms: Date.now() - began }]; set = { data: run.data, done, step: done.length, ...(done.length === steps.length ? { status: 'Completed', result: run.result, finishedAt: new Date() } : {}) }; }
  catch (err) { console.error('GST data generator:', title, err.message); set = { status: 'Failed', error: `${title}: ${err.message}` }; }
  return Run.findOneAndUpdate({ _id: run._id, colid }, { $set: { ...set, busyAt: null } }, { new: true }).lean();
}
module.exports = { LIMIT, steps, setup, accounts, start, next, remove };
