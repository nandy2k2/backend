// Program fees for CRM 2 leads (lead portal). Fees come from fee configuration (Models/fees) for the lead's chosen
// program (programs interested), academic year and fee category. A fee is payable once its due date has arrived:
// the Fees payment date for that program and semester when one is set, otherwise the fee's class date.
// Paid items are posted to the Student ledger (user = lead email, regno = lead email until enrollment) and the
// payment itself stays on the lead (crm2leadpaymentds) so counselors and admins see it in the lead screens.
const crypto = require('node:crypto');
const Fees = require('../Models/fees');
const Dates = require('../Models/feespaymentdateds');
const Ledger = require('../Models/ledgerstud');
const Payment = require('../Models/crm2leadpaymentds');
const Adjust = require('../Models/crm2leadfeeadjustds');

const text = value => String(value ?? '').trim();
const escape = value => text(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = value => new RegExp(`^${escape(value)}$`, 'i');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const INACTIVE = /reject|inactive|delet|cancel/i;
const PURPOSE = 'Program fees';
const endOfToday = (now = new Date()) => { const day = new Date(now); day.setHours(23, 59, 59, 999); return day; };
const money = value => Math.round((Number(value) || 0) * 100) / 100;

// Staff-set fee category wins; otherwise the category the lead declared (General / SC / ST / OBC).
const leadCategory = lead => text(lead.feecategory) || text(lead.category);
const matches = (feeValue, leadValue) => !text(feeValue) || /^(all|any|na|both)$/i.test(text(feeValue)) || !text(leadValue) || text(feeValue).toLowerCase() === text(leadValue).toLowerCase();

function chosenProgram(lead, academicyear, programcode) {
  const choice = (lead.programsinterested || []).find(row => text(row.academicyear) === text(academicyear) && text(row.programcode).toLowerCase() === text(programcode).toLowerCase());
  if (!choice) throw fail('Choose one of your programs interested');
  return choice;
}

async function paidFeeIds(lead, feeids) {
  if (!feeids.length) return new Set();
  const [ledger, payments] = await Promise.all([
    lead.email ? Ledger.find({ colid: lead.colid, user: exact(lead.email), feeid: { $in: feeids }, paid: { $gt: 0 } }).select('feeid').lean() : [],
    Payment.find({ colid: lead.colid, leadid: lead._id, status: 'Paid', 'items.feeid': { $in: feeids } }).select('items.feeid').lean()
  ]);
  return new Set([...ledger.map(row => text(row.feeid)), ...payments.flatMap(row => (row.items || []).map(item => text(item.feeid)))]);
}

async function feeStructure(lead, { academicyear, programcode }, now = new Date()) {
  const choice = chosenProgram(lead, academicyear, programcode);
  const scope = { colid: lead.colid, academicyear: text(choice.academicyear), programcode: exact(choice.programcode) };
  const category = leadCategory(lead);
  const base = { academicyear: text(choice.academicyear), programcode: text(choice.programcode), program: text(choice.program), category, items: [], total: 0, payable: 0, paid: 0, upcoming: 0 };
  if (!category) return { ...base, needsCategory: true, categories: (await Fees.distinct('feecategory', scope)).filter(Boolean).sort() };
  const fees = (await Fees.find({ ...scope, feecategory: exact(category) }).lean())
    .filter(fee => !INACTIVE.test(text(fee.status)) && matches(fee.gender, lead.gender) && matches(fee.quota, lead.quota) && Number(fee.amount) > 0);
  if (!fees.length) return { ...base, categories: (await Fees.distinct('feecategory', scope)).filter(Boolean).sort() };
  const dates = new Map((await Dates.find(scope).select('semester duedate').lean()).map(row => [text(row.semester), row.duedate]));
  const ids = fees.map(fee => String(fee._id));
  const [paid, adjustments] = await Promise.all([paidFeeIds(lead, ids), Adjust.find({ colid: lead.colid, leadid: lead._id, feeid: { $in: ids } }).lean()]);
  const adjusted = new Map(adjustments.map(row => [text(row.feeid), row]));
  const cutoff = endOfToday(now);
  const items = fees.map(fee => {
    const duedate = dates.get(text(fee.semester)) || fee.classdate || null;
    const adjustment = adjusted.get(String(fee._id)), amount = adjustment ? money(adjustment.amount) : money(fee.amount);
    const isPaid = paid.has(String(fee._id)), due = Boolean(duedate) && new Date(duedate) <= cutoff;
    return {
      feeid: String(fee._id), semester: text(fee.semester), feegroup: text(fee.feegroup), feeitem: text(fee.feeeitem), feetype: text(fee.feetype),
      feecategory: text(fee.feecategory), amount, originalamount: money(fee.amount), duedate,
      ...(adjustment ? { adjusted: true, adjustreason: text(adjustment.reason), adjustedby: text(adjustment.adjustedbyname || adjustment.adjustedby), adjustedat: adjustment.updatedAt } : {}),
      status: isPaid ? 'Paid' : amount <= 0 ? 'Waived' : due ? 'Due' : 'Upcoming'
    };
  }).sort((a, b) => (new Date(a.duedate || 8.64e15) - new Date(b.duedate || 8.64e15)) || a.semester.localeCompare(b.semester, undefined, { numeric: true }) || a.feegroup.localeCompare(b.feegroup) || a.feeitem.localeCompare(b.feeitem));
  const sum = status => money(items.filter(item => item.status === status).reduce((total, item) => total + item.amount, 0));
  const original = money(items.reduce((total, item) => total + item.originalamount, 0)), total = money(items.reduce((sum, item) => sum + item.amount, 0));
  return { ...base, items, total, original, adjustment: money(total - original), payable: sum('Due'), paid: sum('Paid'), upcoming: sum('Upcoming') };
}

const creditRef = payment => `leadpay:${payment._id}`;
// Creates (or reuses) one online payment for the due, unpaid fee items the lead selected.
// usecredit: the lead's credit ledger balance pays first. amount is then only what is left to pay online (0 = nothing).
async function createFeePayment(lead, { academicyear, programcode, feeids, usecredit }, { config, now = new Date() } = {}) {
  if (!config && !usecredit) throw fail('Online payment is not set up yet. Please contact the admissions team.');
  const structure = await feeStructure(lead, { academicyear, programcode }, now);
  const wanted = Array.isArray(feeids) && feeids.length ? new Set(feeids.map(text)) : null;
  const items = structure.items.filter(item => item.status === 'Due' && (!wanted || wanted.has(item.feeid)));
  if (!items.length) throw fail('There are no due fees to pay for this program');
  const ids = items.map(item => item.feeid).sort();
  const pending = await Payment.find({ colid: lead.colid, leadid: lead._id, status: 'Pending', 'items.feeid': { $in: ids } }).lean();
  for (const row of pending) {
    if (row.expiresAt && new Date(row.expiresAt) < now) { await Payment.updateOne({ _id: row._id, status: 'Pending' }, { $set: { status: 'Expired' } }); continue; }
    const same = (row.items || []).map(item => text(item.feeid)).sort().join() === ids.join();
    if (same && (row.orderid || Boolean(row.creditamount) === Boolean(usecredit))) return row;
    if (same) { await Payment.updateOne({ _id: row._id, status: 'Pending', orderid: null }, { $set: { status: 'Cancelled' } }); if (row.creditamount) await require('./creditLedger').release(lead.colid, creditRef(row)); continue; }
    throw fail('A payment for some of these fees is already in progress. Finish it from Payment history or wait until it expires.', 409);
  }
  const total = money(items.reduce((sum, item) => sum + item.amount, 0)), _id = new (require('mongoose').Types.ObjectId)(), expiresAt = new Date(now.getTime() + 86400000);
  let credit = 0;
  if (usecredit === true) {
    const credits = require('./creditLedger'), who = { lead: true, leadid: String(lead._id), email: lead.email, phone: lead.phone };
    credit = Math.min(total, await credits.available(lead.colid, who));
    // The gateway takes at least ₹1.
    if (credit < total && total - credit < 1) credit = money(Math.max(0, total - 1));
    if (credit < total && !config) throw fail('Online payment is not set up yet. Please contact the admissions team.');
    if (credit > 0) await credits.hold(lead.colid, who, creditRef({ _id }), credits.paise(credit), new Date(+expiresAt + 3600000));
  }
  const whole = credit > 0 && credit === total;
  try { return (await Payment.create({
    ...(credit > 0 ? { _id, creditamount: credit } : {}), colid: lead.colid, leadid: lead._id, lead: lead.name, leademail: lead.email, leadphone: lead.phone,
    academicyear: structure.academicyear, program: structure.program, programcode: structure.programcode,
    purpose: PURPOSE, amount: money(total - credit), mode: whole ? 'Manual' : 'Online', method: whole ? 'Credit ledger' : 'Lead portal',
    status: 'Pending', token: crypto.randomBytes(32).toString('hex'), expiresAt,
    configid: config?._id, environment: config?.environment, source: 'Lead portal', items, createdby: lead.email
  })).toObject(); }
  catch (error) { if (credit > 0) await require('./creditLedger').release(lead.colid, creditRef({ _id })); throw error; }
}

// Posts each paid fee item to the Student ledger. Called once, when the payment moves from Pending to Paid.
async function postToLedger(payment) {
  if (!payment?.items?.length) return [];
  const paiddate = payment.paiddate || new Date();
  const ref = text(payment.gatewayref) || text(payment.reference) || text(payment.receiptno);
  // Credit pays the first items. Credit that was no longer there stays as a balance.
  let credit = Math.round((payment.creditused || 0) * 100), short = Math.round((payment.creditamount || 0) * 100) - credit;
  const split = new Map([...payment.items].reverse().map(item => { const missing = Math.min(short, Math.round(item.amount * 100)); short -= missing; return [item, missing / 100]; }));
  const rows = payment.items.map(item => { const paid = money(item.amount - split.get(item)), fromcredit = Math.min(credit, Math.round(paid * 100)) / 100, rest = money(paid - fromcredit); credit -= Math.round(fromcredit * 100); return {
    name: text(payment.lead) || text(payment.leademail), user: text(payment.leademail), regno: text(payment.leademail) || 'NA', student: text(payment.lead) || 'NA',
    email: text(payment.leademail), phone: text(payment.leadphone), crmleadid: String(payment.leadid),
    // An adjusted fee is posted at its configured amount with the reduction as concession.
    feegroup: item.feegroup || 'NA', feeitem: item.feeitem || 'NA', amount: Math.max(item.originalamount ?? item.amount, item.amount), paid,
    concession: money(Math.max(0, (item.originalamount ?? item.amount) - item.amount)), balance: split.get(item),
    cash: 0, upi: 0, cheque: 0, card: 0, pg: payment.mode === 'Online' ? rest : 0, neft: 0,
    paymode: payment.mode === 'Online' ? 'Online' : text(payment.method), paydetails: ref, feecategory: item.feecategory || '', feetype: item.feetype || '',
    semester: item.semester || '', type: 'positive', installment: '', comments: `CRM lead portal payment ${text(payment.receiptno)}${item.adjustreason ? ` (fee adjusted: ${item.adjustreason})` : ''}${fromcredit ? ` (₹${fromcredit} from credit ledger)` : ''}`.trim(),
    academicyear: text(payment.academicyear), admissionyear: text(payment.academicyear), program: text(payment.program), programcode: text(payment.programcode),
    colid: payment.colid, classdate: new Date(), duedate: item.duedate || undefined, paiddate, status: 'Active', feeid: item.feeid
  }; });
  return Ledger.insertMany(rows, { ordered: false });
}

// Staff change one fee item's amount for one lead. Same as the configured amount removes the adjustment.
async function adjustFee(lead, { academicyear, programcode, feeid, amount, reason }, { actor, now = new Date() } = {}) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0 || value > 10000000 || Math.abs(value * 100 - Math.round(value * 100)) > 1e-6) throw fail('Enter an amount from ₹0 to ₹1,00,00,000 with at most two decimals');
  const why = text(reason);
  const structure = await feeStructure(lead, { academicyear, programcode }, now);
  const item = structure.items.find(row => row.feeid === text(feeid));
  if (!item) throw fail('This fee is not part of the lead\'s fee structure', 404);
  if (item.status === 'Paid') throw fail('This fee is already paid and cannot be adjusted');
  const pending = await Payment.findOne({ colid: lead.colid, leadid: lead._id, status: 'Pending', 'items.feeid': item.feeid, $or: [{ expiresAt: { $gt: now } }, { expiresAt: null }] }).select('_id').lean();
  if (pending) throw fail('An unpaid payment link already includes this fee. Cancel it in Payments first, then adjust.', 409);
  const by = text(actor?.email), entry = { amount: money(value), reason: why, by, at: now };
  if (money(value) === item.originalamount) {
    await Adjust.deleteOne({ colid: lead.colid, leadid: lead._id, feeid: item.feeid });
    return { reset: true, item: { ...item, amount: item.originalamount } };
  }
  if (why.length < 3) throw fail('Enter a reason for the adjustment');
  await Adjust.updateOne({ colid: lead.colid, leadid: lead._id, feeid: item.feeid }, {
    $set: { academicyear: structure.academicyear, program: structure.program, programcode: structure.programcode, semester: item.semester, feegroup: item.feegroup, feeitem: item.feeitem,
      originalamount: item.originalamount, amount: money(value), reason: why, adjustedby: by, adjustedbyname: text(actor?.name) || by },
    $push: { history: { $each: [entry], $slice: -50 } }
  }, { upsert: true });
  return { reset: false, item: { ...item, amount: money(value), adjusted: true, adjustreason: why } };
}

module.exports = { creditRef, adjustFee, feeStructure, createFeePayment, postToLedger, leadCategory, endOfToday, PURPOSE };
