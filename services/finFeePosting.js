// Student fees into the finance ledger. The student ledger is only read. For every fee we remember how much was already
// posted, so each run posts the difference, as one voucher for each day and type (charged, concession, paid, refunded).
const crypto = require('crypto');
const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds'), { State, Batch } = require('../Models/finfeepostds'), Ledger = require('../Models/ledgerstud');
const engine = require('./finLedgerEngine'), plan = require('./feeAccountingPlan'), { fail, actorName, nextNumber, tx, addVoucher } = require('./finLedgerStore');
const FIELDS = ['charged', 'concession', 'paid', 'refunded'], LABEL = { charged: 'Student fees charged', concession: 'Fee concession', paid: 'Student fees received', refunded: 'Student fees refunded' };
const text = v => String(v ?? '').trim(), low = v => text(v).toLowerCase(), rs = p => Math.round(p) / 100;
const day = d => (d && !Number.isNaN(new Date(d).getTime()) ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10) : '');
const flat = async (colid, kind) => (await Record.find({ colid, kind, void: false }).lean()).map(r => r.data);

async function lists(colid) {
  const Fees = require('../Models/fees'), get = (M, f) => M.distinct(f, { colid }), clean = l => [...new Set(l.map(text).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const [a, b, c, d, e] = await Promise.all([get(Ledger, 'feecategory'), get(Ledger, 'feeitem'), get(Ledger, 'paymode'), get(Fees, 'feecategory'), get(Fees, 'feeeitem')]);
  return { feecategory: clean([...a, ...d]), feeitem: clean([...b, ...e]), paymode: clean([...c, 'Cash', 'UPI', 'Card', 'Cheque', 'NEFT', 'Payment gateway']) };
}
// The most exact mapping wins: category and item, then category, then item, then the one for everything.
function selectMap(row, maps) {
  const rank = m => (m.feecategory ? 2 : 0) + (m.feeitem ? 1 : 0);
  return maps.filter(m => m.active !== 'No' && (!m.feecategory || low(m.feecategory) === low(row.feecategory)) && (!m.feeitem || low(m.feeitem) === low(row.feeitem))).sort((a, b) => rank(b) - rank(a))[0];
}
// Pure: what still has to be posted for one fee. row is null when the fee was deleted from the student ledger.
function movesOf(row, state, map, modes, range, fields = FIELDS) {
  const out = { moves: [], outside: 0, problem: '', unmapped: false }, now = { charged: 0, concession: 0, paid: 0, refunded: 0 };
  if (row) { try { const a = plan.amounts(row); Object.assign(now, { charged: a.amount, concession: a.concession, paid: a.paid, refunded: a.refunded }); } catch (e) { out.problem = e.message; return out; } }
  out.now = now;
  const source = { charged: row?.classdate, concession: row?.classdate, paid: row?.paiddate, refunded: row?.refunddate };
  for (const field of fields) {
    const prev = state?.[field] || 0, next = now[field]; if (prev === next) continue;
    const grows = Math.abs(next) > Math.abs(prev) && prev * next >= 0, date = grows ? day(source[field]) : range.correct;
    if (!date) { out.problem = `${LABEL[field]}: the fee has no ${field === 'paid' ? 'paid' : field === 'refunded' ? 'refund' : 'fee'} date`; continue; }
    if (date < range.from || date > range.to) { out.outside++; continue; }
    const acc = state?.acc || (map && { receivable: map.receivable, income: map.income, concession: map.concession, refund: map.refundaccount || map.income, costcentre: map.costcentre || '' });
    if (!acc) { out.unmapped = true; continue; }
    const mode = low(field === 'refunded' ? row?.refundmode : row?.paymode), bank = field === 'paid' || field === 'refunded' ? (!grows && state?.bank) || modes.get(mode) || map?.collection || state?.bank : '';
    if ((field === 'paid' || field === 'refunded') && !bank) { out.unmapped = true; continue; }
    const [debit, credit] = { charged: [acc.receivable, acc.income], concession: [acc.concession, acc.receivable], paid: [bank, acc.receivable], refunded: [acc.refund, bank] }[field];
    out.moves.push({ field, prev, next, amount: next - prev, date, debit, credit, bank, prevbank: state?.bank || '', acc, program: text(row?.program || state?.program), costcentre: acc.costcentre });
  }
  return out;
}
// Pure: the balanced lines of one voucher.
function linesOf(moves) {
  const net = new Map(), add = (account, m, paise) => { const k = [account, m.program, m.costcentre].join('|'), x = net.get(k) || { account, program: m.program, costcentre: m.costcentre, paise: 0 }; x.paise += paise; net.set(k, x); };
  for (const m of moves) { add(m.debit, m, m.amount); add(m.credit, m, -m.amount); }
  return [...net.values()].filter(x => x.paise).map(x => ({ account: x.account, debit: x.paise > 0 ? rs(x.paise) : 0, credit: x.paise < 0 ? rs(-x.paise) : 0, party: '', department: '', costcentre: x.costcentre || '', project: '', campus: '', activity: '', program: x.program, course: '', costcategory: '', costnature: '', behaviour: '', unit: '' }));
}
const typeOf = (field, total) => (field === 'charged' || field === 'concession' ? 'Journal' : !total ? 'Adjustment' : (field === 'paid') === (total > 0) ? 'Receipt' : 'Payment');
function rangeOf(b = {}) {
  const p = engine.period({ financialyear: text(b.financialyear), from: text(b.from), to: text(b.to) }), y = engine.fyRange(p.financialyear), today = engine.today();
  if (p.from < y.from || p.to > y.to) throw fail(`Choose dates inside financial year ${p.financialyear}`); if (p.from > today) throw fail('The From date cannot be after today');
  const to = p.to > today ? today : p.to; return { financialyear: p.financialyear, from: p.from, to, correct: to };
}
// patch: the mode and day of the payment being posted, used by Advanced fee collection.
// scope { only: ledger ids, number: type => voucher number } is used by the dummy data generator, which must not touch other fees.
async function compute(colid, range, scope = {}) {
  const [maps, modeRows, accountRows, states] = await Promise.all([flat(colid, 'feemap'), flat(colid, 'feemode'), flat(colid, 'account'), State.find({ colid, ...(scope.only ? { ledgerid: { $in: scope.only } } : {}) }).lean()]);
  const accounts = new Map(accountRows.map(a => [a.code, a])), modes = new Map([...modeRows.filter(m => low(m.paymode) === 'payment gateway').map(m => ['pg', m.account]), ...modeRows.map(m => [low(m.paymode), m.account])]), left = new Map(states.map(s => [s.ledgerid, s]));
  const moves = [], groups = new Map(), problems = []; let outside = 0, unmapped = 0, broken = 0, fees = 0;
  const visit = (id, row, state) => {
    const src = row || state, map = row && selectMap(row, maps), r = movesOf(row, state, map, modes, range), key = `${low(src.feecategory)}|${low(src.feeitem)}`; fees++;
    const g = groups.get(key) || { feecategory: text(src.feecategory), feeitem: text(src.feeitem), fees: 0, mapped: !!map, unmapped: 0, problems: 0, outside: 0, ...Object.fromEntries(FIELDS.flatMap(f => [[f, 0], [`posted${f}`, 0], [`new${f}`, 0]])) }; groups.set(key, g);
    g.fees++; g.mapped ||= !!map; g.outside += r.outside; outside += r.outside; for (const f of FIELDS) { g[f] += r.now?.[f] || 0; g[`posted${f}`] += state?.[f] || 0; }
    const bad = r.moves.flatMap(m => [m.debit, m.credit]).find(c => !accounts.has(c) || accounts.get(c).active === 'No'), problem = r.problem || (bad && `Account ${bad} is missing or inactive`);
    if (r.unmapped) { unmapped++; g.unmapped++; }
    if (problem) { broken++; g.problems++; if (problems.length < 500) problems.push({ _id: id, regno: text(row?.regno), student: text(row?.student), feecategory: g.feecategory, feeitem: g.feeitem, academicyear: text(row?.academicyear), problem }); }
    if (!bad) for (const m of r.moves) { g[`new${m.field}`] += m.amount; moves.push({ ledgerid: id, ...m, feecategory: g.feecategory, feeitem: g.feeitem }); }
  };
  const cursor = Ledger.find({ colid, ...(scope.only ? { _id: { $in: scope.only } } : {}) }).select('regno student feecategory feeitem academicyear amount paid concession balance refundedamount refunddate refundmode classdate paiddate paymode comments status type feetransferid feetransferretired program').lean().cursor();
  for await (const found of cursor) { const row = { ...found, ...scope.patch }, id = String(row._id); visit(id, row, left.get(id)); left.delete(id); }
  for (const [id, s] of left) if (FIELDS.some(f => s[f])) visit(id, null, s);
  moves.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : FIELDS.indexOf(a.field) - FIELDS.indexOf(b.field) || a.ledgerid.localeCompare(b.ledgerid)));
  const vouchers = []; let last; // at most 2000 fees in one voucher
  for (const m of moves) { if (!last || last.date !== m.date || last.field !== m.field || last.moves.length >= 2000) vouchers.push(last = { date: m.date, field: m.field, moves: [] }); last.moves.push(m); }
  const token = crypto.createHash('sha256').update(JSON.stringify(moves.map(m => [m.ledgerid, m.field, m.prev, m.next, m.date, m.debit, m.credit]))).digest('hex');
  return { moves, vouchers, groups: [...groups.values()], problems, broken, outside, unmapped, fees, token, accounts: accountRows, maps: maps.length };
}
async function preview(colid, b, scope) {
  const range = rangeOf(b), c = await compute(colid, range, scope), total = f => rs(c.moves.filter(m => m.field === f).reduce((t, m) => t + m.amount, 0));
  return { ...range, token: c.token, fees: c.fees, maps: c.maps, outside: c.outside, unmapped: c.unmapped, broken: c.broken, problems: c.problems, count: c.moves.length, totals: Object.fromEntries(FIELDS.map(f => [f, total(f)])),
    vouchers: c.vouchers.map(v => { const t = v.moves.reduce((n, m) => n + m.amount, 0); return { date: v.date, field: v.field, label: LABEL[v.field], vouchertype: typeOf(v.field, t), fees: v.moves.length, amount: rs(t) }; }),
    groups: c.groups.map(g => ({ ...g, ...Object.fromEntries(FIELDS.flatMap(f => [f, `posted${f}`, `new${f}`]).map(k => [k, rs(g[k])])) })).sort((x, y) => Number(x.mapped) - Number(y.mapped) || x.feecategory.localeCompare(y.feecategory) || x.feeitem.localeCompare(y.feeitem)) };
}
const LOCK = { kind: 'counter', key: 'feepost', void: false };
async function locked(actor, fn) {
  const colid = Number(actor.colid), token = crypto.randomUUID(), until = () => new Date(Date.now() + 120000).toISOString(), now = new Date().toISOString();
  await State.init(); await Batch.init();
  try { await Record.findOneAndUpdate({ colid, ...LOCK, $or: [{ 'data.until': { $lt: now } }, { 'data.until': { $exists: false } }] }, { $set: { 'data.token': token, 'data.until': until() }, $setOnInsert: { module: 'desk' } }, { upsert: true }); }
  catch (e) { if (e.code === 11000) throw fail('Fees are being posted by someone else. Try again in a few minutes.', 409); throw e; }
  const hold = async session => { const r = await Record.updateOne({ colid, ...LOCK, 'data.token': token }, { $set: { 'data.until': until() } }, { session }); if (!r.matchedCount) throw fail('The posting was taken over by someone else. Check the figures again.', 409); };
  try { return await fn(hold); } finally { await Record.updateOne({ colid, ...LOCK, 'data.token': token }, { $set: { 'data.until': '' } }); }
}
async function post(actor, b = {}, scope = {}) {
  const colid = Number(actor.colid), range = rangeOf(b);
  return locked(actor, async hold => {
    const c = await compute(colid, range, scope); if (c.token !== text(b.token)) throw fail('The fees changed after you checked them. Check again before posting.', 409);
    return write(actor, range, c, hold, scope);
  });
}
// Posts the computed vouchers; also used by Fees dashboard admin > Ledger mapping (which sets v.type, v.narration and scope.source).
async function write(actor, range, c, hold, scope = {}) {
    const colid = Number(actor.colid); if (!c.moves.length) throw fail('There is nothing new to post for these dates');
    const run = crypto.randomUUID(); let made = 0;
    try {
      for (const v of c.vouchers) {
        const total = v.moves.reduce((t, m) => t + m.amount, 0), lines = linesOf(v.moves); let voucher = null;
        if (lines.length) { voucher = engine.validateVoucher({ vouchertype: v.type || typeOf(v.field, total), date: v.date, reference: v.reference || '', narration: v.narration || `${LABEL[v.field]}: ${v.moves.length} ${v.moves.length === 1 ? 'fee' : 'fees'}`, lines, reversalof: '', reversedby: '', source: 'fees', run }, c.accounts); voucher.voucherno = scope.number ? scope.number(voucher.vouchertype) : await nextNumber(colid, voucher.financialyear, voucher.vouchertype); }
        await tx(async session => {
          await hold(session); const row = voucher && await addVoucher(actor, voucher, session, 'Fee posting');
          const r = await State.bulkWrite(v.moves.map(m => ({ updateOne: { filter: { colid, ledgerid: m.ledgerid, ...(m.prev ? { [m.field]: m.prev } : { [m.field]: { $in: [0, null] } }) }, update: { $set: { [m.field]: m.next, acc: m.acc, feecategory: m.feecategory, feeitem: m.feeitem, program: m.program, ...(m.programcode ? { programcode: m.programcode } : {}), ...(m.bank ? { bank: m.bank } : {}) } }, upsert: !m.prev } })), { session });
          if (r.matchedCount + r.upsertedCount !== v.moves.length) throw fail('The fees changed while posting. Check again.', 409);
          await Batch.create([{ colid, run, ...(scope.source ? { source: scope.source } : {}), ...(scope.ref ? { ref: scope.ref } : {}), from: range.from, to: range.to, date: v.date, field: v.field, voucherid: row ? String(row._id) : '', voucherno: voucher?.voucherno || '', vouchertype: voucher?.vouchertype || '', amount: rs(total), actor: actorName(actor), items: v.moves.map(m => ({ ledgerid: m.ledgerid, prev: m.prev, next: m.next, prevbank: m.prevbank })) }], { session });
        }); if (voucher) made++;
      }
    } catch (e) { if (made) throw fail(`${made} vouchers were posted before this problem: ${e.message} Check again to post the rest.`, e.status || 500); throw e; }
    return { run, vouchers: made, fees: c.moves.length };
}
async function runs(colid) {
  const rows = await Batch.aggregate([{ $match: { colid } }, { $sort: { createdAt: 1 } }, { $project: { items: { $size: '$items' }, run: 1, source: 1, ref: 1, from: 1, to: 1, date: 1, field: 1, voucherno: 1, voucherid: 1, vouchertype: 1, amount: 1, actor: 1, undone: 1, undoneby: 1, createdAt: 1 } }, { $group: { _id: '$run', at: { $min: '$createdAt' }, source: { $first: '$source' }, ref: { $first: '$ref' }, from: { $first: '$from' }, to: { $first: '$to' }, actor: { $first: '$actor' }, open: { $sum: { $cond: ['$undone', 0, 1] } }, fees: { $sum: '$items' }, undoneby: { $max: '$undoneby' }, vouchers: { $push: { date: '$date', field: '$field', voucherno: '$voucherno', voucherid: '$voucherid', vouchertype: '$vouchertype', amount: '$amount', undone: '$undone', fees: '$items' } } } }, { $sort: { at: -1 } }, { $limit: 300 }], { allowDiskUse: true });
  const latest = rows.find(r => r.open); return rows.map(r => ({ ...r, canundo: r === latest }));
}
// Only the latest posting can be undone, so that the remembered amounts always go back one step.
async function undo(actor, run) {
  const colid = Number(actor.colid);
  return locked(actor, async hold => {
    const latest = (await runs(colid)).find(r => r.canundo); if (!latest || latest._id !== text(run)) throw fail('Only the latest posting can be undone', 409);
    const batches = await Batch.find({ colid, run: latest._id, undone: false }).sort({ createdAt: -1, _id: -1 }).lean(), used = batches.map(b => b.voucherid).filter(Boolean);
    if (await Record.exists({ colid, kind: 'bankline', void: false, 'data.vouchers': { $in: used } })) throw fail('A voucher of this posting is matched in Bank reconciliation. Undo that match first.', 409);
    for (const b of batches) await tx(async session => {
      await hold(session); if (b.voucherid) {
        const v = await Record.findOneAndUpdate({ _id: b.voucherid, colid, void: false }, { $set: { void: true, updatedBy: actorName(actor) }, $inc: { revision: 1 } }, { session }).lean(); if (!v) throw fail(`Voucher ${b.voucherno} was changed`, 409);
        await Audit.create([{ colid, module: 'fa', kind: 'voucher', recordid: b.voucherid, label: `${b.vouchertype} ${b.voucherno}`, action: 'Delete', actor: actorName(actor), reason: 'Fee posting undone', financialyear: v.data.financialyear, before: v.data, after: null, beforeamount: v.data.amount }], { session });
      }
      await State.bulkWrite(b.items.map(i => ({ updateOne: { filter: { colid, ledgerid: i.ledgerid }, update: { $set: { [b.field]: i.prev, ...(['paid', 'refunded'].includes(b.field) ? { bank: i.prevbank || '' } : {}) } } } })), { session });
      await State.deleteMany({ colid, ledgerid: { $in: b.items.map(i => i.ledgerid) }, charged: 0, concession: 0, paid: 0, refunded: 0 }, { session });
      await Batch.updateOne({ _id: b._id }, { $set: { undone: true, undoneby: actorName(actor) } }, { session });
    });
    return { vouchers: used.length };
  });
}
// Refund requests of Fees dashboard admin and every refunded fee, with whether it is in the finance ledger.
async function refunds(colid) {
  const { Refund } = require('../Models/feesdeskds');
  const [requests, ledger] = await Promise.all([Refund.find({ colid }).select('-history -levels -denominations').sort({ requestdate: -1 }).limit(3000).lean(), Ledger.find({ colid, refundedamount: { $gt: 0 } }).select('regno student program academicyear semester feecategory feeitem paid refundedamount refunddate refundmode refundrefno').sort({ refunddate: -1 }).limit(5000).lean()]);
  const states = new Map((await State.find({ colid, ledgerid: { $in: ledger.map(l => String(l._id)) } }).select('ledgerid refunded').lean()).map(s => [s.ledgerid, s.refunded || 0]));
  return { requests: requests.map(r => ({ _id: String(r._id), refundno: r.refundno, requestdate: day(r.requestdate), student: r.student, regno: r.regno, program: r.program, amount: r.amount, requested: r.requested, state: r.state, reason: r.reason, refunddate: day(r.refunddate), paymode: r.paymode || '', reference: r.reference || r.chequenumber || '', items: (r.items || []).map(i => ({ feeitem: i.feeitem, feecategory: i.feecategory, academicyear: i.academicyear, semester: i.semester, paid: i.paid, amount: i.amount })) })),
    refunded: ledger.map(l => { const posted = rs(states.get(String(l._id)) || 0); return { _id: String(l._id), regno: l.regno, student: l.student, program: l.program || '', academicyear: l.academicyear, semester: l.semester || '', feecategory: l.feecategory || '', feeitem: l.feeitem, paid: l.paid, refunded: l.refundedamount, refunddate: day(l.refunddate), paymode: l.refundmode || '', reference: l.refundrefno || '', posted, status: posted === l.refundedamount ? 'In accounts' : posted ? 'Partly in accounts' : 'Not in accounts' }; }) };
}
async function overview(colid) {
  const { Refund } = require('../Models/feesdeskds');
  const [maps, modes, posted, last, states, refunded] = await Promise.all([Record.countDocuments({ colid, kind: 'feemap', void: false }), Record.countDocuments({ colid, kind: 'feemode', void: false }), State.aggregate([{ $match: { colid } }, { $group: { _id: null, fees: { $sum: 1 }, charged: { $sum: '$charged' }, paid: { $sum: '$paid' }, refunded: { $sum: '$refunded' } } }]), Batch.findOne({ colid, undone: false }).sort({ createdAt: -1 }).select('createdAt to').lean(), Refund.aggregate([{ $match: { colid } }, { $group: { _id: '$state', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]), Ledger.aggregate([{ $match: { colid } }, { $group: { _id: null, fees: { $sum: 1 }, paid: { $sum: '$paid' }, refunded: { $sum: '$refundedamount' } } }])]);
  const p = posted[0] || {}, l = refunded[0] || {}, st = Object.fromEntries(states.map(s => [s._id, s]));
  return { maps, modes, fees: l.fees || 0, postedfees: p.fees || 0, paid: l.paid || 0, postedpaid: rs(p.paid || 0), refunded: l.refunded || 0, postedrefunded: rs(p.refunded || 0), lastto: last?.to || '', waiting: (st.Submitted?.count || 0) + (st['In Review']?.count || 0), topay: st.Approved?.count || 0, topayamount: st.Approved?.amount || 0, refundspaid: st.Paid?.count || 0 };
}
module.exports = { day, rangeOf, compute, locked, write, lists, selectMap, movesOf, linesOf, typeOf, preview, post, runs, undo, refunds, overview };
