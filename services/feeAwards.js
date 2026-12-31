// Scholarships and concessions. A scholarship goes to the student's credit ledger; a concession lowers one fee item in the
// student ledger (the ledger is created from the fee structure first when it is missing).
const crypto = require('crypto'), User = require('../Models/user'), Ledger = require('../Models/ledgerstud'), Program = require('../Models/mprograms'), Qr = require('../Models/counterqrpaymentds'), { AwardRule: Rule, Award, AwardLetter: Letter } = require('../Models/feeawardds');
const C = require('./creditLedger'), F = require('./feesCollection'), Make = require('./ledgerFromStructure'), { text, fail, r2 } = require('./feesDeskReport'), { today, exact } = require('./miscFees'), { GONE } = require('./admissionDesk');
const KINDS = ['Scholarship', 'Concession'], GENDERS = ['Male', 'Female', 'Other'], low = v => text(v).toLowerCase(), paise = C.paise, ID = /^[a-f\d]{24}$/i;
const PERSON = 'name regno email phone address fathername academicyear admissionyear regulation program programcode semester section category feecategory gender quota status status1 excluded admissionapplicationid institution Major Minor colid photo';
const kindOf = v => { const k = KINDS.find(x => low(x) === low(v)); if (!k) throw fail('Choose scholarship or concession'); return k; };
const sexOf = v => { const s = low(v); return /^m(ale)?$/.test(s) ? 'male' : /^f(emale)?$/.test(s) ? 'female' : s; };
const away = s => GONE.test(text(s.status1)) || /^(yes|excluded|true)$/i.test(text(s.excluded)) || (text(s.status) !== '' && /^(0|inactive)$/i.test(text(s.status)));
// Every field written in the rule must be the same on the student. A student whose category or gender is missing does not match a rule that needs it.
const fits = (r, s) => low(s.academicyear) === low(r.academicyear) && (!r.programcode || low(s.programcode) === low(r.programcode)) && (!r.category || [s.category, s.feecategory].some(c => low(c) === low(r.category))) && (!r.gender || sexOf(s.gender) === sexOf(r.gender)) && (!r.semester || low(s.semester) === low(r.semester));
const person = s => ({ studentid: String(s._id), student: text(s.name), ...Object.fromEntries(['regno', 'email', 'phone', 'address', 'fathername', 'academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section', 'gender', 'quota'].map(k => [k, text(s[k])])), category: text(s.category) || text(s.feecategory) });
const why = r => [r.academicyear, r.programcode || 'All programs', r.category || 'All categories', r.gender || 'All genders', ...(r.kind === 'Concession' ? [r.semester ? `Semester ${r.semester}` : 'Present semester', r.feeitem] : [])].join(' · ');

/* ---------- rules ---------- */
async function cleanRule(colid, b = {}, sure) {
  const kind = kindOf(b.kind), concession = kind === 'Concession', errors = {}, v = { kind, ...Object.fromEntries(['name', 'academicyear', 'programcode', 'category', 'gender', 'semester', 'feegroup', 'feeitem', 'remarks'].map(k => [k, text(b[k])])) };
  if (v.name.length < 3 || v.name.length > 120) errors.name = 'Write a name of 3 to 120 letters'; if (!v.academicyear) errors.academicyear = 'Choose the academic year'; if (v.remarks.length > 500) errors.remarks = 'At most 500 letters';
  v.gender = v.gender ? GENDERS.find(g => sexOf(g) === sexOf(v.gender)) || '' : ''; if (text(b.gender) && !v.gender) errors.gender = 'Choose Male, Female or Other';
  v.valuetype = concession && low(b.valuetype) === 'percent' ? 'Percent' : 'Amount'; const n = Number(b.value);
  if (typeof b.value === 'object' || text(b.value) === '' || !Number.isFinite(n) || n <= 0) errors.value = 'Enter more than 0'; else if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) errors.value = 'Use at most 2 decimals'; else if (v.valuetype === 'Percent' && n > 100) errors.value = 'At most 100 percent'; else if (n > 1e7) errors.value = 'At most ₹1,00,00,000'; else if (v.valuetype === 'Amount' && n < 1) errors.value = 'At least ₹1';
  v.value = r2(n);
  if (concession) { if (!v.feeitem) errors.feeitem = 'Choose the fee item'; else if (v.feeitem.length > 200) errors.feeitem = 'The name is too long'; } else { v.feeitem = ''; v.feegroup = ''; v.semester = ''; }
  if (v.academicyear) {
    const p = await Program.findOne({ colid, year: v.academicyear, ...(v.programcode ? { programcode: exact(v.programcode) } : {}) }).select('program programcode').lean();
    if (!p) errors[v.programcode ? 'programcode' : 'academicyear'] = v.programcode ? 'This program is not in Program master for the academic year' : 'No program has this academic year in Program master'; v.program = v.programcode && p ? text(p.program) : ''; if (v.programcode && p) v.programcode = text(p.programcode);
  }
  if (Object.keys(errors).length) throw fail2(Object.values(errors)[0], 400, { errors });
  for (const k of ['autoexisting', 'autonew']) v[k] = b[k] === true || /^(yes|true)$/i.test(text(b[k])); v.active = b.active === undefined || b.active === true || /^(yes|true|active)$/i.test(text(b.active));
  v.scopekey = [kind, v.academicyear, v.programcode, v.category, v.gender, v.semester, v.feeitem, v.name].map(low).join('|');
  const others = await Rule.find({ colid, kind, academicyear: v.academicyear, ...(ID.test(text(b.id)) ? { _id: { $ne: b.id } } : {}) }).lean(), same = others.find(r => low(r.name) === low(v.name) && low(r.programcode) === low(v.programcode) && low(r.category) === low(v.category) && low(r.gender) === low(v.gender) && low(r.semester) === low(v.semester));
  if (same) throw fail2(`${same.name} is already there for the same year, program, category and gender`, 409, { errors: { name: 'Already there' } });
  const meet = (x, y) => !x || !y || low(x) === low(y), overlap = v.active ? others.filter(r => r.active && ['programcode', 'category', 'gender', ...(concession ? ['semester'] : [])].every(k => meet(r[k], v[k])) && (!concession || low(r.feeitem) === low(v.feeitem))) : [];
  if (overlap.length && !sure) throw fail2(`Some students would also match ${overlap.slice(0, 3).map(r => r.name).join(', ')}${overlap.length > 3 ? ` and ${overlap.length - 3} more` : ''}. They would get both.`, 409, { overlap: overlap.map(r => ({ name: r.name, text: why(r) })) });
  return v;
}
const fail2 = (m, status, extra) => Object.assign(fail(m, status), { extra });
const oneRule = async (colid, id) => { const r = ID.test(text(id)) && await Rule.findOne({ _id: id, colid }).lean(); if (!r) throw fail('This rule was not found. Refresh the page.', 404); return r; };
const LOCKED = ['academicyear', 'programcode', 'category', 'gender', 'semester', 'valuetype', 'value', 'feeitem'];
async function saveRule(actor, b = {}) {
  const colid = Number(actor.colid), v = await cleanRule(colid, b, b.overlapok === true);
  try {
    if (!text(b.id)) return (await Rule.create({ colid, ...v, createdby: actor.email, createdbyname: actor.name })).toObject();
    const old = await oneRule(colid, b.id); if (old.kind !== v.kind) throw fail('The type cannot be changed');
    const changed = LOCKED.some(k => low(old[k]) !== low(v[k])), given = changed ? await Award.countDocuments({ colid, ruleid: String(old._id), status: 'Active' }) : 0;
    if (given) throw fail(`Already given to ${given} student${given === 1 ? '' : 's'}, so who gets it and the amount cannot change. Turn this one off and add a new one.`, 409);
    return await Rule.findOneAndUpdate({ _id: old._id, colid }, { $set: { ...v, updatedby: actor.email } }, { new: true }).lean();
  } catch (e) { if (e.code === 11000) throw fail('The same rule is already there', 409); throw e; }
}
async function deleteRule(actor, id) {
  const colid = Number(actor.colid), r = await oneRule(colid, id); if (await Award.exists({ colid, ruleid: String(r._id) })) throw fail('This was already given to students, so it is kept for the records. Turn it off instead.', 409); await Rule.deleteOne({ _id: r._id, colid });
}
const studentsQ = (colid, r) => ({ colid, role: /^student$/i, academicyear: exact(r.academicyear), ...(r.programcode ? { programcode: exact(r.programcode) } : {}) });
async function waiting(colid, rule) {
  const [list, had] = await Promise.all([User.find(studentsQ(colid, rule)).select(PERSON).sort({ name: 1 }).lean(), rule._id ? Award.distinct('studentid', { colid, ruleid: String(rule._id) }) : []]), done = new Set(had);
  // A student whose award was cancelled is not given it again by itself; staff can still choose them.
  return list.filter(s => fits(rule, s) && !away(s) && !done.has(String(s._id)));
}
async function rules(colid, kind) {
  kind = kindOf(kind); const list = await Rule.find({ colid, kind }).sort({ active: -1, createdAt: -1 }).lean(), years = [...new Set(list.map(r => r.academicyear))];
  const [people, given, had] = await Promise.all([User.find({ colid, role: /^student$/i, academicyear: { $in: years.map(exact) } }).select('academicyear programcode semester category feecategory gender status status1 excluded').lean(), Award.aggregate([{ $match: { colid, kind, status: 'Active' } }, { $group: { _id: '$ruleid', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]), Award.find({ colid, kind }).select('ruleid studentid').lean()]);
  const by = new Map(given.map(g => [g._id, g])), held = new Set(had.map(a => `${a.ruleid}|${a.studentid}`)), live = people.filter(s => !away(s));
  return list.map(r => { const id = String(r._id), match = live.filter(s => fits(r, s)); return { ...r, _id: id, who: why(r), matching: match.length, waiting: match.filter(s => !held.has(`${id}|${s._id}`)).length, given: by.get(id)?.count || 0, amount: r2(by.get(id)?.amount) }; });
}
async function options(colid) {
  const [mcats, cats, fcats, sems, masters, items, ledger] = await Promise.all([require('../Models/studentcategoryds').distinct('category', { colid, active: 'Yes' }), User.distinct('category', { colid, role: /^student$/i }), User.distinct('feecategory', { colid, role: /^student$/i }), User.distinct('semester', { colid, role: /^student$/i }), require('../Models/feeconfigurationnewds').Master.find({ colid, active: 'Yes', kind: 'items' }).select('name').lean(), require('../Models/fees').distinct('feeeitem', { colid }), Ledger.distinct('feeitem', { colid })]);
  const tidy = l => [...new Map(l.map(text).filter(x => x && !/^na$/i.test(x)).map(x => [low(x), x])).values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return { categories: tidy([...(mcats.length ? mcats : ['General', 'SC', 'ST', 'OBC']), ...cats, ...fcats]), genders: GENDERS, semesters: tidy(sems), feeitems: tidy([...masters.map(m => m.name), ...items, ...ledger]) };
}
// How many students a rule on screen would reach, before it is saved.
async function count(colid, b = {}) { const r = { ...Object.fromEntries(['academicyear', 'programcode', 'category', 'gender', 'semester'].map(k => [k, text(b[k])])), ...(ID.test(text(b.id)) ? { _id: b.id } : {}) }; return { count: r.academicyear ? (await waiting(colid, r)).length : 0 }; }

/* ---------- what a concession is worth ---------- */
const isFine = l => /^fine:/.test(text(l.feeid));
function worth(rule, rows) {
  const same = rows.filter(l => low(l.feeitem) === low(rule.feeitem) && !isFine(l) && !l.feetransferretired); if (!same.length) return { problem: `${rule.feeitem} is not in this student’s ledger for the semester` };
  const l = same.filter(x => paise(x.balance) > 0).sort((a, b) => paise(b.balance) - paise(a.balance))[0]; if (!l) return { problem: `${rule.feeitem} is already fully paid` };
  const full = rule.valuetype === 'Percent' ? Math.round(paise(l.amount) * rule.value / 100) : paise(rule.value), take = Math.min(full, paise(l.balance)); if (take <= 0) return { problem: 'The concession comes to zero' };
  return { row: l, amountP: take, note: take < full ? `Lowered from ₹${full / 100} to the balance left` : '' };
}
const scopeFor = (rule, s) => ({ academicyear: text(s.academicyear), programcode: text(s.programcode), semester: text(rule.semester) || text(s.semester) });
async function preview(colid, id) {
  const rule = await oneRule(colid, id), list = await waiting(colid, rule), shown = list.slice(0, 2000), by = new Map();
  if (rule.kind === 'Concession') for (const l of await Ledger.find({ colid, regno: { $in: shown.map(s => s.regno).filter(Boolean) }, academicyear: exact(rule.academicyear), programtransferid: { $not: /./ } }).select('regno semester programcode feeitem amount balance feeid feetransferretired').lean()) { const k = `${low(l.regno)}|${low(l.programcode)}|${low(l.semester)}`; by.set(k, [...(by.get(k) || []), l]); }
  const rows = shown.map(s => { const base = { _id: String(s._id), name: s.name, regno: s.regno, programcode: s.programcode, semester: s.semester, category: text(s.category) || text(s.feecategory), gender: s.gender || '' }; if (rule.kind === 'Scholarship') return { ...base, amount: rule.value };
    const at = scopeFor(rule, s), own = by.get(`${low(s.regno)}|${low(at.programcode)}|${low(at.semester)}`); if (!own?.some(l => !isFine(l))) return { ...base, amount: rule.valuetype === 'Amount' ? rule.value : null, note: 'The ledger will be created first' }; const w = worth(rule, own); return w.problem ? { ...base, problem: w.problem } : { ...base, amount: w.amountP / 100, note: w.note }; });
  return { rule: { ...rule, who: why(rule) }, total: list.length, rows };
}

/* ---------- give and cancel ---------- */
const newNo = kind => `${kind === 'Scholarship' ? 'SCH' : 'CON'}-${today().replace(/-/g, '')}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
// rule: a saved rule, or one made for a single student by server code ({ _id, kind, name, academicyear, valuetype, value, feeitem, active }).
const give = async (actor, ruleid, studentid, source, remarks) => grant(actor, await oneRule(Number(actor.colid), ruleid), studentid, source, remarks);
async function grant(actor, rule, studentid, source, remarks = '') {
  const colid = Number(actor.colid); if (!rule.active) throw fail(`${rule.name} is turned off`);
  if (!ID.test(text(studentid))) throw fail('Select a student'); const s = await User.findOne({ _id: studentid, colid, role: /^student$/i }).select(PERSON).lean(); if (!s) throw fail('Student not found', 404);
  if (!text(s.regno)) throw fail('This student has no registration number'); if (away(s)) throw fail('This student is inactive or their admission is cancelled'); if (!fits(rule, s)) throw fail(`${text(s.name)} does not match ${rule.name} (${why(rule)})`);
  const livekey = `${rule._id}:${s._id}`; if (await Award.exists({ livekey })) throw fail(`${text(s.name)} already has ${rule.name}`, 409);
  const concession = rule.kind === 'Concession', scope = scopeFor(rule, s); let made = { created: 0 };
  if (concession) { if (!scope.programcode || !scope.semester) throw fail('This student has no program or semester'); made = await Make.ensure(colid, s, scope, { gender: true, quota: true }, actor); if (made.nofees) throw fail(`No ledger and no matching fees for ${scope.programcode} semester ${scope.semester}`); }
  const base = { colid, kind: rule.kind, awardno: newNo(rule.kind), ruleid: String(rule._id), rulename: rule.name, livekey, ...person(s), ...(concession ? { semester: scope.semester } : {}), valuetype: rule.valuetype, value: rule.value, source, remarks: text(remarks).slice(0, 300), awarddate: new Date(today()), createdby: actor.email, createdbyname: actor.name };
  let doc; try {
    doc = await C.tx(async session => {
      if (!concession) {
        const [a] = await Award.create([{ ...base, amount: rule.value }], { session }), leadid = await C.leadOf(colid, { applicationid: s.admissionapplicationid, email: s.email, phone: s.phone });
        const credit = await C.add({ colid, ...C.identity(s, leadid), ...Object.fromEntries(['academicyear', 'admissionyear', 'regulation', 'program', 'programcode', 'semester', 'section'].map(k => [k, text(s[k])])), feegroup: 'Scholarship', feecategory: base.category || 'Scholarship', feeitem: rule.name, amount: rule.value, datepaid: new Date(today()), paymode: 'Scholarship', reference: base.awardno, paydetails: 'Scholarship granted', remarks: base.remarks, source: 'Scholarship', sourceref: `award:${a._id}`, collectedby: actor.email, collectedbyname: actor.name }, s, session, false);
        return Award.findByIdAndUpdate(a._id, { $set: { creditid: String(credit._id), creditno: credit.creditno } }, { new: true, session }).lean();
      }
      const w = worth(rule, await Ledger.find(Make.scopeQ(colid, s, scope)).session(session).lean()); if (w.problem) throw fail(w.problem, 409); const l = w.row;
      if (await Qr.exists({ colid, regno: s.regno, 'items.ledgerid': String(l._id), $or: [{ status: 'Waiting', expiresAt: { $gt: new Date() } }, { status: { $in: ['Paid', 'Review'] } }] }).session(session)) throw fail('An online or QR payment for this fee is open. Finish or cancel it first.', 409);
      const left = (paise(l.balance) - w.amountP) / 100, was = paise(l.concession);
      const ok = await Ledger.updateOne({ _id: l._id, colid, balance: l.balance, concession: l.concession ?? null }, { $set: { concession: (was + w.amountP) / 100, balance: left, ...(left <= 0 ? { status: 'paid' } : {}) }, $push: { approvalhistory: { action: 'Concession given', transactionid: base.awardno, user: actor.email, date: new Date(), oldbalance: l.balance, newbalance: left, concession: w.amountP / 100, remarks: rule.name } } }, { session }); if (ok.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
      const [a] = await Award.create([{ ...base, amount: w.amountP / 100, feegroup: l.feegroup, feeitem: l.feeitem, feeamount: l.amount, ledgerid: String(l._id), ledgercreated: made.created > 0 }], { session }); return a.toObject();
    });
  } catch (e) { if (e.code === 11000) throw fail(`${text(s.name)} already has ${rule.name}`, 409); throw e; }
  if (doc.ledgerid) await C.afterLedger([doc.ledgerid]); return doc;
}
async function giveMany(actor, b = {}) {
  const ids = [...new Set((Array.isArray(b.studentids) ? b.studentids : []).map(text))]; if (!ids.length) throw fail('Select at least one student'); if (ids.length > 50) throw fail('Send at most 50 students at a time'); await oneRule(Number(actor.colid), b.ruleid);
  const results = []; for (const id of ids) try { const a = await give(actor, b.ruleid, id, b.auto === true ? 'Existing students' : 'Chosen by staff', b.remarks); results.push({ id, ok: true, amount: a.amount, awardid: String(a._id) }); } catch (e) { if (!e.status) console.error('Fee award', e.message); results.push({ id, ok: false, message: e.status ? e.message : 'Could not be saved. Try again.' }); }
  return { results };
}
async function cancel(actor, id, reason) {
  const colid = Number(actor.colid); reason = text(reason); if (reason.length < 5 || reason.length > 300) throw fail('Write why it is cancelled (5 to 300 letters)');
  const a = ID.test(text(id)) && await Award.findOne({ _id: id, colid }).lean(); if (!a) throw fail('Not found. Refresh the page.', 404); if (a.status === 'Cancelled') throw fail('This is already cancelled', 409);
  // Cancelling the credit also marks the award (services/creditLedger.js), in the same step.
  if (a.kind === 'Scholarship') { await C.cancel(actor, a.creditid, reason); return Award.findById(a._id).lean(); }
  const doc = await C.tx(async session => {
    const l = await Ledger.findOne({ _id: a.ledgerid, colid }).session(session).lean(); if (!l) throw fail('The fee is no longer in the ledger', 409); if (l.feetransferretired) throw fail('The student moved to another program, so this concession is closed', 409); if (paise(l.concession) < paise(a.amount)) throw fail('The concession in the ledger was changed. Correct it in the student ledger.', 409);
    const back = (paise(l.balance) + paise(a.amount)) / 100, ok = await Ledger.updateOne({ _id: l._id, colid, balance: l.balance, concession: l.concession }, { $set: { concession: (paise(l.concession) - paise(a.amount)) / 100, balance: back, status: 'Active' }, $push: { approvalhistory: { action: 'Concession cancelled', transactionid: a.awardno, user: actor.email, date: new Date(), oldbalance: l.balance, newbalance: back, remarks: reason } } }, { session }); if (ok.matchedCount !== 1) throw fail('The ledger changed while saving. Try again.', 409);
    return closed(colid, { _id: a._id }, actor, reason, session);
  });
  await C.afterLedger([a.ledgerid]); return doc;
}
async function closed(colid, q, actor, reason, session) {
  const d = await Award.findOneAndUpdate({ colid, status: 'Active', ...q }, { $set: { status: 'Cancelled', cancelreason: reason, cancelledby: actor.email, cancelledat: new Date() }, $unset: { livekey: 1 } }, { new: true, session }).lean(); if (!d) throw fail('This changed while saving. Refresh the page.', 409); return d;
}

/* ---------- new admissions ---------- */
// s may be a lead or a student: the program, year and semester come from the admission.
async function forNew(colid, s, at) {
  const who = { ...s, ...Object.fromEntries(['academicyear', 'programcode', 'semester'].map(k => [k, text(at[k])])) }, list = (await Rule.find({ colid, active: true, autonew: true, academicyear: exact(who.academicyear) }).sort({ kind: -1, name: 1 }).lean()).filter(r => fits(r, who));
  return list.map(r => ({ _id: String(r._id), kind: r.kind, name: r.name, who: why(r), valuetype: r.valuetype, value: r.value, feeitem: r.feeitem }));
}
// Every active rule that fits a new student, so staff can also choose the ones that are not suggested automatically.
async function matching(colid, s, at) {
  const who = { ...s, ...Object.fromEntries(['academicyear', 'programcode', 'semester'].map(k => [k, text(at[k])])) };
  return (await Rule.find({ colid, active: true, academicyear: exact(who.academicyear) }).sort({ kind: -1, name: 1 }).lean()).filter(r => fits(r, who)).map(r => ({ _id: String(r._id), kind: r.kind, name: r.name, who: why(r), valuetype: r.valuetype, value: r.value, feeitem: r.feeitem, auto: r.autonew }));
}
// ids: the chosen rules, or 'all'. A problem here never undoes the admission.
async function giveNew(actor, colid, admitted, ids) {
  if (ids !== 'all' && !(Array.isArray(ids) && ids.length)) return []; const by = { colid, email: actor.email, name: actor.name || actor.email }, out = [];
  try {
    const s = await User.findOne({ _id: admitted.userid, colid }).select(PERSON).lean(), list = await forNew(colid, s, s);
    for (const r of list.filter(x => ids === 'all' || ids.map(String).includes(x._id))) try { const a = await give(by, r._id, admitted.userid, 'New admission'); out.push({ kind: r.kind, name: r.name, ok: true, amount: a.amount, awardid: String(a._id) }); } catch (e) { if (!e.status) console.error('Award on admission', e.message); out.push({ kind: r.kind, name: r.name, ok: false, message: e.status ? e.message : 'Could not be saved. Give it from Fees dashboard admin.' }); }
  } catch (e) { console.error('Awards on admission', e.message); }
  return out;
}

/* ---------- letters ---------- */
const TEXT = { Scholarship: { title: 'Scholarship grant letter', body: 'Dear {{student}},\n\nWe are pleased to inform you that you have been granted the {{award}} for the academic year {{academicyear}}.\n\nA scholarship of ₹{{amount}} ({{amountinwords}}) has been added to your credit ledger. You can use it to pay your fees.\n\nWe congratulate you and wish you success in your studies.' }, Concession: { title: 'Fee concession letter', body: 'Dear {{student}},\n\nWe are pleased to inform you that you have been granted the {{award}} for the academic year {{academicyear}}.\n\nA concession of ₹{{amount}} ({{amountinwords}}) has been given on {{feeitem}} for semester {{semester}}. The amount is already reduced in your fees ledger.\n\nWe wish you success in your studies.' } };
const letterFor = async (colid, kind) => { const l = await Letter.findOne({ colid, kind: kindOf(kind) }).lean(); return { kind: kindOf(kind), title: l?.title || TEXT[kindOf(kind)].title, body: l?.body || TEXT[kindOf(kind)].body, signatory: l?.signatory || 'Authorised signatory' }; };
const FIELDS = ['student', 'regno', 'fathername', 'program', 'programcode', 'academicyear', 'semester', 'category', 'gender', 'quota', 'award', 'awardno', 'amount', 'amountinwords', 'feeitem', 'date'];
async function saveLetter(actor, b = {}) {
  const kind = kindOf(b.kind), title = text(b.title), body = typeof b.body === 'string' ? b.body.trim() : '', signatory = text(b.signatory); if (title.length < 3 || title.length > 120) throw fail('Write a heading of 3 to 120 letters'); if (body.length < 20 || body.length > 5000) throw fail('Write the letter (20 to 5000 letters)'); if (!signatory || signatory.length > 200) throw fail('Write who signs the letter');
  const bad = [...body.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map(m => m[1]).find(k => !FIELDS.includes(k)); if (bad !== undefined) throw fail(`{{${bad}}} is not a field that can be filled in`);
  await Letter.findOneAndUpdate({ colid: Number(actor.colid), kind }, { $set: { title, body, signatory, updatedby: actor.email } }, { upsert: true }); return letterFor(Number(actor.colid), kind);
}
async function letters(colid, ids) {
  const list = [...new Set((Array.isArray(ids) ? ids : []).map(text))]; if (!list.length || list.some(i => !ID.test(i))) throw fail('Select at least one award'); if (list.length > 200) throw fail('Print at most 200 letters at a time');
  const [rows, institution] = await Promise.all([Award.find({ colid, _id: { $in: list }, status: 'Active' }).sort({ student: 1 }).lean(), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]); if (!rows.length) throw fail('Letters are made only for active awards');
  const kinds = [...new Set(rows.map(r => r.kind))]; return { rows, institution: institution || {}, letters: Object.fromEntries(await Promise.all(kinds.map(async k => [k, await letterFor(colid, k)]))) };
}
async function forStudent(colid, id) {
  if (!ID.test(text(id))) throw fail('Select a student'); const s = await User.findOne({ _id: id, colid, role: /^student$/i }).select(PERSON).lean(); if (!s) throw fail('Student not found', 404);
  const [list, had] = await Promise.all([Rule.find({ colid, active: true, academicyear: exact(s.academicyear) }).lean(), Award.find({ colid, studentid: String(s._id) }).sort({ createdAt: -1 }).lean()]), live = new Set(had.filter(a => a.status === 'Active').map(a => a.ruleid));
  return { student: { _id: String(s._id), photo: s.photo || '', ...person(s), name: s.name }, awards: had, rules: list.filter(r => fits(r, s)).map(r => ({ _id: String(r._id), kind: r.kind, name: r.name, who: why(r), valuetype: r.valuetype, value: r.value, feeitem: r.feeitem, given: live.has(String(r._id)) })) };
}
async function summary(colid) {
  const [rows, given] = await Promise.all([Rule.aggregate([{ $match: { colid, active: true } }, { $group: { _id: '$kind', n: { $sum: 1 } } }]), Award.aggregate([{ $match: { colid, status: 'Active' } }, { $group: { _id: '$kind', students: { $addToSet: '$studentid' }, amount: { $sum: '$amount' } } }])]);
  return Object.fromEntries(KINDS.map(k => { const g = given.find(x => x._id === k); return [low(k), { rules: rows.find(x => x._id === k)?.n || 0, students: g?.students.length || 0, amount: r2(g?.amount) }]; }));
}

/* ---------- Excel ---------- */
const listOf = input => { if (!Array.isArray(input) || !input.length || input.some(r => !r || typeof r !== 'object')) throw fail('There are no rows to upload'); if (input.length > 500) throw fail('Upload at most 500 rows at a time'); return input; };
async function checkRules(colid, kind, input) {
  const out = [], seen = new Set();
  for (const [i, r] of listOf(input).entries()) {
    const row = { rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(['name', 'academicyear', 'programcode', 'category', 'gender', 'semester', 'feeitem', 'valuetype', 'value', 'existing', 'newstudents', 'remarks'].map(k => [k, text(r[k])])) };
    try { for (const k of ['existing', 'newstudents']) if (row[k] && !/^(yes|no)$/i.test(row[k])) throw fail(`Write Yes or No in ${k === 'existing' ? 'Existing Students' : 'New Students'}`); if (row.valuetype && !/^(amount|percent)$/i.test(row.valuetype)) throw fail('Write Amount or Percent'); if (low(row.valuetype) === 'percent' && kind === 'Scholarship') throw fail('A scholarship is always an amount');
      row.data = await cleanRule(colid, { ...row, kind, autoexisting: row.existing, autonew: row.newstudents, active: true }, true); if (seen.has(row.data.scopekey)) throw fail('This row is repeated in the file'); seen.add(row.data.scopekey);
    } catch (e) { if (!e.status) throw e; row.error = e.message; } out.push(row);
  }
  return out;
}
async function uploadRules(actor, kind, input) {
  const out = []; for (const { data, ...r } of await checkRules(Number(actor.colid), kind, input)) { if (r.error) { out.push({ ...r, status: 'Not saved' }); continue; } try { await Rule.create({ colid: Number(actor.colid), ...data, createdby: actor.email, createdbyname: actor.name }); out.push({ ...r, status: 'Saved' }); } catch (e) { out.push({ ...r, status: 'Not saved', error: e.code === 11000 ? 'Already there' : 'Could not be saved' }); } } return out;
}
async function checkAwards(colid, kind, input) {
  const list = await Rule.find({ colid, kind, active: true }).lean(), out = [], seen = new Set();
  for (const [i, r] of listOf(input).entries()) {
    const row = { rowNumber: Number(r.rowNumber) || i + 2, regno: text(r.regno), name: text(r.name), remarks: text(r.remarks) };
    try {
      if (!row.regno) throw fail('Reg no is missing'); if (!row.name) throw fail(`Write the ${low(kind)} name`); const found = await User.find({ colid, role: /^student$/i, regno: exact(row.regno) }).select(PERSON).limit(2).lean(); if (found.length !== 1) throw fail(found.length ? 'Two students have this reg no' : 'No student has this reg no'); const s = found[0]; row.student = s.name;
      const named = list.filter(x => low(x.name) === low(row.name)); if (!named.length) throw fail(`No active ${low(kind)} has this name`); const rule = named.find(x => fits(x, s)); if (!rule) throw fail(`The student does not match this ${low(kind)}`); const k = `${rule._id}:${s._id}`; if (seen.has(k)) throw fail('This row is repeated in the file'); seen.add(k); if (await Award.exists({ livekey: k })) throw fail('The student already has it');
      row.value = rule.valuetype === 'Percent' ? `${rule.value}%` : `₹${rule.value}`; row.data = { ruleid: String(rule._id), studentid: String(s._id) };
    } catch (e) { if (!e.status) throw e; row.error = e.message; } out.push(row);
  }
  return out;
}
async function uploadAwards(actor, kind, input) {
  const out = []; for (const { data, ...r } of await checkAwards(Number(actor.colid), kind, input)) { if (r.error) { out.push({ ...r, status: 'Not saved' }); continue; } try { await give(actor, data.ruleid, data.studentid, 'Excel', r.remarks); out.push({ ...r, status: 'Saved' }); } catch (e) { if (!e.status) console.error('Award upload', e.message); out.push({ ...r, status: 'Not saved', error: e.status ? e.message : 'Could not be saved' }); } } return out;
}
module.exports = { KINDS, FIELDS, kindOf, fits, worth, saveRule, deleteRule, rules, options, count, preview, give, grant, matching, giveMany, cancel, closed, forNew, giveNew, letterFor, saveLetter, letters, forStudent, summary, checkRules, uploadRules, checkAwards, uploadAwards };
