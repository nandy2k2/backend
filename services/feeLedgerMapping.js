// Fees dashboard admin > Ledger mapping. Every payment goes straight to two ledgers: the ledger of the payment mode is debited
// and the ledger of the fee head is credited (a refund is the other way round). Mapping is program wise.
// What was already posted is remembered by finFeePosting, shared with Financial Accounting Dashboard, so nothing is posted twice.
const crypto = require('crypto');
const Map_ = require('../Models/feeledgermapds'), Record = require('../Models/finledgerds'), Ledger = require('../Models/ledgerstud'), Program = require('../Models/mprograms'), Fees = require('../Models/fees'), User = require('../Models/user');
const { State } = require('../Models/finfeepostds'), Post = require('./finFeePosting'), { fail } = require('./finLedgerStore');
const word = v => (['string', 'number'].includes(typeof v) ? String(v) : '').trim().replace(/\s+/g, ' '), low = v => word(v).toLowerCase(), rs = p => Math.round(p) / 100, natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const FIELDS = ['paid', 'refunded'], MODES = ['Cash', 'UPI', 'Card', 'Cheque', 'NEFT', 'RTGS', 'Payment gateway'], NOMODE = '(no payment mode)';
const keyOf = m => [m.type, low(m.programcode), low(m.feeitem), low(m.paymode)].join('|'), isCash = a => ['Cash', 'Bank'].includes(a?.subtype);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const accountsOf = async colid => (await Record.find({ colid, kind: 'account', void: false }).select('data').lean()).map(r => r.data).sort((a, b) => natural(a.code, b.code));
// Why a ledger cannot be used, or ''.
function ledgerError(type, code, accounts) {
  const a = accounts.get(word(code)); if (!word(code)) return 'Choose the ledger'; if (!a) return `Ledger ${word(code)} is not in the chart of accounts`; if (a.active === 'No') return `Ledger ${a.code} is inactive`;
  if (type === 'fee' && isCash(a)) return `${a.name} is a cash or bank ledger. Choose an income or liability ledger for a fee head.`;
  if (type === 'fee' && a.nature === 'Expenditure') return `${a.name} is an expenditure ledger. Choose an income or liability ledger for a fee head.`;
  if (type === 'mode' && !['Asset', 'Liability'].includes(a.nature)) return `${a.name} is ${/^[aeiou]/i.test(a.nature) ? 'an' : 'a'} ${low(a.nature)} ledger. Choose cash, bank or another asset or liability ledger for a payment mode.`;
  return '';
}
// The closest mapping wins: this program first, then all programs. For a mode, the one for this fee head comes before the one for all fee heads.
function finder(maps, accounts) {
  const m = new Map(maps.map(x => [keyOf(x), x])), ok = x => x && !ledgerError(x.type, x.account, accounts);
  const pick = list => { for (const [programcode, feeitem, paymode, type] of list) { const x = m.get(keyOf({ type, programcode, feeitem, paymode })); if (ok(x)) return { account: x.account, from: low(x.programcode) ? 'program' : 'all', feeitem: x.feeitem, id: String(x._id || '') }; } return null; };
  // Online payments are saved as PG; they may be mapped under either name.
  const alias = f => (code, item, mode) => f(code, item, mode) || (low(mode) === 'pg' ? f(code, item, 'Payment gateway') : null);
  return { own: x => m.get(keyOf(x)), fee: (code, item) => pick([...(low(code) ? [[code, item, '', 'fee']] : []), ['', item, '', 'fee']]), mode: alias((code, item, mode) => pick([...(low(code) ? [[code, item, mode, 'mode'], [code, '', mode, 'mode']] : []), ['', item, mode, 'mode'], ['', '', mode, 'mode']])) };
}
// Program code of a fee: its own code, else the program name, else the student's program.
async function programsOf(colid) {
  const rows = await Program.find({ colid }).select('program programcode year').sort({ year: 1 }).lean(), byCode = new Map(), byName = new Map();
  for (const p of rows) if (word(p.programcode)) { byCode.set(low(p.programcode), { programcode: word(p.programcode), program: word(p.program) || word(p.programcode) }); if (word(p.program)) { const k = low(p.program); byName.set(k, byName.has(k) && low(byName.get(k)) !== low(p.programcode) ? '' : word(p.programcode)); } }
  return { byCode, byName };
}
const codeOf = (row, { byName }, students) => word(row.programcode) || byName.get(low(row.program)) || students.get(low(row.regno)) || '';
async function studentsOf(colid, regnos) {
  const out = new Map(), list = [...new Set(regnos.filter(Boolean))];
  for (let i = 0; i < list.length; i += 5000) for (const u of await User.find({ colid, regno: { $in: list.slice(i, i + 5000) } }).select('regno programcode').lean()) if (word(u.programcode)) out.set(low(u.regno), word(u.programcode));
  return out;
}

/* ---------- what is mapped, program by program ---------- */
async function coverage(colid) {
  const blank = f => ({ $eq: [{ $trim: { input: { $toString: { $ifNull: [`$${f}`, ''] } } } }, ''] }), unknown = f => ({ $cond: [blank('programcode'), `$${f}`, ''] });
  const group = (extra, match = {}) => Ledger.aggregate([{ $match: { colid, ...match } }, { $group: { _id: { programcode: '$programcode', program: unknown('program'), regno: unknown('regno'), ...extra }, fees: { $sum: 1 }, paid: { $sum: { $ifNull: ['$paid', 0] } } } }], { allowDiskUse: true });
  const [progs, items, modes, refunds, structure, maps, accountRows, institution] = await Promise.all([programsOf(colid), group({ feeitem: '$feeitem' }), group({ paymode: '$paymode' }, { paid: { $gt: 0 } }), group({ paymode: '$refundmode' }, { refundedamount: { $gt: 0 } }),
    Fees.aggregate([{ $match: { colid } }, { $group: { _id: { programcode: '$programcode', feeitem: '$feeeitem' } } }]), Map_.find({ colid }).lean(), accountsOf(colid), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]);
  const accounts = new Map(accountRows.map(a => [a.code, a])), find = finder(maps, accounts), students = await studentsOf(colid, [...items, ...modes, ...refunds].map(r => word(r._id.regno)));
  const out = new Map(), box = code => { const k = low(code); if (!out.has(k)) { const p = progs.byCode.get(k); out.set(k, { programcode: p?.programcode || word(code), program: p?.program || word(code) || 'Fees without a program', items: new Map(), modes: new Map() }); } return out.get(k); };
  const add = (m, name, r) => { const k = low(name), x = m.get(k) || { name, fees: 0, paid: 0 }; x.fees += r?.fees || 0; x.paid += r?.paid || 0; m.set(k, x); };
  for (const p of progs.byCode.values()) box(p.programcode);
  for (const r of items) if (word(r._id.feeitem)) add(box(codeOf(r._id, progs, students)).items, word(r._id.feeitem), r);
  for (const r of structure) if (word(r._id.feeitem) && word(r._id.programcode)) add(box(r._id.programcode).items, word(r._id.feeitem));
  for (const r of modes) add(box(codeOf(r._id, progs, students)).modes, word(r._id.paymode) || NOMODE, r);
  for (const r of refunds) add(box(codeOf(r._id, progs, students)).modes, word(r._id.paymode) || NOMODE, { fees: r.fees, paid: 0 });
  // Names that are mapped but not used yet stay visible.
  for (const m of maps) if (low(m.programcode)) { if (m.type === 'fee') add(box(m.programcode).items, m.feeitem); else if (!m.feeitem) add(box(m.programcode).modes, m.paymode); }
  const every = { items: new Map(), modes: new Map() }; for (const p of out.values()) for (const t of ['items', 'modes']) for (const x of p[t].values()) add(every[t], x.name, x);
  for (const m of maps) if (!low(m.programcode)) { if (m.type === 'fee') add(every.items, m.feeitem); else if (!m.feeitem) add(every.modes, m.paymode); }
  for (const m of MODES) add(every.modes, m);
  const shape = (p, code) => {
    const line = (type, x) => { const id = { type, programcode: code, feeitem: type === 'fee' ? x.name : '', paymode: type === 'mode' ? x.name : '' }, own = find.own(id), hit = type === 'fee' ? find.fee(code, x.name) : find.mode(code, '', x.name), broken = own && ledgerError(type, own.account, accounts); return { type, name: x.name, fees: x.fees, paid: Math.round(x.paid * 100) / 100, own: own?.account || '', account: hit?.account || '', from: hit?.from || '', broken: broken || '' }; };
    const sort = l => l.sort((a, b) => b.paid - a.paid || natural(a.name, b.name)), fees = sort([...p.items.values()].map(x => line('fee', x))), modeRows = sort([...p.modes.values()].map(x => line('mode', x)));
    return { fees, modes: modeRows, special: maps.filter(m => m.type === 'mode' && m.feeitem && low(m.programcode) === low(code)).map(m => ({ _id: String(m._id), feeitem: m.feeitem, paymode: m.paymode, account: m.account, broken: ledgerError('mode', m.account, accounts) })) };
  };
  const programs = [...out.entries()].map(([k, p]) => { const s = shape(p, p.programcode), all = [...s.fees, ...s.modes], left = all.filter(x => !x.account); return { programcode: p.programcode, program: p.program, none: !k, ...s, total: all.length, mapped: all.length - left.length, unmappedfees: s.fees.filter(x => !x.account).length, unmappedmodes: s.modes.filter(x => !x.account).length, paid: Math.round(s.modes.reduce((t, x) => t + x.paid, 0) * 100) / 100 }; }).sort((a, b) => a.none - b.none || natural(a.program, b.program));
  return { programs, all: shape(every, ''), institution: institution || {}, accounts: accountRows.map(a => ({ code: a.code, name: a.name, nature: a.nature, subtype: a.subtype, active: a.active })) };
}
async function summary(colid) {
  const c = await coverage(colid), sum = f => c.programs.reduce((t, p) => t + f(p), 0), last = await require('../Models/finfeepostds').Batch.findOne({ colid, undone: false, source: 'ledgermap' }).sort({ createdAt: -1 }).select('to createdAt').lean();
  return { programs: c.programs.length, ready: c.programs.filter(p => p.total && p.mapped === p.total).length, unmappedfees: sum(p => p.unmappedfees), unmappedmodes: sum(p => p.unmappedmodes), accounts: c.accounts.filter(a => a.active !== 'No').length, lastto: last?.to || '' };
}

/* ---------- saving ---------- */
async function known(colid) {
  const [progs, feeA, feeB, modeA, modeB, accountRows] = await Promise.all([programsOf(colid), Ledger.distinct('feeitem', { colid }), Fees.distinct('feeeitem', { colid }), Ledger.distinct('paymode', { colid }), Ledger.distinct('refundmode', { colid }), accountsOf(colid)]), codes = await Ledger.distinct('programcode', { colid });
  const names = l => new Map(l.map(word).filter(Boolean).map(x => [low(x), x])), programs = names(codes); for (const [k, p] of progs.byCode) programs.set(k, p.programcode);
  return { programs, items: names([...feeB, ...feeA]), modes: names([NOMODE, ...modeA, ...modeB, ...MODES]), accounts: new Map(accountRows.map(a => [a.code, a])) };
}
function check(x, k) {
  const type = x?.type, programcode = word(x?.programcode), feeitem = word(x?.feeitem), paymode = word(x?.paymode), account = word(x?.account), r = { type, programcode: k.programs.get(low(programcode)) || programcode, feeitem: k.items.get(low(feeitem)) || feeitem, paymode: type === 'mode' ? k.modes.get(low(paymode)) || paymode : '', account: [...k.accounts.keys()].find(c => low(c) === low(account)) || account };
  const error = !['fee', 'mode'].includes(type) ? 'Type must be Fee head or Payment mode' : programcode && !k.programs.has(low(programcode)) ? `Program code ${programcode} was not found` : type === 'fee' && !feeitem ? 'Enter the fee head' : feeitem && !k.items.has(low(feeitem)) ? `${feeitem} is not a fee item of any program` : type === 'mode' && !paymode ? 'Enter the payment mode' : type === 'mode' && !k.modes.has(low(paymode)) ? `${paymode} is not a payment mode in use` : ledgerError(type, r.account, k.accounts);
  return { ...r, error };
}
const write = (actor, rows) => Map_.bulkWrite(rows.map(r => ({ updateOne: { filter: { colid: Number(actor.colid), key: keyOf(r) }, update: { $set: { type: r.type, programcode: r.programcode, feeitem: r.feeitem, paymode: r.paymode, account: r.account, user: actor.email } }, upsert: true } })), { ordered: false });
// rows: { type, programcode, feeitem, paymode, account }. An empty account removes the mapping, so the one of all programs is used again.
async function save(actor, b = {}) {
  const colid = Number(actor.colid), rows = b.rows; if (!Array.isArray(rows) || !rows.length) throw fail('There is nothing to save'); if (rows.length > 5000) throw fail('Save at most 5000 mappings at a time');
  const k = await known(colid), put = [], drop = [], seen = new Set();
  for (const x of rows) { const id = keyOf({ type: x?.type, programcode: x?.programcode, feeitem: x?.feeitem, paymode: x?.type === 'mode' ? x?.paymode : '' }); if (seen.has(id)) throw fail(`${word(x?.feeitem) || word(x?.paymode)} is there twice for the same program`); seen.add(id); if (!word(x?.account)) { drop.push(id); continue; } const r = check(x, k); if (r.error) throw fail(`${r.feeitem || r.paymode || 'Row'}: ${r.error}`); put.push(r); }
  await Map_.init(); if (put.length) await write(actor, put); if (drop.length) await Map_.deleteMany({ colid, key: { $in: drop } });
  return { message: [put.length && `${plural(put.length, 'mapping')} saved`, drop.length && `${plural(drop.length, 'mapping')} removed`].filter(Boolean).join(', ') };
}
// Copies every mapping of one program to others. Mappings the others already have are kept unless replace is chosen.
async function copy(actor, b = {}) {
  const colid = Number(actor.colid), from = word(b.from), k = await known(colid), to = [...new Set((Array.isArray(b.to) ? b.to : []).map(low))].filter(c => c && c !== low(from)); if (!to.length) throw fail('Choose the programs to copy to'); if (to.some(c => !k.programs.has(c))) throw fail('One of the programs was not found. Refresh the page.');
  const all = await Map_.find({ colid }).lean(), have = new Set(all.map(m => m.key)), mine = all.filter(m => low(m.programcode) === low(from)); if (!mine.length) throw fail('This program has no mapping of its own to copy');
  const rows = to.flatMap(c => mine.map(m => ({ type: m.type, feeitem: m.feeitem, paymode: m.paymode, account: m.account, programcode: k.programs.get(c) }))).filter(r => b.replace === true || !have.has(keyOf(r))); if (rows.length > 20000) throw fail('Choose fewer programs'); if (rows.length) await write(actor, rows);
  return { message: rows.length ? `${plural(rows.length, 'mapping')} copied to ${plural(to.length, 'program')}` : 'The chosen programs already have these mappings' };
}
const typeOf = v => (/^fee( head| item)?$/i.test(word(v)) ? 'fee' : /^(payment )?mode$/i.test(word(v)) ? 'mode' : word(v)), LABEL = { fee: 'Fee head', mode: 'Payment mode' };
async function checkRows(colid, rows) {
  if (!Array.isArray(rows) || !rows.length) throw fail('The file has no rows'); if (rows.length > 500) throw fail('Upload at most 500 rows at a time');
  const k = await known(colid), seen = new Map();
  return rows.map((x, i) => { const rowNumber = Number(x?.rowNumber) || i + 2, all = /^all( programs)?$/i.test(word(x?.programcode)), r = check({ ...x, type: typeOf(x?.type), programcode: all ? '' : x?.programcode }, k), id = keyOf(r); let { error } = r; if (!error) { if (seen.has(id)) error = `Same as row ${seen.get(id)}`; else seen.set(id, rowNumber); } return { rowNumber, ...r, label: LABEL[r.type] || r.type, programname: r.programcode || 'All programs', ledger: k.accounts.get(r.account)?.name || r.account, error }; });
}
async function upload(actor, rows) { const list = await checkRows(Number(actor.colid), rows), good = list.filter(r => !r.error); await Map_.init(); if (good.length) await write(actor, good); return list.map(r => ({ ...r, status: r.error ? 'Not saved' : 'Saved' })); }

/* ---------- analyse and post ---------- */
const listOf = v => new Set((Array.isArray(v) ? v : []).map(low));
// scope is set only by the server: only = these ledger entries, patch = the mode and day of the payment being posted.
async function compute(colid, b = {}, scope = {}) {
  const range = Post.rangeOf(b), wantP = listOf(b.programs), wantM = listOf(b.modes), [maps, accountRows, states, progs] = await Promise.all([Map_.find({ colid }).lean(), accountsOf(colid), State.find({ colid, ...(scope.only ? { ledgerid: { $in: scope.only } } : {}) }).lean(), programsOf(colid)]);
  const accounts = new Map(accountRows.map(a => [a.code, a])), find = finder(maps, accounts), left = new Map(states.map(s => [s.ledgerid, s])), touched = states.filter(s => s.paid || s.refunded).map(s => s.ledgerid);
  const money = { $or: [{ paid: { $nin: [0, null] } }, { refundedamount: { $nin: [0, null] } }, { amount: { $lt: 0 } }] }, fields = 'regno student feecategory feeitem academicyear semester amount paid concession balance refundedamount refunddate refundmode classdate paiddate paymode comments status type feetransferid feetransferretired program programcode';
  const rows = (await Ledger.find({ colid, ...money, ...(scope.only ? { _id: { $in: scope.only } } : {}) }).select(fields).lean()).map(r => ({ ...r, ...scope.patch })), got = new Set(rows.map(r => String(r._id))), rest = touched.filter(id => !got.has(id)); for (let i = 0; i < rest.length; i += 5000) for (const r of await Ledger.find({ colid, _id: { $in: rest.slice(i, i + 5000) } }).select(fields).lean()) { rows.push(r); got.add(String(r._id)); }
  const students = await studentsOf(colid, rows.filter(r => !word(r.programcode) && !progs.byName.get(low(r.program))).map(r => word(r.regno)));
  const moves = [], list = [], done = { count: 0, amount: 0 }; let outside = 0;
  const visit = (id, row, state) => {
    const src = row || state, programcode = row ? codeOf(row, progs, students) : word(state.programcode) || progs.byName.get(low(state.program)) || '', feeitem = word(src.feeitem); if (wantP.size && !wantP.has(low(programcode))) return;
    const fee = find.fee(programcode, feeitem), map = fee && { receivable: fee.account, income: fee.account, concession: fee.account, refundaccount: fee.account }, r = Post.movesOf(row && { ...row, paymode: word(row.paymode) || NOMODE, refundmode: word(row.refundmode) || NOMODE }, state, map, { get: m => find.mode(programcode, feeitem, m)?.account }, range, FIELDS);
    outside += r.outside; const base = { _id: id, regno: word(row?.regno), student: word(row?.student), programcode, program: progs.byCode.get(low(programcode))?.program || word(src.program) || programcode || 'No program', feeitem, academicyear: word(row?.academicyear), semester: word(row?.semester) };
    for (const field of FIELDS) {
      const mode = word(field === 'paid' ? row?.paymode : row?.refundmode) || (row ? NOMODE : ''), when = Post.day(field === 'paid' ? row?.paiddate : row?.refunddate); if (wantM.size && !wantM.has(low(mode))) continue;
      const m = r.moves.find(x => x.field === field), next = r.now?.[field], prev = state?.[field] || 0, kind = field === 'paid' ? 'Payment' : 'Refund';
      if (m) {
        const bad = [m.debit, m.credit].find(c => !accounts.has(c) || accounts.get(c).active === 'No'), error = bad ? `Ledger ${bad} is missing or inactive` : m.debit === m.credit ? 'The fee head and the payment mode have the same ledger' : '';
        if (!error) moves.push({ ledgerid: id, ...m, feecategory: word(src.feecategory), feeitem, programcode, program: base.program === 'No program' ? '' : base.program, mode });
        list.push({ ...base, key: `${id}${field}`, kind: m.amount < 0 ? `${kind} corrected` : kind, date: m.date, mode, amount: rs(m.amount), debit: m.debit, credit: m.credit, status: error ? 'Check' : 'Ready', reason: error || (row && state?.charged && m.acc.receivable !== fee?.account ? 'This fee was charged in the accounts before, so its receivable ledger is cleared' : '') });
      } else if (next !== undefined && next !== prev) {
        if (when && (when < range.from || when > range.to)) continue;
        const book = (field === 'paid' ? state?.acc?.receivable : state?.acc?.refund) || fee?.account || '', bank = find.mode(programcode, feeitem, mode)?.account || '', missing = [!book && 'fee head', !bank && 'payment mode'].filter(Boolean), reason = !when ? `The fee has no ${field === 'paid' ? 'paid' : 'refund'} date` : `No ledger for the ${missing.join(' and the ')}`;
        list.push({ ...base, key: `${id}${field}`, kind, date: when, mode, amount: rs(next - prev), debit: field === 'paid' ? bank : book, credit: field === 'paid' ? book : bank, status: when ? 'Not mapped' : 'Check', reason });
      } else if (r.problem && !r.now && field === 'paid' && (!when || (when >= range.from && when <= range.to))) list.push({ ...base, key: `${id}x`, kind, date: when, mode, amount: Number(row.paid) || 0, debit: '', credit: '', status: 'Check', reason: r.problem });
      else if (next && next === prev && when >= range.from && when <= range.to) { done.count++; done.amount += next; }
    }
  };
  for (const row of rows) { const id = String(row._id); visit(id, row, left.get(id)); }
  for (const id of touched) if (!got.has(id)) visit(id, null, left.get(id));
  moves.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.field.localeCompare(b.field) || a.bank.localeCompare(b.bank) || a.ledgerid.localeCompare(b.ledgerid)));
  // One voucher for each day and payment ledger, so that it can be matched with the bank statement. At most 2000 payments in one.
  const vouchers = []; let last;
  for (const m of moves) { if (!last || last.date !== m.date || last.field !== m.field || last.bank !== m.bank || last.moves.length >= 2000) vouchers.push(last = { date: m.date, field: m.field, bank: m.bank, moves: [] }); last.moves.push(m); }
  for (const v of vouchers) { const total = v.moves.reduce((t, m) => t + m.amount, 0), modes = [...new Set(v.moves.map(m => m.mode).filter(Boolean))]; v.type = !isCash(accounts.get(v.bank)) ? 'Journal' : Post.typeOf(v.field, total); v.narration = `Student fees ${v.field === 'paid' ? 'received' : 'refunded'}${modes.length ? ` by ${modes.slice(0, 4).join(', ')}` : ''}: ${plural(v.moves.length, 'fee')}`; }
  const token = crypto.createHash('sha256').update(JSON.stringify(moves.map(m => [m.ledgerid, m.field, m.prev, m.next, m.date, m.debit, m.credit]))).digest('hex');
  return { range, moves, vouchers, list, done, outside, token, accounts: accountRows, byCode: accounts };
}
const LIMIT = 5000;
async function analyse(colid, b) {
  const c = await compute(colid, b), name = code => c.byCode.get(code)?.name || code, total = (rows, f = r => r.amount) => Math.round(rows.reduce((t, r) => t + f(r), 0) * 100) / 100, of = s => c.list.filter(r => r.status === s), books = new Map();
  for (const v of c.vouchers) for (const l of Post.linesOf(v.moves)) { const x = books.get(l.account) || { account: l.account, name: name(l.account), nature: c.byCode.get(l.account)?.nature || '', debit: 0, credit: 0 }; x.debit += l.debit; x.credit += l.credit; books.set(l.account, x); }
  const gaps = new Map(); for (const r of of('Not mapped')) for (const [type, value, ledger] of [['fee', r.feeitem, r.kind === 'Refund' ? r.debit : r.credit], ['mode', r.mode, r.kind === 'Refund' ? r.credit : r.debit]]) if (!ledger) { const k = `${type}|${low(r.programcode)}|${low(value)}`, g = gaps.get(k) || { key: k, type, programcode: r.programcode, program: r.program, name: value, count: 0, amount: 0 }; g.count++; g.amount += r.amount; gaps.set(k, g); }
  const order = { Check: 0, 'Not mapped': 1, Ready: 2 }, rows = [...c.list].sort((a, b) => order[a.status] - order[b.status] || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { ...c.range, token: c.token, ready: { count: c.moves.length, amount: total(of('Ready')) }, unmapped: { count: of('Not mapped').length, amount: total(of('Not mapped')) }, check: { count: of('Check').length, amount: total(of('Check')) }, posted: { count: c.done.count, amount: rs(c.done.amount) }, outside: c.outside,
    vouchers: c.vouchers.map(v => ({ key: `${v.date}|${v.field}|${v.bank}|${v.moves[0].ledgerid}`, date: v.date, type: v.type, narration: v.narration, bank: v.bank, bankname: name(v.bank), fees: v.moves.length, amount: rs(v.moves.reduce((t, m) => t + m.amount, 0)), lines: Post.linesOf(v.moves).map(l => ({ account: l.account, name: name(l.account), program: l.program, debit: l.debit, credit: l.credit })) })),
    ledgers: [...books.values()].map(x => ({ ...x, debit: Math.round(x.debit * 100) / 100, credit: Math.round(x.credit * 100) / 100 })).sort((a, b) => b.debit - a.debit || b.credit - a.credit), gaps: [...gaps.values()].map(g => ({ ...g, amount: Math.round(g.amount * 100) / 100 })).sort((a, b) => b.amount - a.amount),
    rows: rows.slice(0, LIMIT).map(r => ({ ...r, debitname: r.debit && name(r.debit), creditname: r.credit && name(r.credit) })), total: rows.length, truncated: rows.length > LIMIT, limit: LIMIT };
}
const post = (actor, b = {}) => Post.locked(actor, async hold => { const c = await compute(Number(actor.colid), b); if (c.token !== word(b.token)) throw fail('The payments or the mapping changed after you analysed them. Analyse again before posting.', 409); return Post.write(actor, c.range, c, hold, { source: 'ledgermap' }); });
module.exports = { keyOf, ledgerError, finder, coverage, summary, save, copy, checkRows, upload, compute, analyse, post, runs: Post.runs, undo: Post.undo };
