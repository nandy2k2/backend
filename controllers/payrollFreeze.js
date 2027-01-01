// Payroll dashboard 2 > Salary freeze and adjustment. Mounted inside payrollDashboard2.js, which checks the login and access.
const { Slip, Ledger, Log } = require('../Models/payrolldashboardds'), { Freeze, Reversal, Attempt } = require('../Models/payrollfreezeds'), HrSalary = require('../Models/hrsalary'), InsDetails = require('../Models/insdetails');
const R = require('../services/payrollRules'), T = require('../services/payrollTax'), A = require('../services/payrollAdjust');
const { text, key, round, sum } = R, TRIES = 5, WAIT = 15 * 60000;
const frozenIn = (colid, period) => Freeze.findOne({ colid, period, status: 'Frozen' }).lean();

function build(router, { run, fail, oid, checked, period, map, record, monthRows, saveDraft, variableErrors, rowsOf, tidy }) {
  const FROZEN = p => `The salary sheet of ${p.label} is frozen. Unfreeze it in Salary freeze and adjustment first.`;
  const ensureOpen = async (a, p) => { if (await frozenIn(a.colid, p.period)) throw fail(FROZEN(p), 409, { code: 'FROZEN' }); };
  // Five wrong passwords lock the person out for 15 minutes. The place is taken before the check, so many requests at once do not help.
  async function unlock(a, password) {
    const who = { colid: a.colid, user: key(a.email) }, wrong = m => fail(m, 400, { code: 'PASSWORD', errors: { password: m } }); if (!text(password)) throw wrong('Enter the freeze password');
    await Attempt.updateOne({ ...who, last: { $lt: new Date(Date.now() - WAIT) } }, { $set: { wrong: 0 } });
    const t = await Attempt.findOneAndUpdate(who, { $inc: { wrong: 1 }, $set: { last: new Date() } }, { upsert: true, new: true }).lean(); if (t.wrong > TRIES) throw fail('Too many wrong passwords. Try again after 15 minutes.', 429, { code: 'PASSWORD', errors: { password: 'Too many wrong passwords. Try again after 15 minutes.' } });
    if (!A.passwordOk(password)) { await record(a, 'Wrong freeze password', ''); throw wrong(t.wrong >= TRIES ? 'Wrong password. Try again after 15 minutes.' : `Wrong password. ${TRIES - t.wrong} ${TRIES - t.wrong === 1 ? 'try' : 'tries'} left`); }
    await Attempt.updateOne(who, { $set: { wrong: 0 } }); return true;
  }
  // The password is needed only when one of the months is frozen. Returns the frozen months.
  async function passFor(a, periods, password) { const f = await Freeze.find({ colid: a.colid, status: 'Frozen', period: { $in: periods } }).select('period').lean(); if (f.length) await unlock(a, password); return new Set(f.map(x => x.period)); }
  const reasonOf = v => { const r = text(v).slice(0, 300); if (r.length < 5) throw fail('Enter the reason (at least 5 letters)', 400, { errors: { reason: 'Enter the reason (at least 5 letters)' } }); return r; };
  const label = p => R.periodOf(p)?.label || p;

  /* ---------- month: freeze and unfreeze ---------- */
  router.get('/freeze/months', run(async (req, a) => {
    const [totals, frozen, back] = await Promise.all([Slip.aggregate([{ $match: { colid: a.colid, status: 'Processed' } }, { $group: { _id: '$period', employees: { $sum: 1 }, net: { $sum: '$net' }, paid: { $sum: '$paid' }, adjusted: { $sum: { $cond: [{ $gt: [{ $size: { $ifNull: ['$adjustments', []] } }, 0] }, 1, 0] } } } }, { $sort: { _id: -1 } }, { $limit: 36 }]), Freeze.find({ colid: a.colid }).lean(), Reversal.countDocuments({ colid: a.colid })]), by = map(frozen, f => f.period);
    return { reversals: back, months: totals.map(t => { const f = by.get(t._id); return { period: t._id, label: label(t._id), employees: t.employees, net: round(t.net), paid: round(t.paid), adjusted: t.adjusted, frozen: f?.status === 'Frozen', by: f?.status === 'Frozen' ? f.name || f.user : '', at: f?.at || null }; }) };
  }));
  router.get('/freeze/month', run(async (req, a) => {
    const p = period(req.query.period); await tidy(a); const [slips, f, rows, back, ins] = await Promise.all([Slip.find({ colid: a.colid, period: p.period, status: 'Processed' }).sort({ employee: 1 }).lean(), Freeze.findOne({ colid: a.colid, period: p.period }).lean(), monthRows(a, p), Reversal.countDocuments({ colid: a.colid, toperiod: p.period }), InsDetails.findOne({ colid: a.colid }).select('institutionname address logolink').lean()]);
    return { period: p.period, label: p.label, institution: ins || {}, freeze: f, frozen: f?.status === 'Frozen', left: rows.filter(r => r.status === 'Draft').length, reversals: back, rows: slips.map(s => ({ _id: String(s._id), empid: s.empid, employee: s.employee, department: s.department, designation: s.designation, gross: s.gross, deductions: s.deductions, net: s.net, paid: s.paid, balance: round(s.net - s.paid), busy: !!s.batchid, components: A.componentsOf(s), adjustments: s.adjustments || [], original: round(s.net - sum(s.adjustments || [], x => x.net)) })) };
  }));
  router.post('/freeze/set', run(async (req, a) => {
    const p = period(req.body.period), note = text(req.body.note).slice(0, 300); await tidy(a); if (await frozenIn(a.colid, p.period)) throw fail(`${p.label} is already frozen`, 409); if (await Slip.exists({ colid: a.colid, period: p.period, status: 'Processing' })) throw fail('Salaries of this month are being processed now. Try again in two minutes.', 409);
    const set = async () => { const s = await Slip.find({ colid: a.colid, period: p.period, status: 'Processed' }).select('gross deductions net').lean(); if (!s.length) throw fail(`No salary is processed for ${p.label} yet`, 409); return { employees: s.length, gross: sum(s, x => x.gross), deductions: sum(s, x => x.deductions), net: sum(s, x => x.net) }; }, t = await set();
    await Freeze.updateOne({ colid: a.colid, period: p.period, status: { $ne: 'Frozen' } }, { $set: { ...t, status: 'Frozen', note, user: a.email, name: a.name, at: new Date() } }, { upsert: true });
    await record(a, 'Salary sheet frozen', `${t.employees} employees, net ${t.net.toFixed(2)}${note ? `. ${note}` : ''}`, p.period); return { message: `Salary sheet of ${p.label} is frozen` };
  }));
  router.post('/freeze/open', run(async (req, a) => {
    const p = period(req.body.period), reason = reasonOf(req.body.reason); if (!await frozenIn(a.colid, p.period)) throw fail(`${p.label} is not frozen`, 409); await unlock(a, req.body.password);
    await Freeze.updateOne({ colid: a.colid, period: p.period }, { $set: { status: 'Open', openedby: a.email, openedat: new Date(), reason } }); await record(a, 'Salary sheet unfrozen', `Reason: ${reason}`, p.period); return { message: `Salary sheet of ${p.label} is open for changes` };
  }));

  /* ---------- adjustments ---------- */
  async function adjust(a, id, changes, reason, withpassword) {
    const hold = await Slip.findOneAndUpdate({ _id: id, colid: a.colid, status: 'Processed', batchid: '' }, { $set: { batchid: 'paying', claimedat: new Date() } }, { new: true }).lean(); if (!hold) throw fail('This salary is in an open NEFT file, or it is being changed. Mark the file as paid or cancel it first.', 409);
    const added = []; let hr = [];
    try {
      if (hold.payrunid) throw fail('The payment of this salary is processed. Undo it in Payroll processing first, or reverse a part in a later month.', 409);
      if (await HrSalary.exists({ colid: a.colid, payrollslipid: hold._id, paystatus: 'Settlement transferred' })) throw fail('This salary is part of a final settlement', 409);
      const n = A.planAdjust(hold, changes, { reason, user: a.email, withpassword }); if (Object.keys(n.errors).length) throw fail(Object.values(n.errors)[0], 400, { errors: n.errors }); if (n.error) throw fail(n.error, 409);
      const who = { colid: a.colid, empid: hold.empid, employee: hold.employee, department: hold.department, designation: hold.designation }, date = R.today(), like = await HrSalary.findOne({ colid: a.colid, payrollslipid: hold._id }).lean();
      for (const x of n.fresh) added.push(await Ledger.create({ ...who, date, item: `${x.source} adjustment`, group: x.group, type: x.net > 0 ? 'Earning' : 'Deduction', amount: x.net, balance: x.net, duedate: hold.duedate, source: 'Salary', period: hold.period, slipid: hold._id, remarks: `Adjustment: ${reason}`, user: a.email }));
      if (like) { const { _id, component, amount, type, paystatus, createdAt, updatedAt, __v, ...same } = like; hr = await HrSalary.insertMany(n.fresh.map(x => ({ ...same, name: a.name, user: a.email, component: `${x.source} adjustment`, amount: x.net, type: x.net > 0 ? 'Credit' : 'Deduction', paystatus: 'Pending' }))); }
      const ok = await Slip.updateOne({ _id: id, batchid: 'paying', paid: hold.paid, net: hold.net }, { $set: { adjustments: n.adjustments, lines: n.lines, gross: n.gross, deductions: n.deductions, net: n.net, batchid: '', ...(n.ctc === undefined ? {} : { ctc: n.ctc }) } }); if (!ok.modifiedCount) throw fail('This salary was changed by someone else. Refresh and try again.', 409);
      // When the lower salary equals what was already paid, the open entries cancel each other out.
      if (hold.paid > 0 && n.net === round(hold.paid)) { for (const e of await Ledger.find({ colid: a.colid, slipid: hold._id, balance: { $ne: 0 } }).lean()) await Ledger.updateOne({ _id: e._id, balance: e.balance }, { $set: { balance: 0, paid: e.amount, paydate: date, mode: 'Adjustment', reference: '' }, $push: { payments: { date, amount: e.balance, mode: 'Adjustment', reference: '', batchid: '', user: a.email } } }); await HrSalary.updateMany({ colid: a.colid, payrollslipid: hold._id, paystatus: 'Pending' }, { $set: { paystatus: 'Paid' } }); }
      await record(a, 'Salary adjusted', `${hold.employee}: ${n.fresh.map(x => `${x.source} ${x.net > 0 ? '+' : ''}${x.net.toFixed(2)}`).join(', ')}. Net ${hold.net.toFixed(2)} to ${n.net.toFixed(2)}${withpassword ? ', with password' : ''}. Reason: ${reason}`, hold.period); return { employee: hold.employee, before: hold.net, net: n.net };
    } catch (e) {
      const saved = await Slip.exists({ _id: id, 'adjustments.0': { $exists: true }, net: { $ne: hold.net } }); if (!saved) { if (added.length) await Ledger.deleteMany({ _id: { $in: added.map(x => x._id) } }); if (hr.length) await HrSalary.deleteMany({ _id: { $in: hr.map(x => x._id) } }); } throw e;
    } finally { await Slip.updateOne({ _id: id, batchid: 'paying' }, { $set: { batchid: '' } }); }
  }
  router.post('/freeze/adjust', run(async (req, a) => {
    const id = oid(req.body.slipid), s = await Slip.findOne({ _id: id, colid: a.colid, status: 'Processed' }).select('period').lean(); if (!s) throw fail('This salary is not processed. Refresh the page.', 404); const reason = reasonOf(req.body.reason);
    const f = await passFor(a, [s.period], req.body.password), r = await adjust(a, id, req.body.changes, reason, f.size > 0); return { ...r, message: `Salary of ${r.employee} changed to ${r.net.toFixed(2)}` };
  }));
  const sample = r => /@example\.com$/i.test(text(r.email));
  async function checkAdjust(raw, a, body) {
    const p = period(body.period), f = await passFor(a, [p.period], body.password), slips = map(await Slip.find({ colid: a.colid, period: p.period, status: 'Processed' }).lean(), s => key(s.empid)), plan = new Map();
    const out = rowsOf(raw).map(r => {
      const s = slips.get(key(r.email)), e = [], row = { ...r, employee: s?.employee || '', type: R.typeOf(r.type) || text(r.type), slipid: s ? String(s._id) : '' }; if (sample(r)) e.push('This is the sample row'); else if (!s) e.push(`No processed salary for ${p.label}`); else if (s.batchid) e.push('This salary is in an open NEFT file'); if (text(r.reason).length < 5) e.push('Enter the reason (at least 5 letters)');
      if (!e.length) { const t = plan.get(row.slipid) || { s, changes: [] }, n = A.planAdjust(s, [...t.changes, r], { reason: 'x', user: '' }), at = t.changes.length, mine = Object.entries(n.errors).filter(([k]) => k.startsWith(`${at}.`)); if (mine.length) e.push(mine[0][1]); else { const c = A.componentsOf(s).find(x => key(x.item) === key(r.item) && x.type === row.type); row.now = c?.amount || 0; if (R.num(r.amount) === row.now) e.push('This is already the amount'); else { t.changes.push(r); plan.set(row.slipid, t); } } }
      return { ...row, error: e.join('. ') };
    });
    for (const [id, t] of plan) { const n = A.planAdjust(t.s, t.changes, { reason: 'x', user: '' }); out.filter(r => r.slipid === id && !r.error).forEach(r => { if (n.error) r.error = n.error; else r.net = n.net; }); }
    return Object.assign(out, { withpassword: f.size > 0 });
  }
  async function saveAdjust(rows, a) {
    const by = new Map(), fault = new Map(); rows.filter(r => !r.error).forEach(r => by.set(r.slipid, [...(by.get(r.slipid) || []), r]));
    for (const [id, list] of by) try { await adjust(a, id, list.map(({ item, type, amount }) => ({ item, type, amount })), [...new Set(list.map(r => text(r.reason)))].join('; ').slice(0, 300), rows.withpassword); } catch (e) { if (!e.status) console.error('Payroll dashboard 2', e); fault.set(id, e.status ? e.message : 'Could not be saved. Try again.'); }
    return rows.map(r => { const error = r.error || fault.get(r.slipid) || ''; return { rowNumber: r.rowNumber, name: r.employee || r.email, item: r.item, status: error ? 'Failed' : 'Saved', error }; });
  }

  /* ---------- reversal of a paid salary in a later month ---------- */
  const amountIn = (r, target) => (target?.variable || []).find(v => key(v.item) === key(r.item) && v.type === 'Deduction')?.amount || 0;
  async function withTargets(a, list) { const t = list.length ? await Slip.find({ colid: a.colid, empid: { $in: [...new Set(list.map(r => r.empid))] }, period: { $in: [...new Set(list.map(r => r.toperiod))] } }).select('empid period status paid variable').lean() : [], by = map(t, s => `${s.empid}|${s.period}`); return list.map(r => { const s = by.get(`${r.empid}|${r.toperiod}`); return { ...r, _id: String(r._id), slipid: String(r.slipid), amount: amountIn(r, s), done: s?.status === 'Processed' }; }); }
  async function paidMonths(a, empid) {
    const [slips, list] = await Promise.all([Slip.find({ colid: a.colid, empid, status: 'Processed', paid: { $gt: 0 } }).sort({ period: -1 }).limit(36).lean(), Reversal.find({ colid: a.colid, empid }).lean()]), used = await withTargets(a, list);
    return slips.map(s => ({ slipid: String(s._id), period: s.period, label: label(s.period), employee: s.employee, net: s.net, paid: s.paid, items: A.componentsOf(s).filter(c => c.type === 'Earning' && c.amount > 0).map(c => { const reversed = sum(used.filter(r => r.slipid === String(s._id) && key(r.sourceitem) === key(c.item)), r => r.amount); return { item: c.item, group: c.group, amount: c.amount, reversed, left: round(c.amount - reversed), wage: A.reversalGroup(c) }; }) }));
  }
  router.get('/freeze/people', run(async (req, a) => ({ rows: (await Slip.aggregate([{ $match: { colid: a.colid, status: 'Processed', paid: { $gt: 0 } } }, { $sort: { period: -1 } }, { $group: { _id: '$empid', employee: { $first: '$employee' }, department: { $first: '$department' }, months: { $sum: 1 }, last: { $first: '$period' } } }, { $sort: { employee: 1 } }])).map(({ _id, ...r }) => ({ empid: _id, ...r, last: label(r.last) })) })));
  router.get('/freeze/paid', run(async (req, a) => ({ months: await paidMonths(a, key(req.query.empid)) })));
  router.get('/freeze/reversals', run(async (req, a) => ({ rows: (await withTargets(a, await Reversal.find({ colid: a.colid }).sort({ createdAt: -1 }).limit(1000).lean())).map(r => ({ ...r, from: label(r.period), to: label(r.toperiod), status: !r.amount ? 'Removed' : r.done ? 'Processed' : 'Waiting' })) })));
  // Checks one request and returns what will be saved. Nothing is written here.
  async function planReverse(a, { empid, from, items, to }) {
    const e = {}, month = (await paidMonths(a, empid)).find(m => m.slipid === from || m.period === from); if (!month) throw fail('This employee has no paid salary for that month', 404, { errors: { from: 'Choose a month with a paid salary' } });
    const p = R.periodOf(to); if (!p) e.to = 'Choose the month'; else if (p.period <= month.period) e.to = `Choose a month after ${month.label}`; const list = [], seen = new Set();
    (Array.isArray(items) ? items : []).slice(0, 60).forEach((x, i) => { const c = month.items.find(y => key(y.item) === key(x?.item)), amount = R.num(x?.amount); if (!c) e[`${i}.amount`] = 'This item was not paid in that month'; else if (seen.has(key(c.item))) e[`${i}.amount`] = 'This item is repeated'; else if (T.kindOf(c.item)) e[`${i}.amount`] = A.LOCKED; else if (!(amount > 0)) e[`${i}.amount`] = 'Enter an amount above 0'; else if (round(amount) > c.left) e[`${i}.amount`] = `At most ${c.left.toFixed(2)} can be reversed`; seen.add(key(c?.item)); list.push({ c, amount: round(amount || 0) }); });
    if (!list.length) e.items = 'Tick at least one item'; checked({ value: 1, errors: e });
    const [row] = await monthRows(a, p, [empid]), stop = m => { throw fail(m, 409, { errors: { to: m } }); }; if (!row) stop(`${month.employee} has no salary structure for ${p.label}`); if (row.status !== 'Draft') stop(`The salary of ${p.label} is already processed. Choose a later month.`);
    const variable = row.variable.map(v => ({ ...v })), names = []; for (const { c, amount } of list) { const item = A.reversalName(c.item, R.periodOf(month.period)), old = variable.find(v => key(v.item) === key(item)); if (old && old.type !== 'Deduction') stop(`${item} is already an earning in ${p.label}`); if (old) old.amount = round(old.amount + amount); else variable.push({ item, type: 'Deduction', amount, group: c.wage, kind: 'Variable', remarks: `Reversal of ${c.item}, ${month.label}` }); names.push({ item, source: c.item }); }
    if (variable.length > 40) stop('This month already has 40 variable items'); const bad = variableErrors(variable, row.fixed, row.ctx.settings).errors; if (Object.keys(bad).length) stop(Object.values(bad)[0]);
    const c = T.compute(row.fixed, { variable, unpaiddays: row.unpaiddays, p }, row.ctx); if (!(c.net > 0)) stop(`The salary of ${p.label} is ${row.net.toFixed(2)}, which is not enough. Reverse a part now and the rest in another month.`);
    return { p, row, month, variable, names, before: row.net, net: c.net, total: sum(list, x => x.amount) };
  }
  async function reverse(a, input, reason) {
    const n = await planReverse(a, input); for (const x of n.names) await Reversal.updateOne({ colid: a.colid, empid: n.row.empid, toperiod: n.p.period, item: x.item }, { $set: { employee: n.month.employee, slipid: n.month.slipid, period: n.month.period, sourceitem: x.source, reason, user: a.email, name: a.name } }, { upsert: true });
    await saveDraft(a, n.p, n.row, n.variable, n.row.unpaiddays); await record(a, 'Paid salary reversed', `${n.month.employee}: ${n.total.toFixed(2)} of ${n.month.label} is deducted in ${n.p.label}. Reason: ${reason}`, n.p.period); return n;
  }
  const asked = b => ({ empid: key(b.empid), from: text(b.from), items: b.items, to: text(b.to) });
  router.post('/freeze/reverse/check', run(async (req, a) => { const { before, net, total } = await planReverse(a, asked(req.body)); return { before, net, total }; }));
  router.post('/freeze/reverse', run(async (req, a) => { const reason = reasonOf(req.body.reason), q = asked(req.body); await planReverse(a, q); await passFor(a, [q.to], req.body.password); const n = await reverse(a, q, reason); return { message: `${n.total.toFixed(2)} will be deducted from ${n.month.employee} in ${n.p.label}` }; }));
  router.post('/freeze/reversal/remove', run(async (req, a) => {
    const reason = reasonOf(req.body.reason), r = await Reversal.findOne({ _id: oid(req.body.id), colid: a.colid }).lean(); if (!r) throw fail('This reversal was not found', 404); const s = await Slip.findOne({ colid: a.colid, empid: r.empid, period: r.toperiod }).lean(); if (s && s.status !== 'Draft') throw fail(`The salary of ${label(r.toperiod)} is already processed. Reverse that salary in Salary sheet first.`, 409);
    await passFor(a, [r.toperiod], req.body.password); if (s) { const ok = await Slip.updateOne({ _id: s._id, status: 'Draft' }, { $set: { variable: (s.variable || []).filter(v => key(v.item) !== key(r.item)), user: a.email } }); if (!ok.matchedCount) throw fail('This salary was just processed. Refresh the page.', 409); } await Reversal.deleteOne({ _id: r._id });
    await record(a, 'Reversal removed', `${r.employee}: ${r.item}. Reason: ${reason}`, r.toperiod); return { message: 'Reversal removed' };
  }));
  async function checkReverse(raw, a, body) {
    const list = rowsOf(raw), to = [...new Set(list.map(r => R.periodOf(r.to)?.period).filter(Boolean))]; if (list.length > 300) throw fail('Upload at most 300 rows at a time'); await passFor(a, to, body.password); const seen = new Set(), out = [];
    for (const r of list) {
      const e = [], id = [key(r.email), text(r.from), key(r.item), text(r.to)].join('|'); let n = null; if (sample(r)) e.push('This is the sample row'); else if (!R.periodOf(r.from)) e.push('Paid month: use YYYY-MM, like 2026-11'); else if (!R.periodOf(r.to)) e.push('Deduct in month: use YYYY-MM, like 2026-12'); else if (seen.has(id)) e.push('The same item is in an earlier row'); if (text(r.reason).length < 5) e.push('Enter the reason (at least 5 letters)');
      if (!e.length) { seen.add(id); try { n = await planReverse(a, { empid: key(r.email), from: text(r.from), items: [{ item: r.item, amount: r.amount }], to: text(r.to) }); } catch (x) { if (!x.status) throw x; e.push(x.message); } } out.push({ ...r, employee: n?.month.employee || '', error: e.join('. ') });
    }
    return out;
  }
  async function saveReverse(rows, a) { const out = []; for (const r of rows) { let error = r.error; if (!error) try { await reverse(a, { empid: key(r.email), from: text(r.from), items: [{ item: r.item, amount: r.amount }], to: text(r.to) }, text(r.reason).slice(0, 300)); } catch (e) { if (!e.status) console.error('Payroll dashboard 2', e); error = e.status ? e.message : 'Could not be saved. Try again.'; } out.push({ rowNumber: r.rowNumber, name: r.employee || r.email, item: r.item, status: error ? 'Failed' : 'Saved', error }); } return out; }
  router.get('/freeze/history', run(async (req, a) => ({ rows: await Log.find({ colid: a.colid, action: { $in: ['Salary sheet frozen', 'Salary sheet unfrozen', 'Salary adjusted', 'Paid salary reversed', 'Reversal removed', 'Wrong freeze password'] } }).sort({ createdAt: -1 }).limit(500).lean() })));
  async function facts(a, p) { const [f, adjusted, back] = await Promise.all([frozenIn(a.colid, p), Slip.countDocuments({ colid: a.colid, period: p, status: 'Processed', 'adjustments.0': { $exists: true } }), Reversal.find({ colid: a.colid, toperiod: p }).lean()]); return { frozen: !!f, adjusted, waiting: (await withTargets(a, back)).filter(r => r.amount && !r.done).length }; }
  return { facts, ensureOpen, frozenIn, uploads: { adjustments: [checkAdjust, saveAdjust], reversals: [checkReverse, saveReverse] } };
}
module.exports = build;
