// Advanced fee collection: a payment that was just collected goes to the accounting ledgers at once, if its ledgers are mapped.
// Fees dashboard admin > Ledger mapping is used first, then the fees mapping of Financial Accounting Dashboard.
// The payment is already saved when this runs, so a problem here never stops a collection; what is left can be posted later from Analyse and post.
const { Batch } = require('../Models/finfeepostds'), Record = require('../Models/finledgerds'), Receipt = require('../Models/counterfee2transactionds'), Post = require('./finFeePosting'), Map_ = require('./feeLedgerMapping'), { fail } = require('./finLedgerStore');
const text = v => String(v ?? '').trim(), paise = v => Math.round((Number(v) || 0) * 100), rs = p => Math.round(p) / 100;
const fyOf = day => { const y = Number(day.slice(0, 4)), s = Number(day.slice(5, 7)) >= 4 ? y : y - 1; return `${s}-${String(s + 1).slice(2)}`; };
// Only this payment is posted. Older payments of the same fee that are not in the accounts yet have another day or mode, so they wait for Analyse and post.
function trim(moves, pays) { return moves.filter(m => m.field === 'paid' && m.amount > 0 && pays.has(m.ledgerid)).map(m => { const amount = Math.min(m.amount, pays.get(m.ledgerid)); return { ...m, amount, next: m.prev + amount }; }); }
async function made(colid, ref) {
  const rows = await Batch.find({ colid, ref, undone: false }).sort({ createdAt: 1 }).lean(), ids = rows.map(r => r.voucherid).filter(Boolean), [vouchers, accounts] = await Promise.all([Record.find({ _id: { $in: ids }, colid }).select('data').lean(), ids.length ? Record.find({ colid, kind: 'account', void: false }).select('data.code data.name').lean() : []]);
  const name = new Map(accounts.map(a => [a.data.code, a.data.name])), by = new Map(vouchers.map(v => [String(v._id), v.data]));
  return rows.map(r => ({ voucherno: r.voucherno, vouchertype: r.vouchertype, date: r.date, amount: r.amount, lines: (by.get(r.voucherid)?.lines || []).map(l => ({ account: l.account, name: name.get(l.account) || l.account, debit: l.debit, credit: l.credit })) }));
}
async function run(actor, transactionid) {
  const colid = Number(actor.colid), ref = text(transactionid), receipt = ref && await Receipt.findOne({ colid, transactionid: ref }).lean(); if (!receipt) throw fail('Receipt not found', 404);
  const pays = new Map(), items = new Map(); for (const i of receipt.items || []) if (i.ledgerid) { pays.set(i.ledgerid, (pays.get(i.ledgerid) || 0) + paise(i.paidamount)); items.set(i.ledgerid, text(i.feeitem) || 'Fee'); }
  const only = [...pays.keys()], day = Post.day(receipt.paiddate), left = new Map(), book = { financialyear: day && fyOf(day), from: day, to: day }, patch = { paymode: receipt.paymode, paiddate: receipt.paiddate }; if (!only.length || !day) return { posted: 0, vouchers: [], left: [] };
  await Post.locked(actor, async hold => {
    if (await Batch.exists({ colid, ref })) return; // this receipt was posted before
    const said = `${text(receipt.student)} ${receipt.regno ? `(${text(receipt.regno)})` : ''}`.trim(), narration = `Student fees received${receipt.paymode ? ` by ${text(receipt.paymode)}` : ''}${said ? ` from ${said}` : ''}. Receipt ${ref}`, scope = { source: 'collect', ref };
    const write = async (c, moves) => { const groups = new Map(); for (const m of moves) { if (!groups.has(m.bank)) groups.set(m.bank, []); groups.get(m.bank).push(m); } const kind = new Map(c.accounts.map(a => [a.code, a.subtype]));
      await Post.write(actor, c.range || Post.rangeOf(book), { ...c, moves, vouchers: [...groups].map(([bank, list]) => ({ date: day, field: 'paid', bank, moves: list, reference: ref.slice(0, 60), narration, type: ['Cash', 'Bank'].includes(kind.get(bank)) ? 'Receipt' : 'Journal' })) }, hold, scope); for (const m of moves) left.delete(m.ledgerid); };
    for (const id of only) left.set(id, 'No ledger is mapped');
    const a = await Map_.compute(colid, book, { only, patch }), first = trim(a.moves, pays); for (const r of a.list) if (r.status !== 'Ready' && left.has(r._id) && r.reason) left.set(r._id, r.reason);
    if (first.length) await write(a, first);
    if (left.size) { const rest = [...left.keys()], b = await Post.compute(colid, Post.rangeOf(book), { only: rest, patch }), more = trim(b.moves, pays); if (more.length) await write(b, more); }
  });
  const vouchers = await made(colid, ref); return { posted: Math.round(vouchers.reduce((t, v) => t + v.amount, 0) * 100) / 100, vouchers, left: [...left].map(([id, reason]) => ({ feeitem: items.get(id), amount: rs(pays.get(id)), reason })) };
}
const wait = ms => new Promise(r => setTimeout(r, ms));
// Another posting may hold the lock for a moment, so it tries again a few times.
async function one(actor, transactionid) {
  for (let i = 0; ; i++) try { return await run(actor, transactionid); } catch (e) {
    if (e.status === 409 && i < 6) { await wait(400 + i * 200); continue; }
    if (!e.status || e.status >= 500) console.error('Fee auto posting', transactionid, e.message);
    const vouchers = await made(Number(actor.colid), text(transactionid)).catch(() => []); return { posted: vouchers.reduce((t, v) => t + v.amount, 0), vouchers, left: [], problem: e.status && e.status < 500 ? e.message : 'The entries could not be saved.' };
  }
}
// Never throws. A payment that used credit has a second receipt (…-CR), which is posted with it.
async function postReceipt(actor, transactionid) {
  const id = text(transactionid), list = [await one(actor, id)]; if (id && !id.endsWith('-CR') && await Receipt.exists({ colid: Number(actor.colid), transactionid: `${id}-CR` }).catch(() => null)) list.push(await one(actor, `${id}-CR`));
  const problem = list.map(r => r.problem).find(Boolean); return { posted: Math.round(list.reduce((t, r) => t + r.posted, 0) * 100) / 100, vouchers: list.flatMap(r => r.vouchers), left: list.flatMap(r => r.left), ...(problem ? { problem } : {}) };
}
module.exports = { trim, fyOf, postReceipt };
