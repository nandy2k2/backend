// Admission office: CRM 2 leads whose main program fees are paid, whose documents are verified and whose profile is
// complete and verified can be admitted. Admitting creates the student in Users (role Student) with every lead field,
// a new registration number (automatic or typed), and updates the lead and the lead's Student ledger rows.
//   * Fees: the lead's program fee structure (services/crm2LeadFees) has paid fees and nothing due. The application
//     fee is not part of it.
//   * Documents: at least one uploaded, none waiting for approval or sent back (a document of a type that no approval
//     workflow covers needs no approval).
//   * Profile: the key fields are filled and the admission office ticked "Profile verified".
// Lead fields the User model does not have are still written to the student record (created as new fields), so no
// lead data is lost; the education records go across as the `education` list plus one flat field per level and value.
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const User = require('../Models/user');
const Program = require('../Models/mprograms');
const Ledger = require('../Models/ledgerstud');
const Payment = require('../Models/crm2leadpaymentds');
const { Lead } = require('../Models/crm2ds');
const { ApprovalRequest } = require('../Models/crm2docapprovalds');
const fees = require('./crm2LeadFees');

const text = v => String(v ?? '').trim();
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const exact = v => new RegExp(`^${escape(v)}$`, 'i');
const fail = (message, status = 400, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const validEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(v));
const filled = v => v !== undefined && v !== null && text(v) !== '';

// Profile fields an admission needs. Each entry: [label, field or list of alternatives].
const PROFILE = [
  ['Full name', 'name'], ['Email', 'email'], ['Phone', 'phone'], ['Gender', 'gender'], ['Nationality', 'nationality'],
  ["Father's or guardian's name", ['fathername', 'guardianname']], ["Mother's name", 'mothername'], ['Category', 'category'],
  ['Address', ['address', 'presentaddress', 'permanentaddress']], ['City', 'city'], ['State', 'state'], ['PIN code', 'pincode'],
  ['Photo', 'photo'], ['Class 12 details', ['12thmarks', '12thgrade']], ['Class 10 details', ['10thmarks', '10thgrade']]
];
function profileCheck(lead) {
  const has = field => (Array.isArray(field) ? field.some(f => filled(lead[f])) : filled(lead[field]));
  const education = Array.isArray(lead.education) ? lead.education : [];
  const level = re => education.some(e => re.test(text(e.level)) && (filled(e.marks) || filled(e.grade)));
  const missing = PROFILE.filter(([label, field]) => !(has(field) || (label === 'Class 12 details' && level(/12|hsc|higher secondary/i)) || (label === 'Class 10 details' && level(/10|ssc|secondary/i)))).map(([label]) => label);
  return { total: PROFILE.length, done: PROFILE.length - missing.length, missing, complete: !missing.length, verified: Boolean(lead.profileverified), verifiedby: text(lead.profileverifiedby), verifiedat: lead.profileverifiedat || null, remarks: text(lead.profileremarks) };
}

function documentCheck(lead, requests) {
  const docs = (lead.documents || []).filter(d => text(d.url));
  const byUrl = new Map();
  for (const r of requests) if (r.status !== 'Withdrawn' && !byUrl.has(r.url)) byUrl.set(r.url, r);
  const list = docs.map(d => { const r = byUrl.get(text(d.url)); return { documentname: text(d.documentname), title: text(d.title), url: text(d.url), uploadedat: d.uploadedat || null, status: r ? r.status : 'No approval needed', requestid: r ? String(r._id) : '', step: r && r.status === 'Pending' ? `${r.currentstep + 1} of ${r.steps.length}: ${r.steps[r.currentstep]?.name || ''}` : '', remarks: r?.status === 'Sent back' ? text((r.steps || []).find(s => s.status === 'Sent back')?.remarks) : '' }; });
  const count = status => list.filter(d => d.status === status).length;
  const pending = count('Pending'), sentback = count('Sent back');
  const state = !list.length ? 'Missing' : sentback ? 'Sent back' : pending ? 'Under review' : 'Verified';
  return { state, verified: state === 'Verified', total: list.length, approved: count('Approved'), pending, sentback, noworkflow: count('No approval needed'), list };
}

// Fee position per program interested. A program is paid when it has paid fees and nothing due.
async function feeCheck(lead, now = new Date()) {
  const programs = [];
  for (const p of lead.programsinterested || []) {
    try {
      const s = await fees.feeStructure(lead, { academicyear: p.academicyear, programcode: p.programcode }, now);
      const due = s.items.filter(i => i.status === 'Due').length, paid = s.items.filter(i => i.status === 'Paid').length;
      const state = s.needsCategory ? 'No fee category' : !s.items.length ? 'No fees set' : due ? (paid ? 'Partly paid' : 'Due') : paid ? 'Paid' : 'Not due yet';
      programs.push({ academicyear: s.academicyear, program: s.program, programcode: s.programcode, priority: p.priority || 99, state, paidamount: s.paid, dueamount: s.payable, upcoming: s.upcoming, total: s.total, items: s.items, category: s.category });
    } catch (e) {
      programs.push({ academicyear: text(p.academicyear), program: text(p.program), programcode: text(p.programcode), priority: p.priority || 99, state: 'Error', error: e.message, items: [] });
    }
  }
  programs.sort((a, b) => (a.state === 'Paid' ? 0 : 1) - (b.state === 'Paid' ? 0 : 1) || a.priority - b.priority);
  const ready = programs.find(p => p.state === 'Paid') || null;
  const state = ready ? 'Paid' : programs.some(p => p.state === 'Partly paid') ? 'Partly paid' : programs.some(p => p.state === 'Due') ? 'Due' : programs.length ? programs[0].state : 'No program';
  return { state, paid: Boolean(ready), program: ready, programs };
}

const BUCKETS = ['ready', 'documents', 'profile', 'fees', 'admitted'];
function bucketOf(lead, fee, docs, profile) {
  if (lead.admitted === 'Yes' && text(lead.regno)) return 'admitted';
  if (!fee.paid) return 'fees';
  if (!docs.verified) return 'documents';
  if (!(profile.complete && profile.verified)) return 'profile';
  return 'ready';
}

async function assess(lead, now = new Date()) {
  const [requests, fee] = await Promise.all([ApprovalRequest.find({ colid: lead.colid, leadid: lead._id }).select('url status steps currentstep documentname').sort({ createdAt: -1 }).lean(), feeCheck(lead, now)]);
  const docs = documentCheck(lead, requests), profile = profileCheck(lead);
  return { fee, docs, profile, bucket: bucketOf(lead, fee, docs, profile) };
}

// Leads for the dashboard: everyone who paid a program fee (portal payments or Student ledger rows), plus admitted leads.
async function candidateIds(colid, academicyear) {
  const [paidLeads, ledgerLeads, admitted] = await Promise.all([
    Payment.distinct('leadid', { colid, status: 'Paid', purpose: fees.PURPOSE }),
    Ledger.distinct('crmleadid', { colid, crmleadid: { $nin: [null, ''] }, paid: { $gt: 0 } }),
    Lead.distinct('_id', { colid, admitted: 'Yes', regno: { $nin: [null, ''] } })
  ]);
  const ids = [...new Set([...paidLeads, ...ledgerLeads, ...admitted].map(String))].filter(mongoose.isValidObjectId);
  const query = { colid, _id: { $in: ids } };
  if (academicyear) query.$or = [{ 'programsinterested.academicyear': academicyear }, { admittedacademicyear: academicyear }];
  return query;
}

const LIST_FIELDS = 'name email phone photo city state category gender counsellorname counselloremail programsinterested documents education profileverified profileverifiedby profileverifiedat profileremarks admitted regno studentemail admittedat admittedbyname admittedprogram admittedprogramcode admittedacademicyear colid feecategory quota nationality fathername guardianname mothername address presentaddress permanentaddress pincode 12thmarks 12thgrade 10thmarks 10thgrade updatedAt';
async function dashboard(colid, { academicyear = '', limit = 1000, now = new Date() } = {}) {
  const query = await candidateIds(colid, text(academicyear));
  const leads = await Lead.find(query).select(LIST_FIELDS).sort({ updatedAt: -1 }).limit(limit).lean();
  const rows = [];
  for (const lead of leads) {
    const a = await assess(lead, now);
    rows.push({ _id: lead._id, name: lead.name, email: lead.email, phone: lead.phone, photo: lead.photo, city: lead.city, counsellorname: lead.counsellorname, category: lead.category,
      regno: lead.regno, studentemail: lead.studentemail, admittedat: lead.admittedat, admittedbyname: lead.admittedbyname, admittedprogram: lead.admittedprogram, admittedprogramcode: lead.admittedprogramcode, admittedacademicyear: lead.admittedacademicyear,
      bucket: a.bucket, fee: { state: a.fee.state, program: a.fee.program && { academicyear: a.fee.program.academicyear, program: a.fee.program.program, programcode: a.fee.program.programcode, paidamount: a.fee.program.paidamount }, programs: a.fee.programs.map(({ items, ...p }) => p) },
      docs: { state: a.docs.state, total: a.docs.total, approved: a.docs.approved, pending: a.docs.pending, sentback: a.docs.sentback, noworkflow: a.docs.noworkflow },
      profile: { done: a.profile.done, total: a.profile.total, complete: a.profile.complete, verified: a.profile.verified, missing: a.profile.missing } });
  }
  const counts = Object.fromEntries(BUCKETS.map(b => [b, rows.filter(r => r.bucket === b).length]));
  const years = (await Lead.distinct('programsinterested.academicyear', { colid })).filter(Boolean).sort().reverse();
  return { rows, counts, total: rows.length, years, truncated: leads.length >= limit };
}

async function details(colid, id, now = new Date()) {
  const lead = await Lead.findOne({ _id: id, colid }).lean();
  if (!lead) throw fail('Lead not found', 404);
  const a = await assess(lead, now);
  const [payments, ledger] = await Promise.all([
    Payment.find({ colid, leadid: lead._id }).select('purpose amount mode method status receiptno paiddate createdAt program programcode items.feeitem items.amount').sort({ createdAt: -1 }).limit(50).lean(),
    Ledger.find({ colid, $or: [{ crmleadid: String(lead._id) }, ...(lead.email ? [{ user: exact(lead.email) }] : [])] }).select('feegroup feeitem amount paid concession paymode paydetails paiddate regno user academicyear programcode semester').sort({ paiddate: -1 }).limit(200).lean()
  ]);
  const { password, emailkey, phonekey, passwordvault, usernamekey, interactions, ...safe } = lead;
  return { lead: safe, ...a, payments, ledger };
}

async function setProfileVerified(colid, id, { verified, remarks }, actor) {
  const lead = await Lead.findOne({ _id: id, colid }).lean();
  if (!lead) throw fail('Lead not found', 404);
  if (lead.admitted === 'Yes') throw fail('This lead is already admitted');
  const check = profileCheck(lead);
  if (verified && !check.complete) throw fail(`Fill these before verifying the profile: ${check.missing.join(', ')}`);
  const set = verified ? { profileverified: true, profileverifiedby: text(actor.name) || text(actor.email), profileverifiedat: new Date(), profileremarks: text(remarks).slice(0, 500) }
    : { profileverified: false, profileverifiedby: '', profileverifiedat: null, profileremarks: text(remarks).slice(0, 500) };
  await Lead.updateOne({ _id: lead._id, colid }, { $set: set });
  return { ...check, verified: Boolean(verified), verifiedby: set.profileverifiedby, verifiedat: set.profileverifiedat, remarks: set.profileremarks };
}

// ---- registration numbers -----------------------------------------------------------------------------------------
const REGNO = /^[A-Za-z0-9][A-Za-z0-9\-/_.]{2,39}$/;
const defaultPrefix = (programcode, academicyear) => `${text(programcode).replace(/[^A-Za-z0-9]/g, '').toUpperCase()}${(text(academicyear).match(/\d{4}/) || [''])[0]}`;
async function regnoTaken(colid, regno, exceptLead) {
  const [user, lead] = await Promise.all([User.findOne({ colid, regno: exact(regno) }).select('_id').lean(), Lead.findOne({ colid, regno: exact(regno), ...(exceptLead ? { _id: { $ne: exceptLead } } : {}) }).select('_id').lean()]);
  return Boolean(user || lead);
}
// Next free number for a prefix: prefix + 4-digit sequence after the highest already used (Users and admitted leads).
async function nextRegno(colid, prefix, skip = new Set()) {
  const p = text(prefix);
  if (!p || !/^[A-Za-z0-9\-/_.]{1,30}$/.test(p)) throw fail('Use letters, digits, - / _ . for the registration number prefix');
  const re = new RegExp(`^${escape(p)}(\\d+)$`, 'i');
  const [users, leads] = await Promise.all([User.find({ colid, regno: re }).select('regno').lean(), Lead.find({ colid, regno: re }).select('regno').lean()]);
  let max = 0;
  for (const r of [...users, ...leads]) { const m = text(r.regno).match(re); if (m) max = Math.max(max, Number(m[1])); }
  for (let n = max + 1; n < max + 1000; n++) {
    const candidate = `${p}${String(n).padStart(4, '0')}`;
    if (!skip.has(candidate.toLowerCase())) return candidate;
  }
  throw fail('Could not find a free registration number');
}

// ---- admission ----------------------------------------------------------------------------------------------------
const NOT_COPIED = new Set(['_id', '__v', 'password', 'emailkey', 'phonekey', 'passwordvault', 'usernamekey', 'interactions', 'tasks', 'notes', 'wizardcompleted', 'stage', 'stagetime',
  'createdAt', 'updatedAt', 'admitlock', 'crm2profileversion', 'education', 'role', 'status', 'user', 'addedby', 'lastlogin', 'authenticator', 'authenticatorsecret', 'authenticatordate', 'authenticatorsetupdate', 'excluded']);
const generatePassword = () => {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '@#$%&*!?'];
  const all = sets.join('');
  const chars = sets.map(s => s[crypto.randomInt(s.length)]);
  while (chars.length < 12) chars.push(all[crypto.randomInt(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
};
const slug = v => text(v).toLowerCase().replace(/[^a-z0-9]+/g, '');

// Education list -> flat fields, e.g. Graduation -> graduationinstitution, graduationmarks, graduationsubjects.
function educationFields(education) {
  const out = {};
  for (const e of Array.isArray(education) ? education : []) {
    const level = slug(e.level);
    if (!level) continue;
    for (const k of ['institution', 'board', 'passingyear', 'marks', 'grade']) if (filled(e[k])) out[`${level}${k}`] = e[k];
    if (Array.isArray(e.subjects) && e.subjects.length) out[`${level}subjects`] = e.subjects.map(s => `${text(s.subject)}${filled(s.obtained) ? ` ${s.obtained}${filled(s.total) ? `/${s.total}` : ''}` : ''}${filled(s.grade) ? ` (${text(s.grade)})` : ''}`).join(', ');
  }
  return out;
}

async function admit(colid, id, options, actor, { now = new Date() } = {}) {
  const claimed = await Lead.findOneAndUpdate({ _id: id, colid, admitted: { $ne: 'Yes' }, admitlock: { $ne: true } }, { $set: { admitlock: true } }, { new: true }).lean();
  if (!claimed) {
    const lead = await Lead.findOne({ _id: id, colid }).select('admitted regno').lean();
    throw fail(!lead ? 'Lead not found' : lead.admitted === 'Yes' ? `Already admitted${lead.regno ? ` as ${lead.regno}` : ''}` : 'This lead is being admitted right now by someone else', lead ? 409 : 404);
  }
  let created = null;
  try {
    const lead = claimed;
    const a = await assess(lead, now);
    if (!text(options.programcode) && !a.fee.program) throw fail(`The program fees are not fully paid yet (${a.fee.state})`);
    const program = a.fee.programs.find(p => text(p.academicyear) === text(options.academicyear || a.fee.program?.academicyear) && text(p.programcode).toLowerCase() === text(options.programcode || a.fee.program?.programcode).toLowerCase());
    if (!program) throw fail('Choose one of the lead\'s programs interested');
    if (program.state !== 'Paid') throw fail(`The fees for ${program.program} are not fully paid (${program.state})`);
    if (!a.docs.verified) throw fail(`Documents are not verified yet (${a.docs.state})`);
    if (!a.profile.complete) throw fail(`The profile is incomplete: ${a.profile.missing.join(', ')}`);
    if (!a.profile.verified) throw fail('Verify the profile before admitting');

    const oldEmail = text(lead.email).toLowerCase();
    const email = text(options.email || lead.email).toLowerCase();
    if (!validEmail(email)) throw fail('Enter a valid email for the student');
    if (await User.findOne({ colid, email: exact(email) }).select('_id').lean()) {
      throw fail(`${email} is already used by a user of this institution. Enter another email for the student.`, 409, { code: 'EMAIL_EXISTS', email });
    }

    const admissionyear = text(options.admissionyear) || text(program.academicyear);
    let regno = text(options.regno);
    if (options.regnomode === 'manual') {
      if (!REGNO.test(regno)) throw fail('Registration number: 3 to 40 letters, digits or - / _ .');
      if (await regnoTaken(colid, regno, lead._id)) throw fail(`Registration number ${regno} is already in use`, 409, { code: 'REGNO_EXISTS' });
    } else {
      regno = await nextRegno(colid, text(options.prefix) || defaultPrefix(program.programcode, program.academicyear), options.skipRegnos);
      if (await regnoTaken(colid, regno, lead._id)) throw fail(`Registration number ${regno} was just taken; try again`, 409, { code: 'REGNO_EXISTS' });
    }
    const programRow = await Program.findOne({ colid, $or: [{ programcode: exact(program.programcode) }, { program: exact(program.program) }] }).select('department program programcode').lean();
    const department = text(options.department) || text(programRow?.department) || text(program.program);
    const password = generatePassword();

    // Everything from the lead, then the student fields that admission decides.
    const record = {};
    for (const [k, v] of Object.entries(lead)) if (!NOT_COPIED.has(k) && v !== undefined && v !== null && !(Array.isArray(v) && !v.length)) record[k] = v;
    Object.assign(record, educationFields(lead.education), Array.isArray(lead.education) && lead.education.length ? { education: lead.education } : {}, {
      email, name: text(lead.name), phone: text(lead.phone), password, role: 'Student', regno, colid,
      program: text(program.program), programcode: text(program.programcode), academicyear: text(program.academicyear), admissionyear,
      semester: text(options.semester) || '1', section: text(options.section) || 'A', department, status: 1,
      user: text(actor.email), addedby: text(actor.email), status1: 'Admitted from CRM', crmleadid: String(lead._id), admittedat: now,
      ...(email !== oldEmail ? { alternateemail: oldEmail } : {})
    });
    delete record.admitted; delete record.admissionstatus;
    const known = {}, extra = {};
    for (const [k, v] of Object.entries(record)) (User.schema.path(k) ? known : extra)[k] = v;
    created = await User.create(known);
    // Fields the User model has no column for are created on the student record as they are.
    if (Object.keys(extra).length) await User.collection.updateOne({ _id: created._id }, { $set: extra });

    // Student ledger: the lead's fee rows now carry the registration number (and the new email if it changed).
    const ledgerQuery = { colid, $or: [{ crmleadid: String(lead._id) }, ...(oldEmail ? [{ user: exact(oldEmail), regno: exact(oldEmail) }] : [])] };
    const ledger = await Ledger.updateMany(ledgerQuery, { $set: { regno, student: text(lead.name), ...(email !== oldEmail ? { user: email, email } : {}) } });

    await Lead.updateOne({ _id: lead._id, colid }, { $set: {
      regno, admitted: 'Yes', admissionstatus: 'Admitted', studentuserid: String(created._id), studentemail: email, admittedat: now,
      admittedby: text(actor.email), admittedbyname: text(actor.name) || text(actor.email), admittedprogram: text(program.program), admittedprogramcode: text(program.programcode), admittedacademicyear: text(program.academicyear), admitlock: false
    } });
    return { regno, email, alternateemail: email !== oldEmail ? oldEmail : '', password, userid: String(created._id), name: text(lead.name), program: text(program.program), programcode: text(program.programcode), academicyear: text(program.academicyear),
      semester: record.semester, section: record.section, department, ledgerupdated: ledger.modifiedCount || 0, createdfields: Object.keys(extra).sort() };
  } catch (e) {
    if (created) await User.deleteOne({ _id: created._id }).catch(() => {});
    await Lead.updateOne({ _id: id, colid }, { $set: { admitlock: false } }).catch(() => {});
    throw e;
  }
}

module.exports = { PROFILE_LABELS: PROFILE.map(([label]) => label), assess, dashboard, details, setProfileVerified, admit, nextRegno, defaultPrefix, profileCheck, documentCheck, feeCheck, educationFields, bucketOf, generatePassword, BUCKETS };
