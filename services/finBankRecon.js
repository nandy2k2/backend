// Bank reconciliation on the finance ledger. A match joins one or more statement lines to one or more vouchers of the
// same bank account with the same total. Matching never changes the reconciled balance, only what is still open.
const crypto = require('crypto');
const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds');
const engine = require('./finLedgerEngine'), { fail, actorName, tx, addVoucher } = require('./finLedgerStore'), { r2 } = engine;
const text = v => String(v ?? '').trim(), ID = /^[a-f\d]{24}$/i;
const ids = (list, label) => { const out = [...new Set((Array.isArray(list) ? list : []).map(String))]; if (!out.length || out.length > 500 || out.some(x => !ID.test(x))) throw fail(`Select ${label}`); return out; };
const lineNet = l => r2(Number(l.deposit || 0) - Number(l.withdrawal || 0));
const voucherNet = (v, account) => r2((v.lines || []).filter(l => l.account === account).reduce((t, l) => t + Number(l.debit || 0) - Number(l.credit || 0), 0));
async function bank(colid, code) {
  const a = await Record.findOne({ colid, kind: 'account', void: false, 'data.code': text(code) }).lean();
  if (!a) throw fail('Choose a bank account'); if (a.data.subtype !== 'Bank') throw fail(`${a.data.code} is not a bank account. Its sub type must be Bank.`);
  return a.data;
}
const history = async (colid, account) => (await Record.find({ colid, kind: 'bankrecon', void: false, 'data.account': account }).sort({ 'data.date': -1 }).lean()).map(r => ({ _id: String(r._id), ...r.data, by: r.createdBy, at: r.createdAt }));
const finishedOn = async (colid, account) => (await history(colid, account))[0]?.date || '';
async function books(colid, account) {
  const [vouchers, lines] = await Promise.all([
    Record.find({ colid, kind: 'voucher', void: false, 'data.lines.account': account }).lean(), Record.find({ colid, kind: 'bankline', void: false, 'data.account': account }).lean()
  ]);
  const entries = vouchers.map(v => ({ _id: String(v._id), date: v.data.date, voucherno: v.data.voucherno, vouchertype: v.data.vouchertype, reference: v.data.reference || '', narration: v.data.narration || '', source: v.data.source || '', amount: voucherNet(v.data, account), matchid: '' })).filter(e => e.amount);
  const statement = lines.map(l => ({ _id: String(l._id), revision: l.revision, ...l.data, amount: lineNet(l.data) })), byVoucher = new Map();
  for (const l of statement) for (const v of l.vouchers || []) byVoucher.set(v, l.matchid);
  for (const e of entries) e.matchid = byVoucher.get(e._id) || '';
  const sort = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : String(a._id).localeCompare(b._id));
  return { entries: entries.sort(sort), statement: statement.sort(sort) };
}
// The reconciliation as on a date. A match counts only when all its lines and vouchers are on or before that date.
function reconcile(account, { entries, statement }, to) {
  const late = new Set([...entries, ...statement].filter(x => x.matchid && x.date > to).map(x => x.matchid)), open = x => !x.matchid || late.has(x.matchid), sum = l => r2(l.reduce((t, x) => t + x.amount, 0));
  const e = entries.filter(x => x.date <= to), s = statement.filter(x => x.date <= to), eo = e.filter(open), so = s.filter(open);
  const book = r2(engine.opening(account) + sum(e)), part = (l, test) => { const x = l.filter(test); return { count: x.length, amount: Math.abs(sum(x)) }; };
  return { to, book, notcredited: part(eo, x => x.amount > 0), notpresented: part(eo, x => x.amount < 0), bankcredits: part(so, x => x.amount > 0), bankdebits: part(so, x => x.amount < 0), expected: r2(book - sum(eo) + sum(so)), openentries: eo, openlines: so, matched: s.length - so.length, lines: s.length };
}
async function view(colid, code, to) {
  const account = await bank(colid, code), day = to || engine.today(); engine.period({ from: day, to: day });
  const [data, past] = await Promise.all([books(colid, account.code), history(colid, account.code)]), r = reconcile(account, data, day), groups = new Map();
  for (const l of data.statement) if (l.matchid) { const g = groups.get(l.matchid) || { matchid: l.matchid, lines: [], entries: [], by: l.matchedby, on: l.matchedon }; g.lines.push(l); groups.set(l.matchid, g); }
  for (const e of data.entries) if (e.matchid) groups.get(e.matchid)?.entries.push(e);
  return { account: { code: account.code, name: account.name }, ...r, groups: [...groups.values()].sort((a, b) => (a.lines[0].date < b.lines[0].date ? 1 : -1)).slice(0, 1000), history: past, finished: past[0]?.date || '' };
}
// Every change of matches for a bank account goes through this row, so two people cannot use the same line twice.
const lock = (colid, account, session) => Record.findOneAndUpdate({ colid, kind: 'counter', key: `bank|${account}`, void: false }, { $inc: { 'data.next': 1 }, $setOnInsert: { module: 'desk' } }, { upsert: true, new: true, session });
async function join(colid, actor, account, lineids, voucherids, session, made) {
  const lines = await Record.find({ _id: { $in: lineids }, colid, kind: 'bankline', void: false, 'data.account': account }).session(session).lean();
  if (lines.length !== lineids.length) throw fail('A statement line has changed. Refresh and try again.', 409);
  if (lines.some(l => l.data.vouchers?.length)) throw fail('A selected statement line is already matched', 409);
  const vouchers = made || await Record.find({ _id: { $in: voucherids }, colid, kind: 'voucher', void: false }).session(session).lean();
  if (vouchers.length !== voucherids.length) throw fail('A voucher has changed. Refresh and try again.', 409);
  if (await Record.exists({ colid, kind: 'bankline', void: false, 'data.account': account, 'data.vouchers': { $in: voucherids } }).session(session)) throw fail('A selected voucher is already matched', 409);
  const a = r2(lines.reduce((t, l) => t + lineNet(l.data), 0)), nets = vouchers.map(v => voucherNet(v.data, account)), b = r2(nets.reduce((t, x) => t + x, 0));
  if (nets.some(n => !n)) throw fail('A selected voucher does not use this bank account'); if (a !== b) throw fail(`The totals are not equal: bank ${a}, books ${b}. Difference ${r2(a - b)}.`);
  const matchid = crypto.randomUUID();
  await Record.updateMany({ _id: { $in: lineids }, colid }, { $set: { 'data.vouchers': voucherids, 'data.matchid': matchid, 'data.matchedby': actorName(actor), 'data.matchedon': new Date().toISOString() }, $inc: { revision: 1 } }, { session });
  return matchid;
}
const note = (actor, action, label, after, session) => Audit.create([{ colid: Number(actor.colid), module: 'desk', kind: 'bankmatch', recordid: label, label, action, actor: actorName(actor), reason: '', financialyear: '', before: null, after }], { session });
async function match(actor, code, pairs) {
  const colid = Number(actor.colid), account = (await bank(colid, code)).code;
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 300) throw fail('Select what to match (up to 300 at a time)');
  const list = pairs.map(p => [ids(p?.lines, 'at least one statement line'), ids(p?.vouchers, 'at least one voucher')]);
  return tx(async session => { await lock(colid, account, session); for (const [l, v] of list) await join(colid, actor, account, l, v, session); await note(actor, 'Match', `${account}: ${list.length} matched`, { account, pairs: list }, session); return list.length; });
}
async function unmatch(actor, code, matchid) {
  const colid = Number(actor.colid), account = (await bank(colid, code)).code, key = text(matchid); if (!key) throw fail('Select a match');
  return tx(async session => { await lock(colid, account, session); const r = await Record.updateMany({ colid, kind: 'bankline', void: false, 'data.account': account, 'data.matchid': key }, { $set: { 'data.vouchers': [], 'data.matchid': '', 'data.matchedby': '', 'data.matchedon': '' }, $inc: { revision: 1 } }, { session }); if (!r.matchedCount) throw fail('This match was already undone', 409); await note(actor, 'Unmatch', `${account}: match undone`, { account, matchid: key }, session); return r.matchedCount; });
}
const plain = v => text(v).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^0+/, ''), gap = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
// Suggestions only: nothing is saved until the user confirms them.
function suggest(entries, statement, days = 5) {
  const used = new Set(), out = [], free = x => !x.matchid && !used.has(x._id);
  const take = (why, lines, vouchers) => { [...lines, ...vouchers].forEach(x => used.add(x._id)); out.push({ why, lines, vouchers }); };
  for (const l of statement) if (free(l) && plain(l.reference).length >= 3) { const c = entries.filter(e => free(e) && e.amount === l.amount && plain(e.reference) === plain(l.reference) && gap(e.date, l.date) <= 180); if (c.length === 1) take('Same reference and amount', [l], c); }
  const near = (a, b) => a.amount === b.amount && gap(a.date, b.date) <= days;
  for (const l of statement) if (free(l)) { const c = entries.filter(e => free(e) && near(e, l)); if (c.length === 1 && statement.filter(x => free(x) && near(x, c[0])).length === 1) take('Same amount, close dates', [l], c); }
  for (const e of entries) if (free(e) && e.amount > 0) { const c = statement.filter(l => free(l) && l.date === e.date && l.amount > 0); if (c.length > 1 && r2(c.reduce((t, l) => t + l.amount, 0)) === e.amount && entries.filter(x => free(x) && x.date === e.date && x.amount === e.amount).length === 1) take('Deposits of the day add up', c, [e]); }
  return out;
}
async function auto(colid, code, days) {
  const n = days === undefined || days === '' ? 5 : Number(days); if (!Number.isInteger(n) || n < 0 || n > 60) throw fail('Days must be a whole number from 0 to 60');
  const account = await bank(colid, code), data = await books(colid, account.code); return suggest(data.entries, data.statement, n).slice(0, 300);
}
// Bank charges, interest and other lines that are not in the books yet. voucher() checks and numbers the entry.
async function record(actor, lineid, b, makeVoucher) {
  const colid = Number(actor.colid), [id] = ids([lineid], 'a statement line'), line = await Record.findOne({ _id: id, colid, kind: 'bankline', void: false }).lean();
  if (!line) throw fail('Statement line not found', 404); if (line.data.vouchers?.length) throw fail('This statement line is already matched', 409);
  const d = line.data, account = (await bank(colid, d.account)).code, net = lineNet(d), amount = Math.abs(net), other = text(b.account).toUpperCase(); if (!other) throw fail('Choose the other account'); if (other === account) throw fail('Choose an account other than this bank account');
  const target = await Record.findOne({ colid, kind: 'account', void: false, 'data.code': other }).select('data.subtype').lean();
  const extra = Object.fromEntries(['party', 'costcentre', 'department'].map(k => [k, text(b[k])]));
  const voucher = await makeVoucher({ vouchertype: ['Cash', 'Bank'].includes(target?.data.subtype) ? 'Contra' : net > 0 ? 'Receipt' : 'Payment', date: d.date, reference: d.reference, narration: text(b.narration) || d.description, lines: net > 0 ? [{ account, debit: amount }, { account: other, credit: amount, ...extra }] : [{ account: other, debit: amount, ...extra }, { account, credit: amount }] });
  return tx(async session => { await lock(colid, account, session); const row = await addVoucher(actor, voucher, session, 'From the bank statement'); await join(colid, actor, account, [id], [String(row._id)], session, [row.toObject()]); return { voucherno: voucher.voucherno }; });
}
async function finish(actor, code, b = {}) {
  const colid = Number(actor.colid), account = await bank(colid, code), date = text(b.date), balance = Number(b.balance);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || date > engine.today()) throw fail('Enter the statement date, not after today');
  if (text(b.balance) === '' || !Number.isFinite(balance) || Math.abs(balance) > 1e12) throw fail('Enter the closing balance shown on the bank statement');
  return tx(async session => {
    await lock(colid, account.code, session); const last = await finishedOn(colid, account.code); if (last && date <= last) throw fail(`This account is already reconciled up to ${last}. Choose a later date.`, 409);
    const r = reconcile(account, await books(colid, account.code), date), difference = r2(balance - r.expected); if (difference) throw fail(`The statement balance differs by ${difference}. Expected ${r.expected}. Upload missing statement lines or correct them first.`);
    const data = { account: account.code, date, balance: r2(balance), book: r.book, notcredited: r.notcredited, notpresented: r.notpresented, bankcredits: r.bankcredits, bankdebits: r.bankdebits };
    await Record.create([{ colid, module: 'desk', kind: 'bankrecon', key: `${account.code}|${date}`.toLowerCase(), data, createdBy: actorName(actor), updatedBy: actorName(actor) }], { session }); await note(actor, 'Reconcile', `${account.code} up to ${date}`, data, session); return data;
  });
}
async function reopen(actor, code) {
  const colid = Number(actor.colid), account = (await bank(colid, code)).code;
  return tx(async session => { await lock(colid, account, session); const last = (await history(colid, account))[0]; if (!last) throw fail('Nothing to reopen'); const r = await Record.updateOne({ _id: last._id, colid, void: false }, { $set: { void: true, updatedBy: actorName(actor) } }, { session }); if (!r.modifiedCount) throw fail('This was already reopened', 409); await note(actor, 'Reopen', `${account} up to ${last.date}`, last, session); return last.date; });
}
async function overview(colid, accounts) {
  return Promise.all(accounts.filter(a => a.subtype === 'Bank').map(async a => { const [d, done] = await Promise.all([books(colid, a.code), finishedOn(colid, a.code)]), r = reconcile(a, d, engine.today()); return { code: a.code, name: a.name, active: a.active, book: r.book, expected: r.expected, openentries: r.openentries.length, openlines: r.openlines.length, matched: r.matched, lines: r.lines, finished: done }; }));
}
module.exports = { view, match, unmatch, auto, suggest, record, finish, reopen, overview, finishedOn, reconcile };
