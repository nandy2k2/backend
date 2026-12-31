// Cheque reconciliation: the cheques taken at the fee counters (Models/chequefeespaymentds) until the bank clears them.
// One cheque can pay several fees, so the rows with the same transactionid are handled as one cheque. The student ledger
// changes only in realise(), called by hand or by the bank statement.
const crypto = require('crypto'), Cheque = require('../Models/chequefeespaymentds'), Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds'), User = require('../Models/user');
const C = require('./creditLedger'), { text, fail, r2 } = require('./feesDeskReport'), { plainDay, today, exact } = require('./miscFees'), { range } = require('./feesReports');
const paise = C.paise, FORMAT5 = 'Counter Fee 5', CLOSED = ['Bounced', 'Returned'], LIMIT = 2000;
const shown = d => (d ? new Date(d).toISOString().slice(0, 10) : ''), plus = (d, n) => shown(+new Date(d) + n * 86400000);
const PERSON = ['student', 'regno', 'email', 'phone', 'address', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section', 'major', 'minor'], FEE = ['feegroup', 'feeitem', 'feecategory', 'feetype', 'feebook', 'cashbook'];
const uniq = l => [...new Set(l.filter(Boolean))], keyOf = r => r.transactionid || `id-${r._id}`;

/* ---------- one cheque ---------- */
const state = s => (/^pending$/i.test(text(s) || 'Pending') ? 'Pending' : /^(paid|reali[sz]ed)$/i.test(s) ? 'Realised' : text(s));
function view(rows) {
  const f = rows[0], open = rows.filter(r => state(r.status) === 'Pending'), last = open[0] || f, one = k => rows.map(r => r[k]).find(Boolean) || '', st = open.length ? (last.depositdate ? 'Deposited' : 'To deposit') : state(f.status);
  const amount = rows.reduce((t, r) => t + paise(r.chequeamount), 0) / 100;
  return { _id: keyOf(f), number: f.chequenumber || f.referenceNumber || 'No number', transactionid: f.transactionid || '', status: st, chequenumber: f.chequenumber || f.referenceNumber || '', bankname: Cheque.bankOf(f), chequedate: Cheque.chequeDateOf(f) || null, originaldate: f.originaldate || f.createdAt || null, amount, waiting: open.reduce((t, r) => t + paise(r.chequeamount), 0) / 100,
    ...Object.fromEntries(PERSON.map(k => [k, one(k)])), feeitems: uniq(rows.map(r => r.feeitem)).join(', '), items: rows.map(r => ({ _id: String(r._id), feeitem: r.feeitem || '', feegroup: r.feegroup || '', feecategory: r.feecategory || '', academicyear: r.academicyear || '', semester: r.semester || '', amount: r.chequeamount || 0, credit: r.creditamount || 0, status: state(r.status) })),
    source: f.source === 'Counter Fee 2' ? 'Counter fee' : f.source || '', misctype: f.misctype || '', depositdate: last.depositdate || null, depositbank: last.depositbank || '', depositref: last.depositref || '', depositedbyname: last.depositedbyname || '', realiseddate: one('chequerealizeddate') || null, realizedbyname: one('realizedbyname') || one('realizedby'), realisedvia: one('realisedvia'), bankreference: one('bankreference'), statementnote: one('statementnote'), credit: rows.reduce((t, r) => t + paise(r.creditamount), 0) / 100,
    closeddate: f.closeddate || null, closedreason: f.closedreason || '', feereceiptid: one('feereceiptid'), collectedbyname: f.collectedbyname || f.collectedby || '', remarks: f.remarks || '', paydetails: f.paydetails || '', stale: st === 'To deposit' && !!Cheque.chequeDateOf(f) && shown(Cheque.chequeDateOf(f)) < plus(today(), -90) };
}
function group(rows) { const by = new Map(); for (const r of rows) { const k = keyOf(r); by.has(k) ? by.get(k).push(r) : by.set(k, [r]); } return [...by.values()].map(view); }
const OPEN = { $or: [{ status: /^pending$/i }, { status: { $in: ['', null] } }] };
const all = async (colid, q = {}) => group(await Cheque.find({ colid, ...q }).select('-chequehistory').sort({ _id: -1 }).limit(60000).lean());
const openCheques = async colid => { const keys = await Cheque.find({ colid, ...OPEN }).select('transactionid').limit(60000).lean(), ids = keys.filter(k => !k.transactionid).map(k => k._id); return (await all(colid, { $or: [{ transactionid: { $in: uniq(keys.map(k => k.transactionid)) } }, { _id: { $in: ids } }] })).filter(c => c.waiting > 0); };
function query(colid, key) {
  const k = text(key), id = /^id-([a-f\d]{24})$/i.exec(k)?.[1]; if (!k || k.length > 120) throw fail('Select a cheque');
  return id ? { colid, _id: id } : { colid, transactionid: k };
}
async function get(colid, key) {
  const rows = await Cheque.find(query(colid, key)).sort({ _id: 1 }).lean(); if (!rows.length) throw fail('Cheque not found', 404);
  const seen = new Set(), history = rows.flatMap(r => r.chequehistory || []).filter(h => { const k = `${h.action}|${h.by}|${Math.floor(+new Date(h.at) / 5000)}`; return !seen.has(k) && seen.add(k); }).sort((a, b) => new Date(a.at) - new Date(b.at));
  return { ...view(rows), history };
}

/* ---------- reminders ---------- */
const BUCKETS = [['overdue', 'Cheque date has passed'], ['today', 'Deposit today'], ['tomorrow', 'Tomorrow'], ['dayafter', 'Day after tomorrow'], ['following', 'The following day'], ['later', 'Later'], ['followup', 'Deposited 7 days ago or more, not cleared']];
function bucketOf(c, t) {
  if (c.status === 'Deposited') return shown(c.depositdate) <= plus(t, -7) ? 'followup' : '';
  const due = shown(c.chequedate || c.originaldate); if (!due || due < t) return 'overdue';
  return ['today', 'tomorrow', 'dayafter', 'following'][Math.round((new Date(due) - new Date(t)) / 86400000)] || 'later';
}
function reminders(list, t = today()) {
  const sorted = [...list].sort((a, b) => shown(a.chequedate || a.originaldate).localeCompare(shown(b.chequedate || b.originaldate)));
  return BUCKETS.map(([key, label], i) => { const rows = sorted.filter(c => bucketOf(c, t) === key); return { key, label, date: i > 0 && i < 5 ? plus(t, i - 1) : '', count: rows.length, amount: rows.reduce((n, c) => n + paise(c.waiting), 0) / 100, rows: rows.slice(0, 200) }; });
}
async function alerts(colid) { return { today: today(), buckets: reminders(await openCheques(colid)) }; }
async function summary(colid) {
  const open = await openCheques(colid), since = new Date(`${today().slice(0, 7)}-01`), done = await all(colid, { status: 'Paid', chequerealizeddate: { $gte: since } }), sum = l => ({ count: l.length, amount: r2(l.reduce((t, c) => t + (c.waiting || c.amount), 0)) });
  return { held: sum(open), todeposit: sum(open.filter(c => c.status === 'To deposit')), deposited: sum(open.filter(c => c.status === 'Deposited')), realised: sum(done.filter(c => !c.waiting)), alerts: reminders(open).map(({ rows, ...b }) => b) };
}

/* ---------- list with filters (same answer as the other fee reports) ---------- */
const FIELDS = { ...Object.fromEntries(['student', 'regno', 'phone', 'email', 'academicyear', 'program', 'programcode', 'semester', 'regulation', 'chequenumber', 'bankname', 'depositbank', 'depositref', 'collectedbyname', 'realizedbyname', 'source', 'remarks'].map(k => [k, c => [c[k]]])), feeitem: c => c.items.map(i => i.feeitem), feecategory: c => c.items.map(i => i.feecategory), feegroup: c => c.items.map(i => i.feegroup), receipt: c => [c.transactionid, c.feereceiptid, c.transactionid && `CHQ-${c.transactionid}`] };
const QUICK = ['student', 'regno', 'phone', 'email', 'chequenumber', 'bankname', 'receipt'], STATES = ['To deposit', 'Deposited', 'Realised', 'Bounced', 'Returned'], DATES = { chequedate: 'chequedate', originaldate: 'originaldate', depositdate: 'depositdate', realiseddate: 'realiseddate' }, low = v => text(v).toLowerCase();
function filterList(list, b = {}) {
  if (['search', 'from', 'to'].some(k => typeof (b[k] ?? '') !== 'string')) throw fail('The search is not valid');
  const filters = b.filters ?? []; if (!Array.isArray(filters) || filters.length > 15) throw fail('Use at most 15 filters');
  for (const f of filters) { if (!f || !Object.hasOwn(FIELDS, f.field)) throw fail('Choose a valid search field'); if (typeof f.value !== 'string' || !f.value.trim()) throw fail('Enter a value for every filter'); if (!['contains', 'is'].includes(f.match ?? 'contains')) throw fail('Choose contains or is exactly'); }
  const num = (v, l) => { if (v === '' || v === undefined || v === null) return null; const n = Number(v); if (typeof v === 'object' || !Number.isFinite(n) || n < 0) throw fail(`${l} must be 0 or more`); return n; }, min = num(b.min, 'Amount from'), max = num(b.max, 'Amount to');
  if (min !== null && max !== null && min > max) throw fail('Amount from is more than amount to');
  const status = b.status || 'All'; if (status !== 'All' && !STATES.includes(status)) throw fail('Choose a valid status');
  const field = b.datefield || 'chequedate'; if (!Object.hasOwn(DATES, field)) throw fail('Choose a valid date'); range({ from: b.from, to: b.to }); // Refuses wrong dates.
  const words = text(b.search).slice(0, 100).toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const rows = list.filter(c => {
    if (words.some(w => !QUICK.some(k => FIELDS[k](c).some(v => low(v).includes(w))))) return false;
    if (filters.some(f => !FIELDS[f.field](c).some(v => (f.match === 'is' ? low(v) === low(f.value) : low(v).includes(low(f.value)))))) return false;
    if ((min !== null && c.amount < min) || (max !== null && c.amount > max)) return false;
    const d = shown(c[field]); return !((b.from && !(d >= b.from)) || (b.to && !(d && d <= b.to)));
  });
  return { rows: status === 'All' ? rows : rows.filter(c => c.status === status), field };
}
async function report(colid, b = {}) {
  const { rows, field } = filterList(await all(colid), b), sum = l => ({ count: l.length, amount: r2(l.reduce((t, c) => t + c.amount, 0)) });
  const by = pick => { const m = new Map(); for (const c of rows) for (const [k, a] of pick(c)) { const o = m.get(k || 'Not specified') || { count: 0, amount: 0 }; o.count += 1; o.amount += a; m.set(k || 'Not specified', o); } return [...m].map(([key, o]) => ({ key, label: key, count: o.count, amount: r2(o.amount) })).sort((x, y) => y.amount - x.amount).slice(0, 30); }, whole = k => by(c => [[c[k], c.amount]]);
  const days = new Map(); for (const c of rows) { const d = shown(c[field]); if (d) { const o = days.get(d) || { count: 0, amount: 0 }; o.count += 1; o.amount += c.amount; days.set(d, o); } }
  rows.sort((a, c) => (c.waiting > 0) - (a.waiting > 0) || (a.waiting > 0 ? shown(a[field]).localeCompare(shown(c[field])) : shown(c[field]).localeCompare(shown(a[field]))));
  return { limit: LIMIT, truncated: rows.length > LIMIT, totals: { ...sum(rows), students: new Set(rows.map(c => c.regno)).size }, states: Object.fromEntries(STATES.map(s => [s, sum(rows.filter(c => c.status === s))])), daily: [...days].sort((a, b2) => a[0].localeCompare(b2[0])).map(([day, o]) => ({ day, count: o.count, amount: r2(o.amount) })), groups: { status: whole('status'), bankname: whole('bankname'), feeitem: by(c => c.items.map(i => [i.feeitem, i.amount])), programcode: whole('programcode') }, rows: rows.slice(0, LIMIT) };
}
async function values(colid, field, term) { if (!Object.hasOwn(FIELDS, field)) throw fail('Choose a valid search field'); const q = low(term).slice(0, 100); return uniq((await all(colid)).flatMap(FIELDS[field]).map(text)).filter(v => v.toLowerCase().includes(q)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(0, 50); }

/* ---------- changing a cheque that waits ---------- */
const note = (actor, action, remarks = '') => ({ action, by: actor.email, byname: actor.name, remarks, at: new Date() });
const keysOf = (list, most = 100) => { const keys = [...new Set((Array.isArray(list) ? list : []).map(text))].filter(Boolean); if (!keys.length) throw fail('Select at least one cheque'); if (keys.length > most) throw fail(`Select at most ${most} cheques at a time`); return keys; };
async function waiting(colid, key) { const c = await get(colid, key); if (!c.waiting) throw fail(`This cheque is already ${c.status.toLowerCase()}`, 409); return c; }
async function change(colid, key, set, history, unset) { const r = await Cheque.updateMany({ $and: [query(colid, key), OPEN] }, { $set: set, ...(unset ? { $unset: unset } : {}), $push: { chequehistory: history } }); if (!r.matchedCount) throw fail('This cheque changed. Open it again.', 409); return get(colid, key); }
async function edit(actor, key, b = {}) {
  const colid = Number(actor.colid), chequenumber = text(b.chequenumber), bankname = text(b.bankname), chequedate = plainDay(b.chequedate, 'cheque date'); await waiting(colid, key);
  if (!/^\d{6,10}$/.test(chequenumber)) throw fail('Enter the cheque number (6 to 10 digits)'); if (bankname.length < 2 || bankname.length > 100) throw fail('Enter the bank of the cheque');
  return change(colid, key, { chequenumber, bankname, chequedate, paydetails: `Bank name: ${bankname}; Cheque date: ${shown(chequedate)}` }, note(actor, 'Details corrected', `${chequenumber}, ${bankname}, ${shown(chequedate).split('-').reverse().join('/')}`));
}
async function each(keys, fn) {
  const results = [];
  for (const key of keys) { try { const c = await fn(key); results.push({ key, ok: true, student: c.student, chequenumber: c.chequenumber, amount: c.amount, credit: c.credit || 0, receiptid: c.feereceiptid || '' }); } catch (e) { if (e.status === 503) throw e; if (!e.status) console.error('Cheque', e.message); results.push({ key, ok: false, error: e.status ? e.message : 'This cheque could not be saved' }); } }
  return { results, saved: results.filter(r => r.ok).length };
}
async function deposit(actor, b = {}) {
  const colid = Number(actor.colid), keys = keysOf(b.keys), depositbank = text(b.depositbank), depositref = text(b.depositref);
  if (b.undo) return each(keys, async key => { await waiting(colid, key); return change(colid, key, {}, note(actor, 'Deposit removed'), { depositdate: 1, depositbank: 1, depositref: 1, depositedbyname: 1 }); });
  const date = C.day(b.depositdate); if (depositbank.length < 2 || depositbank.length > 100) throw fail('Enter the bank account where the cheque was deposited'); if (depositref.length > 60) throw fail('The deposit slip number is too long');
  return each(keys, async key => { const c = await waiting(colid, key); if (c.chequedate && shown(date) < shown(c.chequedate)) throw fail(`Cheque ${c.chequenumber} is dated ${shown(c.chequedate).split('-').reverse().join('/')}. It cannot be deposited earlier.`); return change(colid, key, { depositdate: date, depositbank, depositref, depositedbyname: actor.name }, note(actor, 'Deposited', [depositbank, depositref].filter(Boolean).join(', '))); });
}
async function close(actor, key, b = {}) {
  const colid = Number(actor.colid), status = CLOSED.find(s => s === b.status), reason = text(b.reason), date = C.day(b.date), c = await waiting(colid, key); if (!status) throw fail('Choose bounced or returned'); if (reason.length < 5 || reason.length > 300) throw fail('Write the reason (5 to 300 letters)');
  if (status === 'Bounced' && c.chequedate && shown(date) < shown(c.chequedate)) throw fail('A cheque cannot bounce before its date');
  return change(colid, key, { status, closedreason: reason, closeddate: date }, note(actor, status, reason));
}

/* ---------- realise: the only place that posts to the ledger ---------- */
async function accountsOf(colid, b) {
  const debit = text(b?.debitaccount), credit = text(b?.creditaccount); if (!debit && !credit) return null; if (!debit || !credit) throw fail('Choose both the debit and the credit account, or leave both empty'); if (debit === credit) throw fail('The debit and credit accounts must be different');
  if (![debit, credit].every(x => /^[a-f\d]{24}$/i.test(x))) throw fail('Choose the accounts from the list');
  const Account = require('../Models/accountds'), [d, c] = await Promise.all([debit, credit].map(_id => Account.findOne({ _id, colid }).lean())); if (!d || !c) throw fail('Choose the accounts from the list'); return { debit: d, credit: c };
}
async function realise(actor, key, { date, remarks = '', via = 'Manual', bankreference = '', statementnote = '', accounts = null } = {}) {
  const colid = Number(actor.colid), changed = [], day = C.day(date); let receiptid = ''; if (remarks.length > 300) throw fail('Remarks can have at most 300 letters');
  await C.tx(async session => {
    changed.length = 0; receiptid = ''; const at = new Date(), found = await Cheque.find(query(colid, key)).sort({ _id: 1 }).session(session).lean(); if (!found.length) throw fail('Cheque not found', 404);
    const rows = found.filter(r => state(r.status) === 'Pending'), f = rows[0]; if (!rows.length) throw fail(`This cheque is already ${state(found[0].status).toLowerCase()}`, 409);
    const dated = Cheque.chequeDateOf(f); if (dated && shown(day) < shown(dated)) throw fail(`The cheque is dated ${shown(dated).split('-').reverse().join('/')}. Choose that day or later.`);
    const txid = `CHQR-${colid}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`, items = [], after = new Map(), journals = []; let over = 0;
    for (const r of rows) {
      const p = paise(r.chequeamount); let l = /^[a-f\d]{24}$/i.test(r.ledgerid) ? await Ledger.findOne({ _id: r.ledgerid, colid }).session(session).lean() : null;
      if (!l && r.newledger) l = (await Ledger.create([{ _id: r.ledgerid, colid, name: r.student, user: r.email || r.regno, ...Object.fromEntries(['student', 'regno', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', ...FEE].map(k => [k, r[k]])), amount: p / 100, paid: 0, balance: p / 100, concession: 0, type: 'Miscellaneous', comments: r.remarks || '', classdate: at, status: 'Active', approvalhistory: [] }], { session }))[0].toObject();
      if (!l) throw fail(`${r.feeitem || 'A fee'} is no longer in the student ledger, so this cheque cannot be posted`, 409);
      const paid0 = paise(l.paid), bal0 = Math.max(0, paise(l.balance)), apply = l.examformarchiveid || l.programtransferid ? 0 : Math.min(p, bal0), extra = p - apply; over += extra;
      if (apply) {
        const now = { paid: (paid0 + apply) / 100, balance: (bal0 - apply) / 100 };
        const done = await Ledger.updateOne({ _id: l._id, colid, paid: l.paid ?? null, balance: l.balance }, { $set: { ...now, paiddate: day, paymode: 'Cheque', paydetails: r.paydetails || r.chequenumber || r.referenceNumber || '', feecounter: r.collectedby || actor.email, cheque: (paise(l.cheque) + apply) / 100, ...(now.balance <= 0 ? { status: 'paid' } : {}) },
          // Counter Fee 5 looks for this action and cheque id when it makes its own receipt.
          $push: { approvalhistory: { action: 'Cheque Realized', chequeid: String(r._id), transactionid: r.transactionid, user: actor.email, remarks: remarks || r.remarks, date: at, originaldate: r.originaldate, chequerealizeddate: day, amountreceived: apply / 100, oldpaid: paid0 / 100, newpaid: now.paid, oldbalance: bal0 / 100, newbalance: now.balance } } }, { session });
        if (done.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
        items.push({ ledgerid: String(l._id), ...Object.fromEntries([...PERSON, ...FEE].map(k => [k, r[k] || ''])), ...(r.noofitems ? { noofitems: r.noofitems, unitamount: r.unitamount } : {}), amount: Number(l.amount) || 0, previouspaid: paid0 / 100, previousbalance: bal0 / 100, paidamount: apply / 100, newpaid: now.paid, newbalance: now.balance });
        after.set(String(r._id), { newpaid: now.paid, newbalance: now.balance }); changed.push(l._id);
        if (accounts && !await require('./feeAccounting').isEnabled(l)) for (const type of ['Debit', 'Credit']) { const a = accounts[type.toLowerCase()]; journals.push({ name: actor.name || 'NA', user: actor.email, colid, year: r.academicyear || 'NA', accgroup: a.accountgroup || 'NA', account: a.account || 'NA', acctype: a.acctype || 'Asset', transaction: `Cheque reconciliation ${r.chequenumber || ''}`.trim(), transactionref: bankreference || txid, subledger: r.student || r.regno || '', cogs: 'No', activitydate: day, amount: apply / 100, debit: type === 'Debit' ? apply / 100 : 0, credit: type === 'Credit' ? apply / 100 : 0, type, student: r.student, regno: r.regno, status1: 'Active', comments: `Cheque reconciliation. Receipt ${txid}` }); }
      }
      if (extra) after.set(String(r._id), { ...(after.get(String(r._id)) || {}), creditamount: extra / 100 });
    }
    const posted = f.source !== FORMAT5 && items.length > 0;
    if (over) { // The fee was paid some other way meanwhile. The bank has the money, so what is left becomes the student's credit.
      const s = await User.findOne({ colid, regno: exact(f.regno), role: /^student$/i }).session(session).lean(); if (!s) throw fail('The fee is already paid and the student was not found for the credit ledger', 409);
      await C.add({ colid, ...C.identity(s, ''), ...Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, text(f[k]) || text(s[k])])), feegroup: 'Ad hoc fee', feecategory: f.feecategory || 'Fees', feeitem: f.feeitem || 'Fees', amount: over / 100, paymode: 'Cheque', chequenumber: f.chequenumber || '', reference: '', paydetails: f.paydetails || '', remarks: 'Cheque amount above the fee balance', datepaid: day, source: 'Cheque', sourceref: `cheque:${colid}:${txid}`, collectedby: actor.email, collectedbyname: actor.name }, s, session, `${txid}-CR`);
    }
    if (posted) await Receipt.create([{ colid, transactionid: txid, ...(f.misctype ? { misctype: f.misctype } : {}), paiddate: day, paymode: 'Cheque', referenceNumber: f.referenceNumber && f.referenceNumber !== f.paydetails ? f.referenceNumber : f.chequenumber || '', chequenumber: f.chequenumber || '', paydetails: f.paydetails || '', remarks: remarks || f.remarks || '', transactionremarks: remarks || f.remarks || '', collectedby: f.collectedby || actor.email, collectedbyname: f.collectedbyname || actor.name, totalpaid: items.reduce((t, i) => t + paise(i.paidamount), 0) / 100, ...Object.fromEntries(PERSON.map(k => [k, f[k] || ''])), items }], { session });
    if (posted && rows.some(r => r.accounts)) receiptid = txid;
    for (const r of rows) {
      const done = await Cheque.updateOne({ _id: r._id, colid, status: r.status ?? null }, { $set: { status: 'Paid', chequerealizeddate: day, realizedby: actor.email, realizedbyname: actor.name || actor.email, realisedvia: via, bankreference, statementnote: statementnote.slice(0, 500), ...(remarks ? { remarks } : {}), ...(posted ? { feereceiptid: txid } : over ? { feereceiptid: `${txid}-CR` } : {}), ...(after.get(String(r._id)) || {}) }, $push: { chequehistory: note(actor, via === 'Manual' ? 'Realised by hand' : 'Realised from the bank statement', [remarks, over && `₹${over / 100} moved to the credit ledger`].filter(Boolean).join('. ')) } }, { session });
      if (done.matchedCount !== 1) throw fail('This cheque changed. Open it again.', 409);
    }
    if (journals.length) await require('../Models/mjournal2').insertMany(journals, { session });
  });
  await C.afterLedger(changed);
  // The accounting entries of a cheque taken in Advanced fee collection. The older journal above is used only when its accounts were chosen.
  if (receiptid && !accounts) await require('./feeAutoPost').postReceipt(actor, receiptid);
  return get(colid, key);
}
async function accept(actor, b = {}) { const keys = keysOf(b.keys), date = text(b.realiseddate), remarks = text(b.remarks), accounts = await accountsOf(Number(actor.colid), b); C.day(date); return each(keys, key => realise(actor, key, { date, remarks, accounts })); }

/* ---------- bank statement ---------- */
const digits = v => text(v).replace(/\D/g, '').replace(/^0+/, ''), words = v => text(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean), DROP = ['bank', 'ltd', 'limited', 'the', 'of', 'branch'];
function sameBank(a, b) { // SBI = State Bank of India, HDFC = HDFC Bank Ltd
  const x = words(a), y = words(b); if (!x.length || !y.length) return false;
  const core = l => l.filter(w => !DROP.includes(w)).join(''), first = l => l.map(w => w[0]).join(''), short = l => [first(l), first(l.filter(w => !['of', 'the', 'ltd', 'limited', 'branch'].includes(w)))].filter(s => s.length > 2);
  if (x.join('') === y.join('') || (core(x) && core(x) === core(y))) return true;
  const has = (l, m) => (l.length === 1 || (l.length === 2 && l[1] === 'bank')) && short(m).includes(l[0]); return has(x, y) || has(y, x);
}
function bankIn(description, bank) { const d = words(description), b = words(bank), core = b.filter(w => !DROP.includes(w)), first = [b, b.filter(w => !['of', 'the', 'ltd', 'limited', 'branch'].includes(w))].map(l => l.map(w => w[0]).join('')).filter(s => s.length > 2); if (core.join('') === 'india') return /(^|[^a-z])boi([^a-z]|$)/i.test(text(description)) || /(?<!state |union |central )bank of india/.test(d.join(' ')); // Not State, Union or Central Bank of India.
  return b.length > 0 && ((core.length > 0 && ` ${d.filter(w => !DROP.includes(w)).join(' ')} `.includes(` ${core.join(' ')} `)) || d.some(w => first.includes(w))); }
const amountOf = v => { const s = text(v).replace(/[₹,\s]|cr\.?$|inr|rs\.?/gi, ''); return s === '' ? 0 : Number(s); };
function matchStatement(list, cheques, pdc = new Set(), now = today()) {
  if (!Array.isArray(list) || !list.length || list.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to check'); if (list.length > 2000) throw fail('Upload at most 2,000 rows at a time');
  const by = new Map(), used = new Set(); for (const c of cheques) { const n = digits(c.chequenumber); if (n.length > 2) by.has(n) ? by.get(n).push(c) : by.set(n, [c]); }
  const brief = c => ({ chequenumber: c.chequenumber, bankname: c.bankname, amount: c.amount, student: c.student, regno: c.regno, feeitems: c.feeitems, chequedate: shown(c.chequedate), status: c.status });
  const rows = list.map((raw, i) => {
    const row = { rowNumber: Number(raw.rowNumber) || i + 2, ...Object.fromEntries(['date', 'chequenumber', 'bankname', 'amount', 'description', 'reference'].map(k => [k, text(raw[k]).slice(0, 500)])) }, money = amountOf(row.amount), out = (status, extra = {}) => ({ ...row, amount: Number.isFinite(money) ? money : row.amount, status, keys: [], ...extra });
    if (!Number.isFinite(money)) return out('Check the row', { note: 'The amount is not a number' }); if (money <= 0) return out('Not a deposit', { note: 'No amount was received in this row' });
    const typed = digits(row.chequenumber), known = typed ? [typed] : uniq((row.description.match(/\d+/g) || []).map(digits)).filter(n => by.has(n) || pdc.has(n)); if (!known.length) return out('Not found', { note: typed || row.chequenumber ? 'No cheque has this number' : 'No cheque number in this row' });
    row.chequenumber = row.chequenumber || known[0]; const found = known.flatMap(n => by.get(n) || []), open = found.filter(c => c.waiting > 0), P = paise(money);
    if (!open.length) { const old = found.find(c => paise(c.amount) === P) || found[0]; if (old) return out(old.status === 'Realised' ? 'Already realised' : 'Closed cheque', { cheque: brief(old), note: old.status === 'Realised' ? `Realised on ${shown(old.realiseddate).split('-').reverse().join('/')}` : `This cheque is marked as ${old.status.toLowerCase()}` }); return out(known.some(n => pdc.has(n)) ? 'PDC cheque' : 'Not found', { note: known.some(n => pdc.has(n)) ? 'This is a post-dated cheque. Mark it as realised in the PDC report.' : 'No cheque has this number' }); }
    const says = c => (!c.bankname ? '?' : row.bankname ? (sameBank(row.bankname, c.bankname) ? 'yes' : 'no') : bankIn(row.description, c.bankname) ? 'yes' : '?'), equal = open.filter(c => paise(c.amount) === P || paise(c.waiting) === P), yes = equal.filter(c => says(c) === 'yes');
    let pick = yes.length === 1 ? yes : !yes.length && equal.length === 1 ? equal : [];
    if (!equal.length) { const same = open.filter(c => says(c) !== 'no' && open.every(x => !x.bankname || !c.bankname || sameBank(x.bankname, c.bankname))); if (same.length > 1 && same.reduce((t, c) => t + paise(c.waiting), 0) === P) pick = same; else return out('Amount differs', { cheque: brief(open[0]), note: `The cheque is for ₹${open[0].amount.toLocaleString('en-IN')}` }); }
    if (!pick.length) return out('Several match', { cheque: brief(equal[0]), note: `${equal.length} cheques have this number and amount. Accept the right one in Cheques held.` });
    const keys = pick.map(c => c._id), cheque = { ...brief(pick[0]), amount: pick.reduce((t, c) => t + paise(c.waiting), 0) / 100, ...(pick.length > 1 ? { student: uniq(pick.map(c => c.student)).join(', '), feeitems: uniq(pick.map(c => c.feeitems)).join(', ') } : {}) };
    let day; try { day = shown(plainDay(row.date, 'date')); } catch { return out('Check the row', { cheque, note: 'The date is missing or not valid' }); }
    if (day > now) return out('Check the row', { cheque, note: 'The date is in the future' }); const dated = pick.map(c => shown(c.chequedate)).sort().pop(); if (dated && day < dated) return out('Check the row', { cheque, note: `The date is before the cheque date ${dated.split('-').reverse().join('/')}` });
    const bank = pick.map(says); if (bank.every(b => b === 'yes')) return out('Matched', { keys, cheque });
    return out('Check bank', { keys, cheque, note: bank.includes('no') ? `The cheque is of ${pick[bank.indexOf('no')].bankname}` : row.bankname ? 'No bank is saved with this cheque' : 'The statement does not name the bank' });
  });
  // Sure matches take their cheque first, so a row with another bank never blocks the right one.
  const again = new Set(); for (const s of ['Matched', 'Check bank']) rows.forEach((r, i) => { if (r.status !== s) return; if (r.keys.some(k => used.has(k))) again.add(i); else r.keys.forEach(k => used.add(k)); });
  return rows.map((r, i) => (again.has(i) ? { ...r, status: 'Repeated', keys: [], note: 'Another row of this file has the same cheque' } : r));
}
async function check(colid, rows) { const pdc = await require('../Models/feesdeskds').Pdc.find({ colid, status: 'Pending' }).select('chequenumber').lean(); return matchStatement(rows, await all(colid), new Set(pdc.map(p => digits(p.chequenumber)))); }
async function reconcile(actor, b = {}) {
  const colid = Number(actor.colid), accounts = await accountsOf(colid, b), rows = await check(colid, b.rows), sure = new Set((Array.isArray(b.rows) ? b.rows : []).map((r, i) => (r.confirmed === true ? Number(r.rowNumber) || i + 2 : 0))), results = []; if (rows.length > 200) throw fail('Post at most 200 rows at a time');
  for (const r of rows) {
    if (r.status !== 'Matched' && !(r.status === 'Check bank' && sure.has(r.rowNumber))) { results.push({ ...r, saved: false }); continue; }
    try { let last; for (const key of r.keys) last = await realise(actor, key, { date: r.date, via: 'Bank statement', bankreference: r.reference, statementnote: r.description, accounts }); results.push({ ...r, status: 'Posted', saved: true, note: last.credit ? `₹${last.credit} moved to the credit ledger` : '', receiptid: last.feereceiptid }); }
    catch (e) { if (e.status === 503) throw e; if (!e.status) console.error('Bank reconciliation', e.message); results.push({ ...r, status: 'Not posted', saved: false, note: e.status ? e.message : 'This row could not be posted' }); }
  }
  return { results, saved: results.filter(r => r.saved).length };
}
const accounts = async colid => (await require('../Models/accountds').find({ colid }).select('account accountgroup acctype').sort({ account: 1 }).limit(3000).lean()).filter(a => a.account);
module.exports = { view, group, reminders, filterList, sameBank, bankIn, matchStatement, all, get, alerts, summary, report, values, edit, deposit, close, realise, accept, check, reconcile, accounts };
