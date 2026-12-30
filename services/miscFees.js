// Miscellaneous fees. Each item becomes a fully paid entry in the student ledger, with one receipt for the payment.
// A cheque is only kept in the cheque account and gets a receipt marked as subject to realisation; services/chequeDesk.js makes the ledger entries.
const crypto = require('crypto'), Ledger = require('../Models/ledgerstud'), Receipt = require('../Models/counterfee2transactionds'), Cheque = require('../Models/chequefeespaymentds'), User = require('../Models/user'), Program = require('../Models/mprograms');
const C = require('./creditLedger'), { text, fail } = require('./feesDeskReport'), { newPassword } = require('./onboardingRules');
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i'), EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function plainDay(v, label) { const s = text(v); if (!DAY.test(s) || Number.isNaN(+new Date(s)) || new Date(s).toISOString().slice(0, 10) !== s) throw fail(`Choose a valid ${label}`); return new Date(s); }
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const cents = (v, label) => { const n = Number(v); if (v === '' || v === null || v === undefined || typeof v === 'object' || !Number.isFinite(n) || n <= 0 || n > 1e7 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) throw fail(`${label} must be more than 0 and at most ₹1,00,00,000, with at most 2 decimals`); return Math.round(n * 100); };
const requestId = b => { const id = text(b.requestid); if (!/^[\w-]{16,64}$/.test(id)) throw fail('Reload the page and try again'); return id; };

function cleanItems(list) {
  if (!Array.isArray(list) || !list.length) throw fail('Add at least one fee');
  if (list.length > 30) throw fail('Add at most 30 fees');
  const seen = new Set();
  return list.map((x, i) => {
    const v = Object.fromEntries(['feeitem', 'feegroup', 'feecategory', 'feetype', 'feebook', 'cashbook'].map(f => [f, text(x?.[f])])), quantity = Number(x?.quantity ?? 1);
    if (!v.feeitem) throw fail(`Fee ${i + 1}: enter the fee item`);
    if (Object.values(v).some(t => t.length > 200)) throw fail(`Fee ${i + 1}: the text is too long`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000) throw fail(`Fee ${i + 1}: the quantity must be from 1 to 1000`);
    const rate = cents(x.amount, `Fee ${i + 1}: the amount`), key = `${v.feegroup}|${v.feeitem}`.toLowerCase();
    if (seen.has(key)) throw fail(`${v.feeitem} is added twice. Change its quantity instead.`); seen.add(key);
    if (rate * quantity > 1e9) throw fail(`Fee ${i + 1}: the total is too high`);
    return { ...v, feegroup: v.feegroup || 'Miscellaneous', feecategory: v.feecategory || 'Miscellaneous', feetype: v.feetype || 'Miscellaneous', quantity, rate, paise: rate * quantity };
  });
}
function cleanMode(b) {
  const m = C.cleanMode(b);
  if (m.paymode === 'Cheque') { m.bankname = text(b.bankname) || Cheque.bankOf({ paydetails: m.paydetails }); if (!/^\d{6,10}$/.test(m.chequenumber)) throw fail('Enter the cheque number (6 to 10 digits)'); if (m.bankname.length < 2 || m.bankname.length > 100) throw fail('Enter the bank of the cheque'); m.chequedate = plainDay(b.chequedate, 'cheque date'); m.paydetails = m.paydetails || `Bank name: ${m.bankname}; Cheque date: ${text(b.chequedate)}`; }
  if (m.paymode === 'Cheque' && plainDay(b.chequedate, 'cheque date') > new Date(today())) throw fail('This cheque has a future date. Add it under PDC cheques instead.');
  return m;
}
async function cleanPerson(colid, p = {}) {
  const v = Object.fromEntries(['name', 'phone', 'email', 'regno', 'address', 'academicyear', 'programcode', 'semester', 'organisation'].map(f => [f, text(p[f])])), errors = {};
  v.email = v.email.toLowerCase();
  if (v.name.length < 2 || v.name.length > 120) errors.name = 'Enter the name';
  if (!/^\+?[\d\s-]{10,16}$/.test(v.phone) || v.phone.replace(/\D/g, '').length < 10) errors.phone = 'Enter a valid mobile number';
  if (v.email && !EMAIL.test(v.email)) errors.email = 'Enter a valid email';
  if (v.regno && !/^[\w./-]{2,40}$/.test(v.regno)) errors.regno = 'Use letters, numbers, / . or -';
  if (!v.academicyear) errors.academicyear = 'Choose the academic year';
  if (v.address.length > 300) errors.address = 'Use at most 300 letters';
  const or = [v.regno && { regno: exact(v.regno) }, v.email && { email: exact(v.email) }].filter(Boolean);
  const old = or.length ? await User.findOne({ colid, $or: or }).select('name regno email').lean() : null;
  if (old) errors[v.regno && exact(v.regno).test(text(old.regno)) ? 'regno' : 'email'] = `Already in user master: ${old.name} (${old.regno || old.email}). Collect from this person under From students.`;
  if (!errors.name && !errors.phone && !old) { const same = await User.findOne({ colid, role: /^student$/i, name: exact(v.name), phone: v.phone }).select('regno').lean(); if (same) errors.phone = `Already in user master with reg no ${same.regno}. Collect from this person under From students.`; }
  const program = v.programcode ? await Program.findOne({ colid, programcode: exact(v.programcode) }).select('program programcode').lean() : null; if (v.programcode && !program) errors.programcode = 'Choose a program from the list';
  if (Object.keys(errors).length) throw Object.assign(fail(Object.values(errors)[0]), { extra: { errors } });
  return { ...v, regno: v.regno || `NS-${v.academicyear.slice(2, 4)}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, program: program?.program || '', programcode: program?.programcode || 'NA' };
}
const newUser = (colid, p, actor) => ({ colid, role: 'Student', name: p.name, phone: p.phone, email: p.email || p.regno.toLowerCase(), user: p.email || p.regno.toLowerCase(), regno: p.regno, address: p.address, password: newPassword(), academicyear: p.academicyear, admissionyear: p.academicyear, program: p.program || 'NA', programcode: p.programcode, semester: p.semester || 'NA', section: 'NA', department: 'Miscellaneous', status: 1, status1: 'Active', addedby: actor.email, category: 'Miscellaneous' });

const SOURCE = 'Miscellaneous fees', idFrom = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 24);
async function collect(actor, b = {}) {
  const colid = Number(actor.colid), items = cleanItems(b.items), mode = cleanMode(b), paiddate = C.day(b.datepaid), remarks = text(b.remarks), transactionid = `MISC-${colid}-${crypto.createHash('sha256').update(`${colid}:${requestId(b)}`).digest('hex').slice(0, 16).toUpperCase()}`, cheque = mode.paymode === 'Cheque', held = () => require('./feeStructureAdvanced').chequeReceipt(colid, transactionid);
  if (remarks.length > 300) throw fail('Remarks can have at most 300 letters');
  const done = cheque ? await held() : await Receipt.findOne({ colid, transactionid }).lean(); if (done) return done;
  const outsider = !!b.person, person = outsider ? await cleanPerson(colid, b.person) : null;
  if (!outsider) { const s = await C.studentOf(colid, b.studentid); if (!text(s.regno)) throw fail('This student has no registration number');
    if (cheque && await Cheque.exists({ colid, regno: s.regno, chequenumber: exact(mode.chequenumber), source: SOURCE, status: { $in: ['Pending', 'Paid'] } })) throw fail('This cheque number was already used for a miscellaneous fee of this student', 409);
    const no = cheque ? { chequenumber: exact(mode.chequenumber), misctype: { $exists: true } } : mode.reference ? { referenceNumber: exact(mode.reference) } : null;
    if (no && await Receipt.exists({ colid, regno: s.regno, paymode: mode.paymode, ...no, cancelled: { $ne: true } })) throw fail('A receipt with this reference already exists for this student', 409); }
  const changed = [];
  try {
    const out = await C.tx(async session => {
      changed.length = 0;
      const s = outsider ? (await User.create([newUser(colid, person, actor)], { session }))[0].toObject() : await C.studentOf(colid, b.studentid, session), year = text(b.academicyear) || text(s.academicyear);
      if (!year) throw fail('Choose the academic year');
      const same = { academicyear: year, admissionyear: text(s.admissionyear), regulation: text(s.regulation), program: text(s.program), programcode: text(s.programcode), semester: text(s.semester), section: text(s.section), student: s.name, regno: s.regno, email: outsider ? person.email : text(s.email), phone: text(s.phone), address: text(s.address) }, rows = [], field = mode.paymode.toLowerCase();
      if (cheque) { // The ids come from the receipt number, so the same request can never be saved twice.
        const total = items.reduce((t, i) => t + i.paise, 0) / 100;
        await Cheque.create(items.map((i, n) => ({ _id: idFrom(`${transactionid}:${n}`), ledgerid: idFrom(`${transactionid}:ledger:${n}`), newledger: true, misctype: outsider ? 'Non student' : 'Student', colid, source: SOURCE, transactionid, originaldate: paiddate, ...same, ...Object.fromEntries(['feegroup', 'feeitem', 'feecategory', 'feetype', 'feebook', 'cashbook'].map(f => [f, i[f]])), noofitems: i.quantity, unitamount: i.rate / 100, amount: i.paise / 100, previouspaid: 0, previousbalance: i.paise / 100, chequeamount: i.paise / 100, newpaid: i.paise / 100, newbalance: 0,
          referenceNumber: mode.reference, chequenumber: mode.chequenumber, bankname: mode.bankname, chequedate: mode.chequedate, paydetails: mode.paydetails, remarks, status: 'Pending', collectedby: actor.email, collectedbyname: actor.name, chequehistory: [{ action: 'Received', by: actor.email, byname: actor.name, at: new Date() }] })), { session, ordered: true });
        return { transactionid, totalpaid: total };
      }
      for (const i of items) {
        const amount = i.paise / 100, fee = Object.fromEntries(['feegroup', 'feeitem', 'feecategory', 'feetype', 'feebook', 'cashbook'].map(f => [f, i[f]]));
        const [l] = await Ledger.create([{ colid, name: s.name, user: text(s.email) || s.regno, student: s.name, ...Object.fromEntries(['regno', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester'].map(f => [f, same[f]])), ...fee, amount, paid: amount, concession: 0, balance: 0, ...(['cash', 'upi', 'card', 'cheque', 'neft'].includes(field) ? { [field]: amount } : {}), paymode: mode.paymode, paydetails: mode.paydetails || mode.reference, feecounter: actor.email, type: 'Miscellaneous', comments: remarks, classdate: new Date(), paiddate, status: 'paid', approvalhistory: [{ action: 'Miscellaneous fee collected', transactionid, user: actor.email, date: new Date(), amountreceived: amount }] }], { session });
        changed.push(l._id); rows.push({ ledgerid: String(l._id), ...same, ...fee, noofitems: i.quantity, unitamount: i.rate / 100, amount, previouspaid: 0, previousbalance: amount, paidamount: amount, newpaid: amount, newbalance: 0 });
      }
      const [r] = await Receipt.create([{ colid, transactionid, misctype: outsider ? 'Non student' : 'Student', paiddate, paymode: mode.paymode, referenceNumber: mode.reference, chequenumber: mode.chequenumber, paydetails: mode.paydetails, remarks, transactionremarks: remarks, collectedby: actor.email, collectedbyname: actor.name, totalpaid: items.reduce((t, i) => t + i.paise, 0) / 100, ...same, items: rows }], { session });
      return r.toObject();
    });
    if (cheque) return await held(); await C.afterLedger(changed); return out;
  } catch (e) { if (e.code === 11000) { const r = cheque ? await held() : await Receipt.findOne({ colid, transactionid }).lean(); if (r) return r; throw fail('This person or receipt was just added. Check the user master and try again.', 409); } throw e; }
}
async function options(colid) {
  const [saved, used, years] = await Promise.all([require('../Models/miscellaneousamountds').find({ colid, status: { $ne: 'Inactive' } }).select('academicyear feegroup feeitem feecategory feetype feebook cashbook amount').sort({ feeitem: 1 }).limit(1000).lean(), Ledger.distinct('feeitem', { colid, type: 'Miscellaneous' }), Program.distinct('year', { colid })]);
  return { saved, used: used.filter(Boolean).slice(0, 500), years: years.filter(Boolean).sort().reverse() };
}

/* ---------- Excel: one row for each payment ---------- */
async function checkUpload(colid, list, outsider) {
  if (!Array.isArray(list) || !list.length || list.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload');
  if (list.length > 500) throw fail('Upload at most 500 rows at a time');
  const regnos = [...new Set(list.map(r => text(r.regno)).filter(Boolean))], found = new Map(), twice = new Set(), seen = new Set(), people = new Set();
  if (!outsider && regnos.length) for (const s of await User.find({ colid, role: /^student$/i, regno: { $in: regnos.map(exact) } }).select('name regno academicyear').lean()) { const k = text(s.regno).toLowerCase(); if (found.has(k)) twice.add(k); found.set(k, s); }
  const out = [];
  for (const [i, r] of list.entries()) {
    const row = { rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(['regno', 'name', 'phone', 'email', 'address', 'academicyear', 'programcode', 'feeitem', 'feecategory', 'amount', 'datepaid', 'paymode', 'reference', 'bankname', 'sourcebank', 'receiverbank', 'chequedate', 'remarks'].map(f => [f, text(r[f])])) };
    try {
      const [item] = cleanItems([{ feeitem: row.feeitem, feecategory: row.feecategory, amount: row.amount }]), mode = C.MODES.find(m => m.toLowerCase() === row.paymode.toLowerCase()); if (!mode) throw fail(`Payment mode must be ${C.MODES.join(', ')}`);
      if (!row.datepaid) throw fail('Date paid is missing'); C.day(row.datepaid);
      const pay = { paymode: mode, chequedate: row.chequedate, bankname: row.bankname, ...(mode !== 'Cheque' ? { paydetails: [row.sourcebank && `Source bank: ${row.sourcebank}`, row.receiverbank && `Receiver bank: ${row.receiverbank}`].filter(Boolean).join('; ') } : {}), ...(mode === 'Cheque' ? { chequenumber: row.reference } : { reference: row.reference }) }; cleanMode(pay);
      let who, name = row.name;
      if (outsider) { const p = await cleanPerson(colid, row), k = [`${p.name}|${p.phone}`.toLowerCase(), row.email && p.email, row.regno && p.regno.toLowerCase()].filter(Boolean); if (k.some(x => people.has(x))) throw fail('This person is repeated in the file. Collect the second payment under From students.'); k.forEach(x => people.add(x)); who = { person: row }; }
      else { const k = row.regno.toLowerCase(), s = found.get(k); if (!row.regno) throw fail('Reg no is missing'); if (!s) throw fail('No student has this reg no'); if (twice.has(k)) throw fail('Two students have this reg no'); if (!row.academicyear && !text(s.academicyear)) throw fail('Academic year is missing'); name = s.name; who = { studentid: String(s._id) }; }
      const key = [row.regno || row.phone, row.feeitem, item.paise, row.datepaid, row.reference].join('|').toLowerCase(); if (seen.has(key)) throw fail('This payment is repeated in the file'); seen.add(key);
      out.push({ ...row, name, amount: item.paise / 100, paymode: mode, data: { ...who, ...pay, academicyear: row.academicyear, datepaid: row.datepaid, remarks: row.remarks, items: [{ feeitem: row.feeitem, feecategory: row.feecategory, amount: row.amount }], requestid: crypto.createHash('sha256').update([outsider ? 'n' : 's', key, row.name].join('|')).digest('hex') } });
    } catch (e) { if (!e.status) throw e; out.push({ ...row, error: e.message }); }
  }
  // The same row uploaded before has the same receipt number.
  const ids = new Map(out.filter(r => r.data).map(r => [`MISC-${colid}-${crypto.createHash('sha256').update(`${colid}:${r.data.requestid}`).digest('hex').slice(0, 16).toUpperCase()}`, r]));
  for (const x of (await Promise.all([Receipt, Cheque].map(M => M.find({ colid, transactionid: { $in: [...ids.keys()] } }).select('transactionid').lean()))).flat()) { const r = ids.get(x.transactionid); if (!r.data) continue; r.error = 'This payment was already uploaded'; delete r.data; }
  return out;
}
async function upload(actor, list, outsider) {
  const out = [];
  for (const { data, ...r } of await checkUpload(Number(actor.colid), list, outsider)) {
    if (r.error) { out.push({ ...r, status: 'Not saved' }); continue; }
    try { const x = await collect(actor, data); out.push({ ...r, regno: x.regno, status: 'Saved' }); } catch (e) { if (!e.status) console.error('Miscellaneous upload', e.message); out.push({ ...r, status: 'Not saved', error: e.status ? e.message : 'This row could not be saved' }); }
  }
  return out;
}
module.exports = { cleanItems, cleanPerson, collect, options, checkUpload, upload, plainDay, today, cents, requestId, exact };
