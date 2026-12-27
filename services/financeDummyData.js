// Settings > Finance dummy data generator. Records are saved through the same handlers as the finance pages, so they pass
// the same checks. Everything carries the tag of the run (DUMMY1234), uses its own accounts and its own voucher numbers.
const crypto = require('crypto');
const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds'), { State, Batch } = require('../Models/finfeepostds'), Run = require('../Models/finledgerdummyrunds');
const User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), Program = require('../Models/programmasterds');
const contract = require('./finLedgerContract'), engine = require('./finLedgerEngine'), Bank = require('./finBankRecon'), Fees = require('./finFeePosting'), C = require('./financeDummyContent');
const fail = (message, status = 400) => Object.assign(Error(message), { status }), text = v => String(v ?? '').trim(), ID = /^[a-f\d]{24}$/i, finance = () => require('../controllers/finLedger');
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const LIMIT = { students: [3, 30], staff: [1, 5], programs: [1, 5] };
const active = { isdisabled: { $not: /^yes$/i }, status: { $ne: 0 }, name: { $nin: [null, ''] } };

// ---------- What can be chosen ----------
async function programs(colid) {
  const [rows, count] = await Promise.all([Program.find({ colid, is_active: { $not: /^no$/i } }).select('course_name course_code').sort({ course_name: 1 }).limit(2000).lean(), User.aggregate([{ $match: { colid, role: /^Student$/i, isdisabled: { $not: /^yes$/i }, status: { $ne: 0 } } }, { $group: { _id: '$programcode', n: { $sum: 1 } } }])]);
  const by = new Map(count.map(c => [text(c._id).toLowerCase(), c.n])), seen = new Set(), names = new Set();
  return rows.map(r => ({ program: text(r.course_name), programcode: text(r.course_code), students: by.get(text(r.course_code).toLowerCase()) || 0 })).filter(p => { const k = p.programcode.toLowerCase(), n = p.program.toLowerCase(); if (!k || !n || seen.has(k) || names.has(n)) return false; seen.add(k); names.add(n); return true; }).sort((a, b) => b.students - a.students || a.program.localeCompare(b.program));
}
async function students(colid, { q = '', programs: codes = [] } = {}) {
  const word = text(q).slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), list = (Array.isArray(codes) ? codes : []).map(text).filter(Boolean).slice(0, 5);
  const rows = await User.find({ colid, role: /^Student$/i, ...active, regno: { $nin: [null, ''] }, ...(list.length ? { programcode: { $in: list } } : {}), ...(word ? { $or: [{ name: new RegExp(word, 'i') }, { regno: new RegExp(word, 'i') }] } : {}) }).select('name regno program programcode').sort({ regno: 1 }).limit(60).lean();
  const seen = new Set(); return rows.map(s => ({ _id: String(s._id), name: text(s.name), regno: text(s.regno), program: text(s.program), programcode: text(s.programcode) })).filter(s => { const k = s.regno.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
async function staff(colid) { return (await User.find({ colid, role: { $not: /^Student$/i }, ...active }).select('name role department').sort({ name: 1 }).limit(2000).lean()).map(u => ({ _id: String(u._id), name: text(u.name), role: text(u.role), department: text(u.department) })); }
// The institution's own finance records: the statements will add the dummy figures to them.
async function own(colid) { const [accounts, vouchers] = await Promise.all(['account', 'voucher'].map(kind => Record.countDocuments({ colid, kind, void: false }))); return { accounts, vouchers }; }
const years = (today = engine.today()) => { const now = engine.fyOf(today), list = [now, engine.previousFY(now)]; return { list, suggested: today < `${now.slice(0, 4)}-07-01` ? list[1] : now }; };

// ---------- Calls the real page handlers without the network ----------
async function call(actor, numbering, module, view, action, body) {
  const path = `/${module}/${view}/${action}`;
  for (const layer of finance().stack) {
    if (!layer.route?.methods.post || !layer.match(path)) continue;
    let status = 200, out; const res = { status(c) { status = c; return res; }, json(o) { out = o; return res; }, set: () => res };
    await layer.route.stack[0].handle({ params: { ...layer.params }, body: JSON.parse(JSON.stringify(body)), actor, numbering, definition: contract.view(module, view), get: () => '' }, res);
    if (status >= 400) throw fail(out?.message || `The step was refused (${status})`, status);
    return out;
  }
  throw fail(`No page handler for ${path}`, 500);
}
function ctx(run, admin) {
  const { colid, tag, data: d } = run, maker = { _id: String(run._id), colid, role: 'Dummy data', name: `${tag} generator`, email: `${tag} generator` };
  d.numbers ||= {}; const numbering = type => { d.numbers[type] = (d.numbers[type] || 0) + 1; return `${tag}/${type.slice(0, 3).toUpperCase()}/${String(d.numbers[type]).padStart(3, '0')}`; };
  const go = who => (module, view, action, body) => call(who, numbering, module, view, action, body), make = go(maker), save = async (module, view, data) => (await make(module, view, 'save', { data })).row;
  const until = [engine.today(), engine.fyRange(run.financialyear).to].sort()[0];
  return { run, colid, tag, d, maker, admin, numbering, make, save, approve: go({ ...admin, colid }), until, fy: run.financialyear, k: c => `${tag}-${c}` };
}
const saveAll = async (list, fn) => { for (const x of list) await fn(x); return list.length; };
async function makeVouchers(c, list) { for (const v of list) { const row = await c.save('fa', 'vouchers', v); const l = row.lines.find(x => x.account === c.k('1010')); if (l) c.d.bank.push({ id: row._id, date: row.date, amount: engine.r2(l.debit - l.credit), reference: row.reference, narration: row.narration }); } return list.length; }
const planOf = (c, extra = {}) => C.vouchers({ tag: c.tag, fy: c.fy, until: c.until, programs: c.run.programs, staff: c.run.staff, ...extra });

const steps = [
  ['Programs, students and staff', 'Program master, User master', async c => {
    const { run, colid, tag, admin } = c, made = [];
    if (!run.existingprograms) { await Program.insertMany(run.programs.map(p => ({ colid, category: 'Dummy data', course_code: p.programcode, course_name: p.program, program_type: 'Undergraduate', duration: '3 Years', created_by: admin.email }))); made.push(many(run.programs.length, 'new program')); }
    if (!run.existingusers) {
      // These people cannot log in: the random secret is not stored anywhere else or shown, and the address does not exist.
      const people = [...run.students.map((s, i) => ({ ...s, role: 'Student', department: 'Dummy data', email: `${tag}.student${i + 1}@dummy.invalid`.toLowerCase() })), ...run.staff.map((s, i) => ({ ...s, role: 'Dummy employee', department: 'Dummy data', regno: `${tag}-EMP${i + 1}`, program: '', programcode: 'NA', isdisabled: 'Yes', email: `${tag}.employee${i + 1}@dummy.invalid`.toLowerCase() }))];
      await User.insertMany(people.map(({ _id, ...p }) => ({ _id, colid, phone: '0000000000', password: crypto.randomBytes(24).toString('hex'), admissionyear: c.fy.slice(0, 4), academicyear: c.fy, semester: '1', section: 'A', status: 1, notification: 'No', comments: `${tag} dummy data`, addedby: admin.email, ...p })));
      made.push(`${many(run.students.length, 'new student')} and ${many(run.staff.length, 'new employee')}`);
    }
    return made.length ? `${made.join(', ')} added` : `Using ${many(run.programs.length, 'program')}, ${many(run.students.length, 'student')} and ${many(run.staff.length, 'employee')} you already have`;
  }],
  ['Chart of accounts and parties', 'Financial Accounting > Chart of accounts, Party master', async c => `${await saveAll(C.accounts(c.tag), x => c.save('fa', 'accounts', x))} accounts with opening balances and trading heads, ${await saveAll(C.parties(c.tag, c.run.staff), x => c.save('fa', 'parties', x))} parties`],
  ['Cost centres, allocation rules and student strength', 'Cost Accounting', async c => {
    const { tag, fy, run } = c, centres = await saveAll(C.centres(tag, run.programs), x => c.save('cost', 'costcentres', x)), rules = await saveAll(C.allocations(tag, fy, run.programs), x => c.save('cost', 'allocations', x)), kept = new Set(); let strength = 0;
    for (const s of C.strengths(tag, fy, run.programs)) try { await c.save('cost', 'strengths', s); strength++; } catch (e) { if (e.status !== 409) throw e; kept.add(s.program); } // the institution already entered it
    return `${centres} cost centres, ${rules} allocation rules, ${strength} strength entries${kept.size ? `. Your own student strength was kept for ${[...kept].join(', ')}` : ''}`;
  }],
  ['Vouchers of the previous year', 'Financial Accounting > Voucher entry', async c => { c.d.bank = []; const fy = C.previousFY(c.fy); return `${await makeVouchers(c, planOf(c, { fy, until: engine.fyRange(fy).to, previous: true }))} vouchers in ${fy} for comparison`; }],
  ['Vouchers: April to September', 'Financial Accounting > Voucher entry', async c => `${await makeVouchers(c, planOf(c).filter(v => v.date.slice(5, 7) >= '04' && v.date.slice(5, 7) <= '09'))} payments, receipts, contra, journals and adjustments`],
  ['Vouchers: October to March', 'Financial Accounting > Voucher entry', async c => { const n = await makeVouchers(c, planOf(c).filter(v => v.date.slice(5, 7) > '09' || v.date.slice(5, 7) < '04')); return n ? `${n} vouchers` : 'These months are not here yet'; }],
  ['Corrections for the audit reports', 'Reverse journal register, Voucher modification report', async c => {
    const date = engine.fyRange(c.fy).from, reason = 'Dummy data: shown in the audit reports', entry = (narration, amount) => ({ vouchertype: 'Journal', date, reference: '', narration: `Dummy data: ${narration}`, lines: [{ account: c.k('5040'), debit: amount, costcentre: c.k('CC-ADMIN') }, { account: c.k('2001'), credit: amount }] });
    const a = await c.save('fa', 'vouchers', entry('entered twice, reversed', 4200)), b = await c.save('fa', 'vouchers', entry('amount corrected later', 3100)), x = await c.save('fa', 'vouchers', entry('entered by mistake, deleted', 900));
    await c.make('fa', 'vouchers', 'reverse', { id: a._id, date, reason });
    await c.make('fa', 'vouchers', 'save', { id: b._id, revision: b.revision, data: { ...entry('amount corrected later', 1300), reason } });
    await c.make('fa', 'vouchers', 'delete', { id: x._id, revision: x.revision, reason }); return 'One voucher reversed, one changed and one deleted';
  }],
  ['Budgets, revisions and purchase orders', 'Budgeting & Budgetary Control', async c => {
    const { tag, fy, run } = c, rows = []; let approved = 0;
    for (const { decide = 'Approve', ...b } of C.budgets(tag, fy, run.programs)) { const row = await c.save('budget', 'budgets', b); if (decide) await c.approve('budget', 'budgets', 'decide', { id: row._id, decision: decide, remarks: 'Dummy data' }); if (decide === 'Approve') { approved++; rows.push(row); } }
    const pick = code => rows.find(r => r.account === c.k(code)), up = await c.save('budget', 'revisions', { budget: pick('5010')._id, change: 25000, reason: 'Dummy data: higher electricity rate' });
    await c.approve('budget', 'revisions', 'decide', { id: up._id, decision: 'Approve', remarks: 'Dummy data' }); await c.save('budget', 'revisions', { budget: pick('5030')._id, change: 30000, reason: 'Dummy data: more journals, waiting for approval' });
    return `${approved} budgets approved, one rejected, one waiting; 2 revisions; ${await saveAll(C.commitments(tag, fy, run.programs, c.until), x => c.save('budget', 'commitments', x))} purchase orders`;
  }],
  ['Fee accounts mapping', 'Financial Accounting Dashboard > Fees mapping', async c => { const { maps, modes } = C.feeMaps(c.tag); return `${await saveAll(maps, x => c.save('desk', 'feemaps', x))} fee account rows for the fee category ${C.feeCategory(c.tag)}, ${await saveAll(modes, x => c.save('desk', 'feemodes', x))} payment modes`; }],
  ['Student fees', 'Student ledger', async c => {
    const { run, colid, admin } = c, rows = C.fees({ tag: c.tag, fy: c.fy, until: c.until, students: run.students, programs: run.programs, settled: run.existingusers }), date = d => (d ? new Date(`${d}T00:00:00Z`) : undefined);
    const saved = await Ledger.insertMany(rows.map(r => ({ ...r, colid, name: admin.name || admin.email, user: admin.email, ...Object.fromEntries(['classdate', 'duedate', 'paiddate', 'refunddate'].filter(k => r[k]).map(k => [k, date(r[k])])) })));
    c.d.fees = saved.map(r => String(r._id)); return `${saved.length} fees for ${run.students.length} students, with concessions and refunds${run.existingusers ? '. All are settled, so nobody has a balance to pay' : ' and unpaid balances'}`;
  }],
  ['Posting the fees to the accounts', 'Financial Accounting Dashboard > Post fees', async c => {
    const scope = { only: c.d.fees, number: c.numbering }, range = { financialyear: c.fy }, check = await Fees.preview(c.colid, range, scope); if (check.broken || check.unmapped || check.outside) throw fail(check.problems[0]?.problem || 'Some dummy fees could not be posted');
    const done = await Fees.post(c.maker, { ...range, token: check.token }, scope); return `${done.vouchers} vouchers for ${check.fees} fees. Your other fees were not posted`;
  }],
  ['Bank statement and reconciliation', 'Financial Accounting Dashboard > Bank reconciliation', async c => {
    const account = c.k('1010'), { from } = engine.fyRange(c.fy), ends = C.months(c.fy).map(m => C.day(m, 31)).filter(d => d <= c.until), finish = ends[Math.min(2, ends.length - 1)] || C.day(`${from.slice(0, 4)}-03`, 31), shown = ends[Math.min(3, ends.length - 1)] || finish;
    const line = (acc, date, amount, reference, description) => c.save('desk', 'bankstatement', { account: acc, date, reference, description: description.slice(0, 300), deposit: amount > 0 ? amount : 0, withdrawal: amount < 0 ? -amount : 0 });
    const pairs = [], bank = c.d.bank.filter(v => v.date < shown); let open = 0;
    for (const v of bank) { const l = await line(account, C.nextDay(v.date), v.amount, v.reference, v.narration); if (v.date <= finish) pairs.push({ lines: [l._id], vouchers: [v.id] }); else open++; }
    for (let i = 0; i < pairs.length; i += 200) await Bank.match(c.maker, account, pairs.slice(i, i + 200));
    const charge = await line(account, finish, -590, 'CHG1', 'Dummy data: bank charges'), normalize = v => finance().normalize({ actor: c.maker, numbering: c.numbering }, 'voucher', v);
    await Bank.record(c.maker, charge._id, { account: c.k('5060'), costcentre: c.k('CC-ADMIN'), narration: 'Dummy data: bank charges' }, normalize);
    const { expected } = await Bank.view(c.colid, account, finish); await Bank.finish(c.maker, account, { date: finish, balance: expected });
    return `${pairs.length + 1} lines matched and reconciled up to ${finish}${open ? `; ${open} lines left open for you to match` : ''}`;
  }],
  ['Checking the statements', 'Balance sheet, Trial balance, Cost reports', async c => { c.run.result = await results(c.run); const bad = c.run.result.checks.filter(x => !x.ok); if (bad.length) throw fail(`These figures do not agree: ${bad.map(x => x.label).join(', ')}`); return 'Every statement agrees'; }]
];

// ---------- Result: the figures of the dummy records alone ----------
async function dummyRecords(run, withVoid = false) {
  const { colid, tag } = run, rx = new RegExp(`^${tag}`, 'i'), any = new RegExp(tag, 'i'), at = [...['code', 'account', 'lines.account', 'lines.party', 'lines.costcentre', 'source', 'costcentre', 'program', 'feecategory', 'paymode', 'receivable', 'income', 'collection', 'concession', 'refundaccount'].map(k => ({ [`data.${k}`]: rx })), { 'data.targets': any }];
  const rows = await Record.find({ colid, ...(withVoid ? {} : { void: false }), $or: at }).lean(), dummy = rows.filter(r => C.owner(r.kind, r.data, tag) === 'dummy'), mixed = rows.filter(r => !r.void && C.owner(r.kind, r.data, tag) === 'mixed'), budgets = dummy.filter(r => r.kind === 'budget').map(r => String(r._id));
  return { dummy: [...dummy, ...await Record.find({ colid, kind: 'revision', ...(withVoid ? {} : { void: false }), 'data.budget': { $in: budgets } }).lean()], mixed };
}
async function results(run) {
  const { dummy } = await dummyRecords(run), of = kind => dummy.filter(r => r.kind === kind).map(r => ({ ...r.data, _id: String(r._id) })), financialyear = run.financialyear;
  const data = { accounts: of('account'), parties: of('party'), vouchers: of('voucher'), costcentres: of('costcentre'), budgets: of('budget'), revisions: of('revision'), commitments: of('commitment'), allocations: of('allocation'), strengths: of('strength') };
  const report = (m, n) => engine.report(m, n, data, { financialyear }), total = (r, label) => r.totals.find(t => t.label === label)?.value, tb = report('fa', 'trial-balance').rows, sum = (rows, k) => engine.r2(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0));
  const sheet = report('fa', 'balance-sheet'), ie = report('fa', 'income-expenditure'), trading = report('fa', 'trading-account'), cost = report('cost', 'programme-surplus').rows, states = await State.find({ colid: run.colid, ledgerid: { $in: run.data.fees || [] } }).lean(), fees = await Ledger.find({ colid: run.colid, _id: { $in: run.data.fees || [] } }).select('paid').lean(), posted = states.reduce((t, s) => t + s.paid, 0) / 100;
  const count = (label, kind) => ({ label, count: of(kind).length });
  return {
    income: total(ie, 'Income'), expenditure: total(ie, 'Expenditure'), surplus: total(ie, 'Surplus / (deficit)'), assets: total(sheet, 'Total assets'), gross: total(trading, 'Gross profit') ?? total(trading, 'Gross loss'), feespaid: posted,
    checks: [{ label: 'Trial balance: debit and credit', ok: !engine.r2(sum(tb, 'closingdr') - sum(tb, 'closingcr')) }, { label: 'Balance sheet: both sides', ok: !total(sheet, 'Difference') }, { label: 'Fees received: student ledger and accounts', ok: engine.r2(sum(fees, 'paid') - posted) === 0 }],
    programs: cost.map(r => ({ program: r.program, students: r.students, income: r.income, cost: r.totalcost, surplus: r.surplus, perstudent: r.costperstudent })),
    counts: [count('Accounts', 'account'), count('Parties', 'party'), count('Vouchers', 'voucher'), count('Cost centres', 'costcentre'), count('Allocation rules', 'allocation'), count('Student strength entries', 'strength'), count('Budgets', 'budget'), count('Budget revisions', 'revision'), count('Purchase orders', 'commitment'), count('Fee account rows', 'feemap'), count('Payment modes', 'feemode'), { label: 'Student fees', count: fees.length }, count('Bank statement lines', 'bankline'), { label: 'New programs', count: run.existingprograms ? 0 : run.programs.length }, { label: 'New students and employees', count: run.existingusers ? 0 : run.students.length + run.staff.length }]
  };
}

// ---------- Delete ----------
async function remove(run) {
  const { colid, tag } = run, { dummy, mixed } = await dummyRecords(run, true), feecategory = C.feeCategory(tag), newStudents = run.existingusers ? [] : run.students.map(s => s.regno);
  if (mixed.length) { const m = mixed[0], what = contract.kinds[m.kind]?.title || m.kind; throw fail(`${mixed.length} of your own finance ${mixed.length === 1 ? 'records uses' : 'records use'} dummy accounts, for example ${what} ${m.data.voucherno || m.data.name || m.data.pono || m.data.paymode || m.data.feecategory || m.data.account || ''}. Change or delete ${mixed.length === 1 ? 'it' : 'them'} first.`, 409); }
  const where = { colid, $or: [{ feecategory }, ...(newStudents.length ? [{ regno: { $in: newStudents } }] : [])] }, ids = [...new Set([...(run.data.fees || []), ...(await Ledger.find(where).select('_id').lean()).map(x => String(x._id))])], known = new Set(ids);
  const batches = await Batch.find({ colid, 'items.ledgerid': { $in: ids } }).select('undone date items.ledgerid').lean(), shared = batches.find(b => !b.undone && b.items.some(i => !known.has(i.ledgerid)));
  if (shared) throw fail(`The fee posting of ${shared.date} has dummy fees and your own fees together. Undo it in Financial Accounting Dashboard > Fees mapping and posting first, then post your own fees again after deleting.`, 409);
  let deleted = 0; const drop = async (M, q) => { deleted += (await M.deleteMany(q)).deletedCount; }, records = dummy.map(r => r._id);
  await drop(Ledger, where); await State.deleteMany({ colid, ledgerid: { $in: ids } }); await Batch.deleteMany({ colid, _id: { $in: batches.filter(b => b.items.every(i => known.has(i.ledgerid))).map(b => b._id) } });
  await drop(Record, { colid, _id: { $in: records } }); await Record.deleteMany({ colid, kind: 'counter', key: new RegExp(`^bank\\|${tag}-`, 'i') });
  await Audit.deleteMany({ colid, $or: [{ recordid: { $in: records.map(String) } }, { kind: 'bankmatch', label: new RegExp(`^${tag}-`) }] });
  if (!run.existingusers) await drop(User, { colid, _id: { $in: [...run.students, ...run.staff].map(s => s._id) }, email: new RegExp(`^${tag}\\..*@dummy\\.invalid$`, 'i') });
  if (!run.existingprograms) await drop(Program, { colid, course_code: { $in: run.programs.map(p => p.programcode) }, category: 'Dummy data' });
  await Run.deleteOne({ _id: run._id, colid }); return deleted;
}

// ---------- Run ----------
const size = (n, [min, max], label) => { const v = Number(n); if (!Number.isInteger(v) || v < min || v > max) throw fail(`${label} must be from ${min} to ${max}`); return v; };
const picked = (list, limit, label) => { const out = [...new Set((Array.isArray(list) ? list : []).map(text).filter(Boolean))]; if (out.length < limit[0] || out.length > limit[1]) throw fail(`Choose ${limit[0]} to ${limit[1]} ${label}`); return out; };
async function start(admin, b = {}) {
  const colid = admin.colid, y = years(), fy = text(b.financialyear), existingusers = b.existingusers, existingprograms = b.existingprograms;
  if (typeof existingusers !== 'boolean' || typeof existingprograms !== 'boolean') throw fail('Say whether to use existing users and existing programs');
  if (!y.list.includes(fy)) throw fail(`Choose the financial year ${y.list.join(' or ')}`);
  const mine = await own(colid); if ((mine.accounts || mine.vouchers || existingusers) && b.acknowledge !== true) throw fail('Tick the box to confirm that dummy figures will be added to your data');
  if (await Run.exists({ colid })) throw fail('Dummy data already exists. Delete it before generating again.', 409);
  let tag = ''; for (let i = 0; i < 20 && !tag; i++) { const t = `DUMMY${crypto.randomInt(1000, 10000)}`, rx = new RegExp(`^${t}`, 'i'); const used = await Promise.all([Program.exists({ colid, course_code: rx }), Record.exists({ colid, 'data.code': rx }), User.exists({ email: rx }), Ledger.exists({ colid, feecategory: rx }), require('../Models/ayurvedadummyrunds').exists({ colid, tag: t })]); if (!used.some(Boolean)) tag = t; }
  if (!tag) throw fail('A free code could not be found. Try again.', 409);
  let chosenPrograms, chosenStudents, chosenStaff; const newId = () => String(new (require('mongoose').Types.ObjectId)());
  if (existingprograms) { const codes = picked(b.programs, LIMIT.programs, 'programs'), all = await programs(colid); chosenPrograms = codes.map(c => all.find(p => p.programcode === c)); if (chosenPrograms.some(p => !p)) throw fail('A chosen program was not found in Program master'); chosenPrograms = chosenPrograms.map(({ program, programcode }) => ({ program, programcode })); }
  else chosenPrograms = C.PROGRAMS.slice(0, size(b.programcount, LIMIT.programs, 'Number of programs')).map((p, i) => ({ program: `${tag} ${p}`, programcode: `${tag}-PRG${i + 1}` }));
  if (existingusers) {
    const ids = picked(b.students, LIMIT.students, 'students'), staffids = picked(b.staff, LIMIT.staff, 'employees'); if ([...ids, ...staffids].some(x => !ID.test(x))) throw fail('Choose people from the lists');
    const [s, e] = await Promise.all([User.find({ colid, _id: { $in: ids }, role: /^Student$/i, ...active }).select('name regno program programcode').lean(), User.find({ colid, _id: { $in: staffids }, role: { $not: /^Student$/i }, ...active }).select('name').lean()]);
    if (s.length !== ids.length || s.some(x => !text(x.regno))) throw fail('A chosen student was not found, is inactive or has no reg no'); if (e.length !== staffids.length) throw fail('A chosen employee was not found or is inactive');
    if (new Set(s.map(x => text(x.regno).toLowerCase())).size !== s.length) throw fail('Two chosen students have the same reg no');
    const outside = existingprograms && s.find(x => !chosenPrograms.some(p => p.programcode === text(x.programcode))); if (outside) throw fail(`${outside.name} (${outside.regno}) is not in a chosen program`);
    chosenStudents = s.map(x => ({ _id: String(x._id), name: text(x.name), regno: text(x.regno), programcode: text(x.programcode) })); chosenStaff = e.map(x => ({ _id: String(x._id), name: text(x.name) }));
  } else {
    chosenStudents = Array.from({ length: size(b.studentcount, LIMIT.students, 'Number of students') }, (_, i) => { const p = chosenPrograms[i % chosenPrograms.length]; return { _id: newId(), name: `${tag} ${C.PEOPLE[i % 10]}${i > 9 ? ` ${Math.floor(i / 10) + 1}` : ''}`, regno: `${tag}-S${String(i + 1).padStart(2, '0')}`, ...p }; });
    chosenStaff = Array.from({ length: size(b.staffcount, LIMIT.staff, 'Number of employees') }, (_, i) => ({ _id: newId(), name: `${tag} Employee ${i + 1}` }));
  }
  await Run.init();
  try { return (await Run.create({ colid, tag, financialyear: fy, existingusers, existingprograms, programs: chosenPrograms, students: chosenStudents, staff: chosenStaff, createdBy: admin.email })).toObject(); }
  catch (err) { if (err.code === 11000) throw fail('Dummy data is already being generated by someone else.', 409); throw err; }
}
async function next(admin, id) {
  const colid = admin.colid, run = await Run.findOneAndUpdate({ _id: id, colid, status: 'Running', busyAt: null }, { $set: { busyAt: new Date() } }, { new: true }).lean();
  if (!run) { const now = await Run.findOne({ _id: id, colid }).lean(); if (!now) throw fail('This dummy data was deleted', 404); if (now.status !== 'Running') return now; if (Date.now() - new Date(now.busyAt) < 300000) throw fail('A step is already running. Wait a moment.', 409); // cut off by a server restart
    return Run.findOneAndUpdate({ _id: id, colid, status: 'Running' }, { $set: { status: 'Failed', busyAt: null, error: `${steps[now.step][0]}: the server stopped during this step` } }, { new: true }).lean(); }
  const [title, , work] = steps[run.step], began = Date.now(); let set;
  try { const message = await work(ctx(run, admin)), done = [...run.done, { title, message, ms: Date.now() - began }]; set = { data: run.data, done, step: done.length, ...(done.length === steps.length ? { status: 'Completed', result: run.result, finishedAt: new Date() } : {}) }; }
  // The posted fees must still be known when a step fails halfway, because deleting needs them.
  catch (err) { console.error('Finance dummy data:', title, err.message); set = { data: run.data, status: 'Failed', error: `${title}: ${err.message}` }; }
  return Run.findOneAndUpdate({ _id: run._id, colid }, { $set: { ...set, busyAt: null } }, { new: true }).lean();
}
module.exports = { LIMIT, steps, programs, students, staff, own, years, start, next, remove, results };
