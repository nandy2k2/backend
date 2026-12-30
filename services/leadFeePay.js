// Application fee, provisional admission fee and entrance test fee of a CRM 2 lead (Edit lead > Payments), for each program the candidate chose.
// One paid status for everybody: with a submitted application it is on the application (the same one the candidate sees); before that it is
// kept on the lead (crm2leadpaymentds) under "lead:<id>|year|code" and moves to the application as soon as that is submitted.
const crypto = require('crypto');
const mongoose = require('mongoose');
const Payment = require('../Models/crm2leadpaymentds');
const Application = require('../Models/admissionapplicationdynamic');
const { Lead } = require('../Models/crm2ds');
const P = require('./applicantFeePay');
const { fail, text, key, DONE } = require('./admissionFees');
const METHODS = ['Cash', 'UPI', 'Card', 'Cheque', 'Demand draft', 'Bank transfer', 'Other'], NO = { $nin: DONE };
const escape = v => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), exact = v => new RegExp(`^${escape(text(v))}$`, 'i');
const receiptNo = () => `LP-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
const leadKey = (leadid, year, code) => `lead:${leadid}|${key(year)}|${key(code)}`, feekeyOf = (id, kind) => `${id}|${kind}`;
const fieldOf = kind => { const f = Object.hasOwn(P.FIELDS, text(kind)) && P.FIELDS[kind]; if (!f) throw fail('Choose the application fee, provisional admission fee or entrance test fee'); return f; };
const nameOf = kind => ({ Provisional: 'Provisional admission fee', Entrance: 'Entrance test fee' }[kind] || 'Application fee');
// Number of the format chosen in Fees receipt settings, else a random one.
const numberFor = async (kind, row, date) => await P.numberOf(P.FIELDS[kind], row, date) || receiptNo();
const holding = { status: 'Pending', mode: 'Manual', method: 'Cheque' }, isHeld = p => !!p.feekind && p.status === 'Pending' && p.mode === 'Manual' && p.method === 'Cheque';
const detailsOf = p => ({ gateway: p.method, gatewayref: text(p.gatewayref), source: 'CRM 2 lead', receiptno: p.receiptno, collectedby: text(p.createdby), bank: text(p.bankname) });

/* ---------- who pays: an application, or the lead before the application is submitted ---------- */
async function virtualOf(lead, p) {
  const _id = leadKey(lead._id, p.academicyear, p.programcode), app = { virtual: true, _id, colid: lead.colid, leadid: String(lead._id), applicationnumber: '', name: lead.name, email: lead.email, phone: lead.phone, academicyear: p.academicyear, programapplied: p.program, programcode: p.programcode };
  for (const r of await Payment.find({ colid: lead.colid, feefor: _id, status: 'Paid' }).lean()) { const f = P.FIELDS[r.feekind]; Object.assign(app, { [f.amount]: r.amount, [f.status]: 'SUCCESS', [f.ref]: r.reference || r.receiptno, [f.paid]: r.amount, [f.date]: r.paiddate, [f.details]: detailsOf(r) }); }
  return app;
}
const ofLead = lead => ({ colid: lead.colid, applicationstatus: { $nin: ['Draft', '', null] }, $or: [{ crmleadid: lead._id }, ...(text(lead.email) ? [{ email: exact(lead.email) }] : [])] });
async function programsOf(lead) {
  const apps = await Application.find(ofLead(lead)).sort({ createdAt: -1 }).limit(10).lean(), out = [], seen = new Set(), wanted = (lead.programsinterested || []).filter(p => text(p.academicyear) && text(p.programcode)).sort((a, b) => (a.priority || 99) - (b.priority || 99));
  for (const a of apps) { seen.add(`${key(a.academicyear)}|${key(a.programcode)}`); out.push({ key: String(a._id), academicyear: text(a.academicyear), program: text(a.programapplied) || text(a.programcode), programcode: text(a.programcode), application: { id: String(a._id), number: text(a.applicationnumber) || String(a._id) } }); }
  for (const p of wanted) { const k = `${key(p.academicyear)}|${key(p.programcode)}`; if (seen.has(k)) continue; seen.add(k); out.push({ key: leadKey(lead._id, p.academicyear, p.programcode), academicyear: text(p.academicyear), program: text(p.program) || text(p.programcode), programcode: text(p.programcode), application: null }); }
  return out.slice(0, 15);
}
const bodyOf = (lead, p) => (p.application ? { colid: lead.colid, applicationid: p.application.id } : { load: () => virtualOf(lead, p) });
async function pick(lead, k) { const p = (await programsOf(lead)).find(x => x.key === text(k)); if (!p) throw fail('Choose a program of this lead. Refresh the page if it was just changed.', 404); return p; }
// The QR / link: the application if one is submitted by now, else the lead.
async function byToken(token) {
  let link = /^[a-f0-9]{64}$/.test(token) && await Payment.findOne({ token, feekind: { $exists: true } }).lean(); if (!link) throw fail('Payment link not found', 404);
  if (link.status === 'Pending' && link.expiresAt && link.expiresAt < new Date()) { await Payment.updateOne({ _id: link._id, status: 'Pending' }, { $set: { status: 'Expired' } }); link = { ...link, status: 'Expired' }; }
  const lead = await Lead.findOne({ _id: link.leadid, colid: link.colid }).select('name email phone colid').lean(); if (!lead) throw fail('Payment link not found', 404);
  let app = link.applicationid ? await Application.findOne({ _id: link.applicationid, colid: link.colid }).lean() : (await Application.find(ofLead(lead)).sort({ createdAt: -1 }).limit(20).lean()).find(a => key(a.academicyear) === key(link.academicyear) && key(a.programcode) === key(link.programcode));
  if (!app && link.applicationid) throw fail('The application of this payment link was deleted', 404);
  app = app ? await adopt(app) : await virtualOf(lead, link);
  return { ...app, only: link.feekind, link };
}

/* ---------- one paid status ---------- */
// True when this payment is the one written on the application.
async function applyTo(applicationid, p) {
  const f = P.FIELDS[p.feekind], ref = p.reference || p.receiptno, who = { _id: applicationid, colid: p.colid };
  const r = await Application.updateOne({ ...who, [f.status]: NO }, { $set: { [f.amount]: p.amount, [f.status]: 'SUCCESS', [f.ref]: ref, [f.paid]: p.amount, [f.date]: p.paiddate, [f.details]: detailsOf(p) } });
  if (!r.matchedCount && !await Application.exists({ ...who, [`${f.details}.receiptno`]: p.receiptno })) return false;
  await Application.updateOne({ ...who, applicationstatus: 'Payment Failed' }, { $set: { applicationstatus: 'Applied' } }); return true;
}
// Fees taken on the lead before the application was submitted move to it.
async function adopt(app) {
  if (Object.values(P.FIELDS).every(f => DONE.includes(text(app[f.status])))) return app;
  const who = app.crmleadid ? { leadid: app.crmleadid } : text(app.email) ? { leademail: exact(app.email) } : null; if (!who) return app;
  const rows = (await Payment.find({ colid: app.colid, ...who, feefor: /^lead:/, $or: [{ status: 'Paid' }, holding] }).lean()).filter(r => key(r.academicyear) === key(app.academicyear) && key(r.programcode) === key(app.programcode)); if (!rows.length) return app;
  for (const r of rows) {
    if (r.status === 'Paid' ? !await applyTo(app._id, r) : DONE.includes(text(app[P.FIELDS[r.feekind].status]))) continue;
    const id = String(app._id); await Payment.updateOne({ _id: r._id }, { $set: { applicationid: app._id, feefor: id, feekey: feekeyOf(id, r.feekind) } }).catch(e => { if (e.code !== 11000) throw e; });
    if (r.feekind === 'Provisional') await require('../Models/creditledgerds').updateOne({ colid: app.colid, sourceref: `leadpayment:${r._id}` }, { $set: { applicationid: id, applicationno: text(app.applicationnumber) } });
  }
  return Application.findById(app._id).lean();
}
async function held(app) { return (await Payment.find({ colid: app.colid, feekey: { $in: Object.keys(P.FIELDS).map(k => feekeyOf(app._id, k)) }, ...holding }).select('feekind').lean()).map(r => r.feekind); }
const places = (id, leadid, year, code) => ({ $in: [String(id), ...(leadid ? [leadKey(leadid, year, code)] : [])] });
const closeLinks = (colid, feekind, feefor) => Payment.updateMany({ colid, feekind, feefor, mode: 'Online', status: 'Pending' }, { $set: { status: 'Cancelled', updatedby: 'Fee already paid' } });

/* ---------- paid online (called by applicantFeePay after the gateway confirms) ---------- */
const online = (row, extra) => ({ status: 'Paid', mode: 'Online', method: require('./counterQrPayment').NAMES[row.gateway] || 'Online', amount: row.paidamount, paiddate: row.paidAt, reference: row.paidref, gatewayref: row.gatewayref, feekey: feekeyOf(row.applicationid, row.kind), ...extra });
// Fee paid before the application: returns false when the fee was already paid in another way.
async function settleLead(row) {
  const leadid = row.applicationid.slice(5, 29), same = { colid: row.colid, feefor: row.applicationid, feekind: row.kind };
  let done = await Payment.findOne({ ...same, status: 'Paid', reference: row.paidref }).lean();
  const receiptno = done ? '' : await numberFor(row.kind, row, row.paidAt);
  try {
    if (!done) done = await Payment.findOneAndUpdate({ ...same, mode: 'Online', status: { $in: ['Pending', 'Expired'] } }, { $set: online(row, { receiptno }) }, { new: true, sort: { createdAt: -1 } }).lean();
    if (!done) done = (await Payment.create({ ...same, leadid, lead: row.student, leademail: row.email, leadphone: row.phone, academicyear: row.academicyear, program: row.program, programcode: row.programcode, purpose: nameOf(row.kind), createdby: row.email, ...online(row, { receiptno }) })).toObject();
  } catch (e) { if (e.code === 11000) return false; throw e; }
  await require('./creditLedger').fromLeadPayment(done); await closeLinks(row.colid, row.kind, row.applicationid); return true;
}
// Fee paid on the application: the open QR / link of the same fee is closed as paid.
async function settleLink(row) {
  const app = await Application.findOne({ _id: row.applicationid, colid: row.colid }).select('crmleadid academicyear programcode').lean(); if (!app) return;
  const feefor = places(app._id, app.crmleadid, app.academicyear, app.programcode), link = await Payment.findOne({ colid: row.colid, feekind: row.kind, feefor, mode: 'Online', status: { $in: ['Pending', 'Expired'] } }).sort({ createdAt: -1 }).lean(); if (!link) return;
  const { receipt } = await P.receipt({ colid: row.colid, applicationid: row.applicationid, kind: row.kind });
  await Payment.updateOne({ _id: link._id }, { $set: online(row, { receiptno: receipt.receiptno, applicationid: app._id, feefor: String(app._id) }) }).catch(e => { if (e.code !== 11000) throw e; });
  await closeLinks(row.colid, row.kind, feefor);
}

/* ---------- staff ---------- */
const brief = p => p && ({ _id: String(p._id), purpose: p.purpose, amount: p.amount, token: p.token, status: p.status, mode: p.mode, method: p.method, reference: p.reference || '', bankname: p.bankname || '', chequedate: p.chequedate || null, receiptno: p.receiptno || '', expiresAt: p.expiresAt || null, createdAt: p.createdAt });
async function overview(lead, force = false) {
  const programs = await programsOf(lead), gateways = new Map(), candidate = [];
  const rows = await Promise.all(programs.map(async p => {
    const o = await P.options(bodyOf(lead, p), force), own = await Payment.find({ colid: lead.colid, leadid: lead._id, $or: [{ feefor: places(p.key, lead._id, p.academicyear, p.programcode) }, ...(p.application ? [{ applicationid: p.application.id, status: 'Paid' }] : [])] }).sort({ createdAt: -1 }).lean();
    o.gateways.forEach(g => gateways.set(g.key, g));
    const fees = Object.keys(P.FIELDS).map(kind => {
      const x = o.fees.find(f => f.kind === kind), mine = own.filter(r => r.feekind === kind), hold = mine.find(isHeld), paid = mine.find(r => r.status === 'Paid') || (kind === 'Application' && own.find(r => r.status === 'Paid' && !r.feekind && r.applicationid)), link = mine.find(r => r.mode === 'Online' && r.status === 'Pending' && r.expiresAt > new Date());
      if (x?.status === 'Paid' && !paid) candidate.push({ _id: `${p.key}|${kind}`, key: p.key, kind, purpose: nameOf(kind), amount: x.amount, program: p.program, method: x.gateway, reference: x.ref, paiddate: x.paidon });
      return { kind, name: nameOf(kind), amount: x?.amount || 0, status: x?.status || 'Not set', ref: x?.ref || '', paidon: x?.paidon || null, method: x?.gateway || '', bystaff: !!paid && paid.mode === 'Manual', description: x?.description || '', cheque: x?.status === 'Checking' && hold ? brief(hold) : null, link: x?.status === 'Pending' && link ? brief(link) : null };
    });
    // The entrance test fee is shown only when it is set for the program, or was paid.
    return { ...p, fees: fees.filter(f => f.kind !== 'Entrance' || f.status !== 'Not set') };
  }));
  return { programs: rows, candidate, gateways: [...gateways.values()], methods: METHODS };
}
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
function dateOf(v, label, future) {
  const s = text(v), d = new Date(`${s}T00:00:00.000Z`); if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(+d) || d.toISOString().slice(0, 10) !== s) throw fail(`Enter the ${label}`);
  if (!future && s > today()) throw fail(`The ${label} cannot be in the future`); return d;
}
// Checks the fee is still to be paid, at the amount the person saw.
async function open(lead, body) {
  const p = await pick(lead, body.key), kind = text(body.kind), f = fieldOf(kind), fee = (await P.options(bodyOf(lead, p), true)).fees.find(x => x.kind === kind), name = nameOf(kind);
  if (!fee) throw fail(`No ${name.toLowerCase()} is set for ${p.program} in ${p.academicyear}. Add it in Fees dashboard admin > Fees setup.`);
  if (fee.status === 'Paid') throw fail(`The ${name.toLowerCase()} is already paid${fee.ref ? ` (reference ${fee.ref})` : ''}`, 409);
  if (fee.status === 'Checking') throw fail(`A payment of this ${name.toLowerCase()} is already received and is being checked`, 409);
  if (body.amount !== undefined && Number(body.amount) !== fee.amount) throw fail(`The fee is now ₹${fee.amount}. Refresh and try again.`, 409);
  return { p, f, kind, fee, base: { colid: lead.colid, leadid: lead._id, lead: lead.name, leademail: lead.email, leadphone: lead.phone, academicyear: p.academicyear, program: p.program, programcode: p.programcode, purpose: name, amount: fee.amount, feekind: kind, feefor: p.key, ...(p.application ? { applicationid: p.application.id } : {}) } };
}
async function finish(row, by, paiddate = row.paiddate) {
  const paid = { ...row, paiddate };
  if (row.applicationid && !await applyTo(row.applicationid, paid)) { await Payment.updateOne({ _id: row._id, status: 'Pending' }, { $set: { status: 'Failed', notes: `${text(row.notes)} The fee was already paid in another way.`.trim() }, $unset: { feekey: '' } }); throw fail('This fee was paid in another way in the meantime. This payment is not counted, so return it to the candidate.', 409); }
  const done = await Payment.findOneAndUpdate({ _id: row._id, status: 'Pending' }, { $set: { status: 'Paid', paiddate, updatedby: by } }, { new: true }).lean(); if (!done) return Payment.findById(row._id).lean();
  await require('./creditLedger').fromLeadPayment(done); await closeLinks(done.colid, done.feekind, places(done.feefor, done.leadid, done.academicyear, done.programcode));
  if (done.applicationid) require('./applicationFormMail').paid(done.feekind, done.colid, done.applicationid); return done;
}
async function record(actor, lead, body = {}) {
  const method = text(body.method), reference = text(body.reference), notes = text(body.notes), cheque = method === 'Cheque', bank = text(body.bankname), needsBank = cheque || method === 'Demand draft';
  if (!METHODS.includes(method)) throw fail('Choose how the payment was received');
  if (method !== 'Cash' && !reference) throw fail(cheque ? 'Enter the cheque number' : 'Enter the transaction or reference number'); if (reference.length > 60) throw fail('Use at most 60 letters for the number');
  if (cheque && !/^\d{6,9}$/.test(reference)) throw fail('The cheque number has 6 to 9 digits');
  if (needsBank && !bank) throw fail('Enter the bank name'); if (bank.length > 100 || notes.length > 300) throw fail('The bank name or note is too long');
  const paiddate = dateOf(body.paiddate, 'payment date'), chequedate = needsBank ? dateOf(body.chequedate, cheque ? 'cheque date' : 'draft date', true) : undefined;
  if (reference && method !== 'Cash') { const used = await Payment.findOne({ colid: lead.colid, method, reference: exact(reference), leadid: { $ne: lead._id }, status: { $in: ['Paid', 'Pending'] }, ...(needsBank ? { bankname: exact(bank) } : {}) }).select('lead').lean(); if (used) throw fail(`This number is already used for the payment of ${used.lead || 'another lead'}`, 409); }
  const { base } = await open(lead, body); let row;
  try { row = (await Payment.create({ ...base, mode: 'Manual', method, reference, notes, bankname: bank || undefined, chequedate, paiddate, receiptno: await numberFor(base.feekind, base, paiddate), status: 'Pending', feekey: feekeyOf(base.feefor, base.feekind), createdby: actor.email })).toObject(); }
  catch (e) { if (e.code === 11000) throw fail('This fee is already being recorded. Refresh the page.', 409); throw e; }
  return cheque ? row : finish(row, actor.email);
}
async function link(actor, lead, body = {}) {
  const days = Number(body.validdays ?? 7); if (![1, 3, 7, 15, 30].includes(days)) throw fail('Choose how long the link stays valid');
  const { p, base } = await open(lead, body); if (!(await P.gateways(lead.colid, p.programcode)).length) throw fail('No payment gateway is active. Set up Cashfree (Client), Easebuzz or ICICI first.');
  const old = await Payment.findOne({ colid: lead.colid, feefor: base.feefor, feekind: base.feekind, mode: 'Online', status: 'Pending', amount: base.amount, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).lean(); if (old) return old;
  await Payment.updateMany({ colid: lead.colid, feefor: base.feefor, feekind: base.feekind, mode: 'Online', status: 'Pending' }, { $set: { status: 'Cancelled', updatedby: actor.email } });
  return (await Payment.create({ ...base, mode: 'Online', method: 'Payment link', status: 'Pending', token: crypto.randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + days * 86400000), createdby: actor.email })).toObject();
}
async function cheque(actor, row, body = {}) {
  if (!isHeld(row)) throw fail('This cheque is already cleared or returned', 409);
  if (body.cleared === true) { const d = dateOf(body.date, 'clearing date'); if (+d < +new Date(row.paiddate)) throw fail('The clearing date cannot be before the cheque was received'); return finish(row, actor.email, d); }
  const note = text(body.note); if (note.length < 3 || note.length > 300) throw fail('Write why the cheque is returned (3 to 300 letters)');
  const done = await Payment.findOneAndUpdate({ _id: row._id, ...holding }, { $set: { status: 'Failed', notes: `Cheque returned: ${note}`, updatedby: actor.email }, $unset: { feekey: '' } }, { new: true }).lean(); if (!done) throw fail('This cheque is already cleared or returned', 409); return done;
}
async function check(row) { try { await P.options({ token: row.token }, true); } catch (e) { if (!e.status) throw e; } return Payment.findById(row._id).lean(); }
// Receipt of any lead payment, now or later. A cheque that is not cleared yet prints "Subject to realisation".
async function receiptOf(row) {
  const hold = isHeld(row); if (row.status !== 'Paid' && !hold) throw fail('The receipt is ready after the payment is received', 409);
  if (row.feekind && row.applicationid && !hold) { const r = await P.receipt({ colid: row.colid, applicationid: String(row.applicationid), kind: row.feekind }).catch(() => null); if (r) return r; }
  const items = (row.items?.length ? row.items : [{ feeitem: row.purpose, amount: row.amount }]).map(i => ({ feegroup: i.feegroup || 'Admission', feeitem: i.feeitem, feecategory: i.feecategory || 'Admission', semester: i.semester || '', academicyear: row.academicyear, noofitems: 1, unitamount: i.amount, amount: i.amount, previouspaid: 0, previousbalance: i.amount, paidamount: i.amount, newpaid: i.amount, newbalance: 0 })), total = items.reduce((s, i) => s + Math.round(i.amount * 100), 0) / 100, on = row.reference || row.gatewayref;
  const dressed = await P.dress(row.colid, row.feekind && P.FIELDS[row.feekind].slug);
  return { receipt: { receiptno: row.receiptno, heading: dressed.settings.heading || `${row.purpose} receipt`, student: row.lead, program: row.program, programcode: row.programcode, academicyear: row.academicyear, admissionyear: row.academicyear, paiddate: row.paiddate || row.createdAt, paymode: row.mode === 'Online' && row.method === 'Payment link' ? 'Online' : row.method, referenceNumber: on, collectedbyname: row.mode === 'Manual' ? row.createdby : '', totalpaid: total, items, ...(row.creditused ? { paydetails: `₹${row.creditused} paid from credit` } : {}), ...(row.bankname ? { chequenumber: row.reference, bankname: row.bankname, chequedate: row.chequedate } : {}), pendingcheque: hold }, ...dressed };
}
const receiptFor = async (lead, body) => { const p = await pick(lead, body.key); fieldOf(body.kind); return P.receipt({ ...bodyOf(lead, p), kind: text(body.kind) }); };
module.exports = { leadKey, programsOf, overview, record, link, cheque, check, receiptOf, receiptFor, byToken, adopt, held, settleLead, settleLink, isHeld, METHODS };
