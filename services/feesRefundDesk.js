// Fees refund (several fee items in one request) and receipt cancellation. The charged and paid amounts of a fee are kept
// when it is refunded; the refunded amount is recorded beside them. No money is sent from here: staff record what they paid.
const crypto = require('crypto'), mongoose = require('mongoose');
const Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds'), Audit = require('../Models/counterfeecancellationds'), User = require('../Models/user'), Program = require('../Models/mprograms');
const { RefundFlow: Flow, Refund, Pdc } = require('../Models/feesdeskds'), { Lock } = require('../Models/standaloneFeeRefundds'), { capacity } = require('./feeRefund'), { canReview } = require('../utils/feeRefundRules'), { reversalItems } = require('./counterFeeReversal');
const C = require('./creditLedger'), { text, fail } = require('./feesDeskReport'), { plainDay, today, cents, requestId, exact } = require('./miscFees');
const id = v => { if (typeof v !== 'string' || !/^[a-f\d]{24}$/i.test(v)) throw fail('Select a valid record'); return v; };
const paise = C.paise, NOTES = [2000, 500, 200, 100, 50, 20, 10, 5, 2, 1], MODES = ['Cash', 'UPI', 'NEFT', 'RTGS', 'Bank transfer', 'Cheque'], OPEN = ['Submitted', 'In Review'];
const no = p => `${p}-${today().replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
const lock = async (colid, ids, session) => { for (const l of [...ids].sort()) await Lock.findOneAndUpdate({ colid, ledgerid: l }, { $inc: { revision: 1 } }, { upsert: true, new: true, session }); };
const view = (r, actor) => ({ ...r, _id: String(r._id), canreview: !!actor && canReview(r, actor), waitingfor: OPEN.includes(r.state) ? r.levels?.[r.currentLevel]?.title || '' : '' });

/* ---------- workflow ---------- */
const FLOWADMIN = /^(all|sysadmin|admin)$/i;
async function saveFlow(actor, b = {}) {
  if (!FLOWADMIN.test(actor.role || '')) throw fail('Only the All, Sysadmin or Admin role can change the refund workflow', 403);
  const colid = Number(actor.colid), name = text(b.name), code = text(b.programcode), list = b.levels;
  if (!name || name.length > 100) throw fail('Enter a workflow name (up to 100 letters)');
  if (!Array.isArray(list) || !list.length || list.length > 10) throw fail('Add from 1 to 10 approval levels');
  const program = code ? await Program.findOne({ colid, programcode: exact(code) }).select('program programcode').lean() : null; if (code && !program) throw fail('Choose a program from the list');
  const levels = [], used = new Set();
  for (const [i, l] of list.entries()) {
    const title = text(l?.title), at = `Level ${i + 1}`; if (!title || title.length > 80) throw fail(`${at}: enter a title`);
    if (!['Role', 'Users'].includes(l.kind)) throw fail(`${at}: choose who approves`);
    const emails = l.kind === 'Users' ? [...new Set((Array.isArray(l.emails) ? l.emails : []).map(text).filter(Boolean))].slice(0, 50) : [], role = l.kind === 'Role' ? text(l.role) : '';
    if (l.kind === 'Users') { if (!emails.length) throw fail(`${at}: choose at least one person`); if ((await User.distinct('email', { colid, email: { $in: emails }, role: { $not: /^student$/i } })).length !== emails.length) throw fail(`${at}: choose staff from the list`); }
    else if (!role || /^student$/i.test(role) || !await User.exists({ colid, role })) throw fail(`${at}: choose a staff role`);
    const key = `${role}|${[...emails].sort()}`.toLowerCase(); if (used.has(key)) throw fail(`${at}: this approver is already in another level`); used.add(key);
    levels.push({ title, kind: l.kind, emails, role });
  }
  const data = { name, programcode: program?.programcode || '', program: program?.program || '', allowSelfApproval: b.allowSelfApproval === true, levels, updatedby: actor.email };
  try { const row = b._id ? await Flow.findOneAndUpdate({ _id: id(b._id), colid }, { $set: data }, { new: true }) : await Flow.create({ ...data, colid }); if (!row) throw fail('Workflow not found', 404); return row; }
  catch (e) { if (e.code === 11000) throw fail(`${program ? 'This program' : 'All programs'} already has a refund workflow. Edit that one.`, 409); throw e; }
}
async function deleteFlow(actor, flowid) { if (!FLOWADMIN.test(actor.role || '')) throw fail('Only the All, Sysadmin or Admin role can change the refund workflow', 403); const r = await Flow.deleteOne({ _id: id(flowid), colid: Number(actor.colid) }); if (!r.deletedCount) throw fail('Workflow not found', 404); }
async function flows(actor) {
  const colid = Number(actor.colid), staff = { colid, role: { $not: /^student$/i } };
  const [rows, users, roles, programs] = await Promise.all([Flow.find({ colid }).sort({ programcode: 1 }).lean(), User.find(staff).select('name email role').sort({ name: 1 }).limit(3000).lean(), User.distinct('role', staff), Program.find({ colid }).select('program programcode').lean()]);
  return { rows, users: users.filter(u => u.email).map(u => ({ email: u.email, name: u.name, role: u.role })), roles: roles.filter(Boolean).sort(), programs: [...new Map(programs.map(p => [p.programcode, { programcode: p.programcode, program: p.program }])).values()], canedit: FLOWADMIN.test(actor.role || '') };
}

/* ---------- request ---------- */
async function forStudent(colid, studentid) {
  const s = await C.studentOf(colid, studentid); if (!text(s.regno)) throw fail('This student has no registration number');
  const rows = await Ledger.find({ colid, regno: s.regno, paid: { $gt: 0 }, programtransferid: { $in: [null, ''] } }).sort({ academicyear: -1, semester: 1, feeitem: 1 }).lean(), out = [];
  for (const l of rows) out.push({ _id: String(l._id), ...Object.fromEntries(['academicyear', 'semester', 'programcode', 'feegroup', 'feecategory', 'feeitem', 'amount', 'paid', 'balance', 'refundedamount', 'refundable', 'paiddate'].map(k => [k, l[k]])), available: await capacity(l, null) / 100 });
  return { rows: out, requests: (await Refund.find({ colid, regno: s.regno }).sort({ createdAt: -1 }).limit(50).lean()).map(r => view(r)) };
}
async function create(actor, b = {}) {
  const colid = Number(actor.colid), requestref = `${colid}:${requestId(b)}`, reason = text(b.reason);
  if (reason.length < 5 || reason.length > 500) throw fail('Write the reason for the refund (5 to 500 letters)');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > 100) throw fail('Enter a refund amount for at least one fee');
  const want = new Map(); for (const i of b.items) { const k = id(i?.ledgerid); if (want.has(k)) throw fail('A fee is selected twice'); want.set(k, cents(i.amount, 'The refund amount')); }
  const old = await Refund.findOne({ requestref }).lean(); if (old) return old;
  const s = await C.studentOf(colid, b.studentid), flow = await Flow.findOne({ colid, programcode: { $ne: '', $in: [s.programcode] } }).lean() || await Flow.findOne({ colid, programcode: '' }).lean();
  if (!flow) throw fail('No refund workflow fits this student’s program. Add one under Refund workflow first.');
  try {
    return await C.tx(async session => {
      await lock(colid, want.keys(), session); const items = []; let total = 0;
      for (const [ledgerid, p] of want) {
        const l = await Ledger.findOne({ _id: ledgerid, colid, regno: s.regno }).session(session).lean(); if (!l) throw fail('A selected fee is no longer in this student’s ledger', 409);
        const free = await capacity(l, session); if (p > free) throw fail(`${l.feeitem}: only ₹${free / 100} can be refunded`, 409); total += p;
        items.push({ ledgerid, ...Object.fromEntries(['academicyear', 'semester', 'programcode', 'feegroup', 'feecategory', 'feeitem'].map(k => [k, text(l[k])])), paid: l.paid, requested: p / 100, amount: p / 100 });
      }
      const [r] = await Refund.create([{ colid, refundno: no('RF'), requestref, student: s.name, studentid: String(s._id), ...Object.fromEntries(['regno', 'email', 'phone', 'address', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, text(s[k])])), items, requested: total / 100, amount: total / 100, reason, flowname: flow.name, levels: flow.levels, allowSelfApproval: flow.allowSelfApproval, requestdate: new Date(), createdby: actor.email, createdbyname: actor.name, history: [{ action: 'Requested', by: actor.email, byname: actor.name, amount: total / 100, remarks: reason, at: new Date() }] }], { session });
      return r.toObject();
    });
  } catch (e) { if (e.code === 11000) { const r = await Refund.findOne({ requestref }).lean(); if (r) return r; } throw e; }
}
const current = async (colid, refundid, rev, session) => { const r = await Refund.findOne({ _id: id(refundid), colid }).session(session); if (!r) throw fail('Refund not found', 404); if (r.rev !== Number(rev)) throw fail('This refund changed. Open it again.', 409); return r; };
async function review(actor, refundid, b = {}) {
  const colid = Number(actor.colid), remarks = text(b.remarks); if (!['Approve', 'Reject'].includes(b.action)) throw fail('Choose approve or reject');
  if (remarks.length > 500) throw fail('Remarks can have at most 500 letters'); if (b.action === 'Reject' && remarks.length < 5) throw fail('Write why it is rejected (at least 5 letters)');
  return C.tx(async session => {
    const r = await current(colid, refundid, b.rev, session); if (!canReview(r, actor)) throw fail('You are not the approver for this level, or you made this request yourself', 403);
    if (b.action === 'Approve') {
      const given = new Map((Array.isArray(b.items) ? b.items : []).map(i => [String(i?.ledgerid), i?.amount])); let total = 0;
      await lock(colid, r.items.map(i => i.ledgerid), session);
      for (const i of r.items) {
        const p = given.has(i.ledgerid) ? (Number(given.get(i.ledgerid)) === 0 && text(given.get(i.ledgerid)) ? 0 : cents(given.get(i.ledgerid), i.feeitem)) : paise(i.amount); if (p > paise(i.amount)) throw fail(`${i.feeitem}: you can approve at most ₹${i.amount}`);
        const l = await Ledger.findOne({ _id: i.ledgerid, colid, regno: r.regno }).session(session).lean(); if (!l || p > await capacity(l, session, r._id)) throw fail(`${i.feeitem}: this much can no longer be refunded`, 409);
        i.amount = p / 100; total += p;
      }
      if (!total) throw fail('Approve at least one amount, or reject the refund');
      r.amount = total / 100; r.currentLevel += 1;
      if (r.currentLevel >= r.levels.length) { r.state = 'Approved'; r.approvedat = new Date(); r.approvedby = actor.email; } else r.state = 'In Review';
    } else r.state = 'Rejected';
    r.rev += 1; r.history.push({ action: b.action === 'Approve' ? 'Approved' : 'Rejected', level: r.levels[b.action === 'Approve' ? r.currentLevel - 1 : r.currentLevel].title, by: actor.email, byname: actor.name, amount: r.amount, remarks, at: new Date() });
    await r.save({ session }); return r.toObject();
  });
}
async function withdraw(actor, refundid, b = {}) {
  return C.tx(async session => { const r = await current(Number(actor.colid), refundid, b.rev, session); if (r.createdby !== actor.email && !FLOWADMIN.test(actor.role || '')) throw fail('Only the person who asked for this refund can withdraw it', 403); if (![...OPEN, 'Approved'].includes(r.state)) throw fail('This refund can no longer be withdrawn', 409);
    r.state = 'Withdrawn'; r.rev += 1; r.history.push({ action: 'Withdrawn', by: actor.email, byname: actor.name, remarks: text(b.remarks).slice(0, 500), at: new Date() }); await r.save({ session }); return r.toObject(); });
}
function cleanPay(b, totalP) {
  const paymode = MODES.find(m => m === text(b.paymode)); if (!paymode) throw fail('Choose how the refund was paid');
  const v = Object.fromEntries(['reference', 'chequenumber', 'bankname', 'accountname', 'paidfrom', 'remarks'].map(k => [k, text(b[k])])), refunddate = C.day(b.refunddate); let denominations = [], chequedate = null;
  if (Object.values(v).some(x => x.length > 300)) throw fail('One of the payment details is too long');
  if (['UPI', 'NEFT', 'RTGS', 'Bank transfer'].includes(paymode) && !v.reference) throw fail('Enter the payment reference');
  if (paymode === 'Cheque') { if (!/^\d{6,10}$/.test(v.chequenumber)) throw fail('Enter the cheque number (6 to 10 digits)'); if (!v.bankname) throw fail('Enter the bank name'); chequedate = plainDay(b.chequedate, 'cheque date'); } else v.chequenumber = '';
  if (paymode === 'Cash') {
    const seen = new Set(); denominations = (Array.isArray(b.denominations) ? b.denominations : []).filter(d => d && Number(d.count) !== 0).map(d => { const note = Number(d.note), count = Number(d.count); if (!NOTES.includes(note) || seen.has(note)) throw fail('Choose each note or coin once'); seen.add(note); if (!Number.isInteger(count) || count < 1 || count > 100000) throw fail('Enter whole numbers of notes'); return { note, count }; });
    if (totalP % 100) throw fail('Cash cannot pay part of a rupee. Choose another payment mode.');
    const sum = denominations.reduce((t, d) => t + d.note * d.count, 0); if (sum * 100 !== totalP) throw fail(`The notes add up to ₹${sum}, but the refund is ₹${totalP / 100}`);
  }
  const { remarks: payremarks, ...rest } = v;
  return { paymode, refunddate, chequedate, denominations, ...rest, payremarks, paydetails: [v.bankname && `Bank: ${v.bankname}`, v.accountname && `Paid to: ${v.accountname}`, v.paidfrom && `Paid from: ${v.paidfrom}`, denominations.length && denominations.map(d => `${d.note} x ${d.count}`).join(', ')].filter(Boolean).join('; ') };
}
async function pay(actor, refundid, b = {}) {
  const colid = Number(actor.colid); if (b.confirmed !== true) throw fail('Confirm that the money was given to the student');
  return C.tx(async session => {
    const r = await current(colid, refundid, b.rev, session); if (r.state !== 'Approved') throw fail('Only an approved refund can be paid', 409);
    const p = cleanPay(b, paise(r.amount)), at = new Date(), receiptno = no('RFR'); if (p.refunddate < new Date(new Date(+r.requestdate + 330 * 60000).toISOString().slice(0, 10))) throw fail('The refund date is before the request');
    await lock(colid, r.items.map(i => i.ledgerid), session);
    for (const i of r.items) {
      const amount = paise(i.amount); if (!amount) continue;
      const l = await Ledger.findOne({ _id: i.ledgerid, colid, regno: r.regno }).session(session).lean(); if (!l || amount > await capacity(l, session, r._id)) throw fail(`${i.feeitem}: this much can no longer be refunded. Nothing was saved.`, 409);
      const reference = p.reference || p.chequenumber, done = await Ledger.updateOne({ _id: l._id, colid, paid: l.paid }, { $set: { refundedamount: (paise(l.refundedamount) + amount) / 100, refundlastamount: i.amount, refunddate: p.refunddate, refundmode: p.paymode, refundrefno: reference, refundcomments: p.payremarks || r.reason, refundaccount: p.paidfrom, refundbankname: p.bankname, refundchequeno: p.chequenumber, refundchequedate: p.chequedate },
        $push: { refundpaymenthistory: { action: 'Payment', paymentid: String(r._id), requestid: String(r._id), requestno: r.refundno, amount: i.amount, date: p.refunddate, mode: p.paymode, reference, account: p.paidfrom, bankname: p.bankname, chequeno: p.chequenumber, chequedate: p.chequedate, remarks: p.payremarks, recordedby: actor.email, recordedname: actor.name, recordedAt: at } } }, { session });
      if (done.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
    }
    Object.assign(r, p, { state: 'Paid', receiptno, paidby: actor.email, paidbyname: actor.name }); r.rev += 1; r.history.push({ action: 'Paid', by: actor.email, byname: actor.name, amount: r.amount, remarks: `${p.paymode}${p.reference || p.chequenumber ? ` ${p.reference || p.chequenumber}` : ''}`, at });
    await r.save({ session }); return r.toObject();
  });
}
async function get(actor, refundid) {
  const colid = Number(actor.colid), r = await Refund.findOne({ _id: id(refundid), colid }).lean(); if (!r) throw fail('Refund not found', 404);
  return { data: view(r, actor), institution: await require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean() || {} };
}
const queue = async actor => (await Refund.find({ colid: Number(actor.colid), state: { $in: [...OPEN, 'Approved'] } }).sort({ requestdate: 1 }).limit(1000).lean()).map(r => view(r, actor));

/* ---------- Excel: one row for each fee item; the rows of a student with the same reason become one request ---------- */
async function checkUpload(colid, list) {
  if (!Array.isArray(list) || !list.length || list.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload');
  if (list.length > 500) throw fail('Upload at most 500 rows at a time');
  const rows = list.map((r, i) => ({ rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(['regno', 'academicyear', 'semester', 'feeitem', 'amount', 'reason'].map(k => [k, text(r[k])])) })), students = new Map(), groups = new Map();
  const flowsNow = await Flow.find({ colid }).select('programcode').lean(), low = v => text(v).toLowerCase();
  for (const r of rows) {
    try {
      if (!r.regno) throw fail('Reg no is missing'); const k = low(r.regno);
      if (!students.has(k)) { const found = await User.find({ colid, role: /^student$/i, regno: exact(r.regno) }).select('name programcode').limit(2).lean(); students.set(k, found.length === 1 ? { ...found[0], ...(await forStudent(colid, String(found[0]._id))), taken: new Set() } : { bad: found.length ? 'Two students have this reg no' : 'No student has this reg no' }); }
      const s = students.get(k); if (s.bad) throw fail(s.bad); r.student = s.name;
      if (!flowsNow.some(f => !f.programcode || f.programcode === s.programcode)) throw fail('No refund workflow fits this student’s program');
      if (r.reason.length < 5) throw fail('Write the reason (at least 5 letters)');
      const fits = s.rows.filter(l => low(l.feeitem) === low(r.feeitem) && (!r.academicyear || low(l.academicyear) === low(r.academicyear)) && (!r.semester || low(l.semester) === low(r.semester)));
      if (!fits.length) throw fail('This student has not paid this fee item'); if (fits.length > 1) throw fail('More than one paid fee fits. Fill the academic year and semester.');
      const p = cents(r.amount, 'The refund amount'); if (p > paise(fits[0].available)) throw fail(`Only ₹${fits[0].available} can be refunded`); if (s.taken.has(fits[0]._id)) throw fail('This fee is repeated in the file'); s.taken.add(fits[0]._id);
      const g = `${k}|${low(r.reason)}`; if (!groups.has(g)) groups.set(g, { studentid: String(s._id), reason: r.reason, items: [], rows: [] }); const x = groups.get(g); x.items.push({ ledgerid: fits[0]._id, amount: r.amount }); x.rows.push(r); r.group = g;
    } catch (e) { if (!e.status) throw e; r.error = e.message; }
  }
  // A request is saved whole, so one wrong row holds back the other rows of that student.
  const wrong = new Set(rows.filter(r => r.error && r.regno).map(r => low(r.regno))); for (const r of rows) if (!r.error && wrong.has(low(r.regno))) r.error = 'Another row of this student has an error';
  return { rows, groups };
}
async function upload(actor, list) {
  const { rows, groups } = await checkUpload(Number(actor.colid), list);
  for (const g of groups.values()) { if (g.rows.some(r => r.error)) continue; try { await create(actor, { ...g, requestid: crypto.randomBytes(16).toString('hex') }); g.rows.forEach(r => { r.status = 'Saved'; }); } catch (e) { if (!e.status) console.error('Refund upload', e.message); g.rows.forEach(r => { r.error = e.status ? e.message : 'This request could not be saved'; }); } }
  return rows.map(({ group, ...r }) => ({ ...r, status: r.status || 'Not saved' }));
}

/* ---------- receipt cancellation ---------- */
// Why a receipt cannot be cancelled here, or ''.
const blocked = r => (r.cancelled ? 'Already cancelled' : (r.items || []).some(i => /^credit:/.test(i.ledgerid)) ? 'Credit ledger receipt: cancel the credit in Credit ledger' : '');
async function cancelOne(actor, receiptid, reason, note) {
  const colid = Number(actor.colid), changed = [];
  const out = await C.tx(async session => {
    changed.length = 0; const at = new Date(), seen = await Receipt.findOne({ _id: id(receiptid), colid }).session(session).lean(); if (!seen) throw fail('Receipt not found', 404); if (blocked(seen)) throw fail(blocked(seen), 409);
    const r = await Receipt.findOneAndUpdate({ _id: seen._id, colid, cancelled: { $ne: true } }, { $set: { cancelled: true, cancelreason: reason, cancelnote: note, cancelledby: actor.email, cancelledat: at } }, { new: true, session }).lean(); if (!r) throw fail('Already cancelled', 409);
    const parts = reversalItems(r), snapshots = []; await lock(colid, parts.map(p => p.id), session);
    for (const p of parts) {
      const l = await Ledger.findOne({ _id: p.id, colid }).session(session).lean(), amount = paise(p.amount), name = l?.feeitem || 'A fee';
      if (!l) throw fail('A fee of this receipt is no longer in the student ledger', 409); if (l.examformarchiveid) throw fail(`${name}: the exam form was deleted and this money is in the credit ledger`, 409); if (l.programtransferid) throw fail(`${name}: the student moved to another program and this fee was closed`, 409);
      if (paise(l.paid) < amount) throw fail(`${name}: the ledger shows less paid than this receipt`, 409);
      if (await capacity(l, session) < amount) throw fail(`${name}: it was refunded, or a refund is in progress. Reject or withdraw that refund first.`, 409);
      const mode = text(r.paymode).toLowerCase(), set = { paid: (paise(l.paid) - amount) / 100, balance: (paise(l.balance) + amount) / 100, status: 'pending' };
      if (['cash', 'upi', 'cheque', 'card', 'pg', 'neft'].includes(mode)) { if (paise(l[mode]) < amount) throw fail(`${name}: the ${r.paymode} total in the ledger does not match this receipt`, 409); set[mode] = (paise(l[mode]) - amount) / 100; }
      const done = await Ledger.updateOne({ _id: l._id, colid, paid: l.paid, balance: l.balance }, { $set: set, $push: { approvalhistory: { action: 'Counter fee receipt cancelled', transactionid: r.transactionid, amount: p.amount, user: actor.email, date: at, reason, note, oldpaid: l.paid, newpaid: set.paid, oldbalance: l.balance, newbalance: set.balance } } }, { session });
      if (done.matchedCount !== 1) throw fail('The ledger changed while cancelling. Try again.', 409);
      changed.push(l._id); for (const i of r.items.filter(x => String(x.ledgerid) === p.id)) snapshots.push({ ...i, paiddate: r.paiddate, paymode: r.paymode, transactionid: r.transactionid, institution: l.institution || '' });
    }
    if (r.paymode === C.MODE) await C.giveBack(colid, r.transactionid, actor.email, session);
    if (await require('../Models/chequefeespaymentds').exists({ colid, feereceiptid: r.transactionid, creditamount: { $gt: 0 } }).session(session)) throw fail('Part of this cheque went to the credit ledger, so this receipt cannot be cancelled. Use a fee refund instead.', 409);
    await require('../Models/chequefeespaymentds').updateMany({ colid, feereceiptid: r.transactionid, status: 'Paid' }, { $set: { status: 'Pending' }, $unset: { feereceiptid: 1, chequerealizeddate: 1, realizedby: 1, realizedbyname: 1, realisedvia: 1, bankreference: 1, statementnote: 1, newledger: 1 }, $push: { chequehistory: { action: 'Fees receipt cancelled, waiting again', by: actor.email, byname: actor.name, remarks: reason, at } } }, { session });
    if (r.pdcid) await reopenPdc(colid, r, actor.email, session);
    await Audit.create([{ colid, receiptid: r._id, transactionid: r.transactionid, receiptno: r.receiptno, totalpaid: r.totalpaid, cancelreason: reason, cancelnote: note, cancelledby: actor.email, cancelledat: at, items: snapshots }], { session });
    return { number: r.receiptno || r.transactionid, student: r.student, amount: r.totalpaid };
  });
  await C.afterLedger(changed); return out;
}
// The cheque of a cancelled receipt waits again, so it can be realised or marked as bounced.
const reopenPdc = (colid, receipt, by, session) => Pdc.updateOne({ _id: receipt.pdcid, colid, status: 'Realised', transactionid: receipt.transactionid }, { $set: { status: 'Pending', transactionid: '', feereceiptno: '' }, $unset: { realiseddate: 1 }, $inc: { rev: 1 }, $push: { history: { action: 'Fees receipt cancelled', by, ref: receipt.transactionid, at: new Date() } } }, { session });
async function cancelReceipts(actor, b = {}) {
  const reason = text(b.reason), note = text(b.note), ids = [...new Set(Array.isArray(b.ids) ? b.ids.map(String) : [])];
  if (!ids.length) throw fail('Select at least one receipt'); if (ids.length > 100) throw fail('Cancel at most 100 receipts at a time'); ids.forEach(id);
  if (reason.length < 5 || reason.length > 300) throw fail('Write why the receipts are cancelled (5 to 300 letters)'); if (note.length > 500) throw fail('The note can have at most 500 letters');
  const rows = new Map((await Receipt.find({ _id: { $in: ids }, colid: Number(actor.colid) }).select('receiptno transactionid student totalpaid').lean()).map(r => [String(r._id), r])), results = [];
  for (const x of ids) { const r = rows.get(x) || {}, base = { _id: x, number: r.receiptno || r.transactionid || '', student: r.student || '', amount: r.totalpaid || 0 };
    try { await cancelOne(actor, x, reason, note); results.push({ ...base, ok: true }); } catch (e) { if (!e.status) console.error('Receipt cancellation', e.message); if (e.status === 503) throw e; results.push({ ...base, ok: false, error: e.status || /receipt|ledger/i.test(e.message) ? e.message : 'This receipt could not be cancelled' }); } }
  return { results, cancelled: results.filter(r => r.ok).length };
}
async function summary(actor) {
  const colid = Number(actor.colid), g = await Refund.aggregate([{ $match: { colid } }, { $group: { _id: '$state', n: { $sum: 1 }, amount: { $sum: '$amount' } } }]), of = (...s) => g.filter(x => s.includes(x._id)).reduce((t, x) => ({ count: t.count + x.n, amount: Math.round((t.amount + x.amount) * 100) / 100 }), { count: 0, amount: 0 });
  const [flowsNow, mine, cancelled] = await Promise.all([Flow.countDocuments({ colid }), Refund.find({ colid, state: { $in: OPEN } }).select('state levels currentLevel allowSelfApproval createdby').lean(), Receipt.countDocuments({ colid, cancelled: true })]);
  return { flows: flowsNow, waiting: of(...OPEN), approved: of('Approved'), paid: of('Paid'), all: g.reduce((t, x) => t + x.n, 0), mine: mine.filter(r => canReview(r, actor)).length, cancelled };
}
module.exports = { NOTES, MODES, saveFlow, deleteFlow, flows, forStudent, create, review, withdraw, pay, get, queue, checkUpload, upload, blocked, cancelReceipts, reopenPdc, summary };
