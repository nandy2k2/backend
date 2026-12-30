// Links the admission application forms to CRM 2 lead login. When someone registers on any application form, a lead is
// created with the same name, email, phone and password, the application appears under the lead's Applications, the
// program they chose becomes a program interested in, and a counselor comes from Counselor program mapping.
// A lead that already exists is linked only when BOTH email and phone match. These forms are public, so a lead's own
// password is never replaced from here unless this feature created that lead. Problems never stop the application.
const { randomBytes, scrypt } = require('node:crypto'), derive = require('node:util').promisify(scrypt);
const { Lead, masterModels, fields } = require('../Models/crm2ds'), { Mapping, Assignment } = require('../Models/crm2programds');
const Application = require('../Models/admissionapplicationdynamic'), Program = require('../Models/mprograms'), User = require('../Models/user');
const vault = require('./crm2PasswordVault'), { recordDuplicate } = require('./crm2LeadHistory');
const ORIGIN = 'Application form';
const text = v => String(v ?? '').trim(), low = v => text(v).toLowerCase(), digits = v => text(v).replace(/\D/g, ''), tail = v => digits(v).slice(-10);
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const samePhone = (a, b) => !!tail(a) && tail(a) === tail(b);
const phoneKeys = v => { const all = digits(v), t = tail(v); return [...new Set(t.length === 10 ? [all, t, `0${t}`, `91${t}`, `091${t}`, `0091${t}`] : [all])]; };
const contactProblem = a => (!text(a.name) ? 'The name is missing' : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(a.email)) ? 'The email is not valid' : !/^[+\d\s().-]+$/.test(text(a.phone)) || digits(a.phone).length < 7 || digits(a.phone).length > 15 ? 'The mobile number is not valid' : '');
async function hashed(password) { const salt = randomBytes(16).toString('hex'); return { password: `scrypt:${salt}:${(await derive(String(password), salt, 64)).toString('hex')}`, passwordvault: vault.seal(password) }; }
// Loaded here because the portal login also uses this model file.
const verify = (...a) => require('./crm2LeadPortalAuth').verify(...a);

/* ---------- details copied from the application ---------- */
const EXTRA = { fathername: 'fathername', fathersname: 'fathername', mothername: 'mothername', mothersname: 'mothername', guardianname: 'guardianname', guardiansname: 'guardianname', fathermobile: 'fathermobile', mothermobile: 'mothermobile', guardianmobile: 'guardianmobile', guardianphone: 'guardianmobile', guardianemail: 'guardianemail', nationality: 'nationality', annualincome: 'annualincome', familyincome: 'annualincome', quota: 'quota', city: 'city', state: 'state', country: 'country', district: 'district', pincode: 'pincode', pin: 'pincode' };
const allowed = new Map(fields.map(f => [f.field, f]));
function detailsOf(a) {
  const out = {}, put = (f, v) => { const d = allowed.get(f), s = typeof v === 'number' ? v : text(v).slice(0, 500); if (!d || out[f] !== undefined || s === '' || s === 0) return; if (d.type === 'Number') { if (Number.isFinite(Number(s))) out[f] = Number(s); } else if (d.options.length) { const o = d.options.find(x => low(x) === low(s)); if (o) out[f] = o; } else out[f] = String(s); };
  put('academicyear', a.academicyear); put('gender', a.gender); put('category', a.category);
  put('address', a.address || a.permanent_address); put('pincode', a.pin || a.permanent_pin);
  put('country', a.country_form || a.permanent_country); put('state', a.state_form || a.permanent_state); put('city', a.permanent_city || a.district_form || a.permanent_district);
  put('permanentaddress', a.permanent_address); put('presentaddress', a.correspondence_address);
  put('10thboard', a.board_10th); put('10thmarks', Number(a.marks_10) || 0); put('12thboard', a.board_12th); put('12thmarks', Number(a.marks_12) || 0);
  for (const [k, v] of Object.entries(a.extraFields && typeof a.extraFields === 'object' ? a.extraFields : {})) { const f = EXTRA[low(k).replace(/[^a-z]/g, '')]; if (f && ['string', 'number'].includes(typeof v)) put(f, v); }
  return out;
}
async function programOf(colid, a) {
  const programcode = text(a.programcode), academicyear = text(a.academicyear); if (!programcode || !academicyear) return null;
  const p = await Program.findOne({ colid, year: academicyear, programcode }).select('program programcode').lean(), program = text(p?.program || a.programapplied);
  return program ? { academicyear, program, programcode: text(p?.programcode) || programcode } : null;
}

/* ---------- counselor from Counselor program mapping ---------- */
// The closest address wins (city, then state, then country), then a mapping without an address, then any other mapping
// of the program. Between equals, the counselor with the fewest leads of the program.
function rank(m, lead) {
  let score = 1; const has = ['country', 'state', 'city'].filter(f => text(m[f])); if (!has.length) return score;
  for (const f of has) { if (!text(lead?.[f])) return 0; if (low(m[f]) !== low(lead[f])) return -1; score += 1; }
  return score;
}
async function pickCounselor(colid, programcode, lead = {}) {
  const maps = await Mapping.find({ colid, programcode: exact(programcode) }).sort({ createdAt: 1, _id: 1 }).lean(); if (!maps.length) return null;
  const people = await User.find({ colid, email: { $in: maps.map(m => exact(m.counselloremail)) }, role: { $not: /^Student$/i } }).select('name email').lean(), byEmail = new Map(people.map(p => [low(p.email), p]));
  const usable = maps.filter(m => byEmail.has(low(m.counselloremail))); if (!usable.length) return null;
  const load = new Map((await Assignment.aggregate([{ $match: { colid, programcode, active: { $ne: 'No' } } }, { $group: { _id: '$counselloremail', n: { $sum: 1 } } }])).map(x => [low(x._id), x.n]));
  const own = low(lead.counselloremail), best = usable.map((m, i) => ({ m, i, own: own && low(m.counselloremail) === own ? 1 : 0, score: rank(m, lead), n: load.get(low(m.counselloremail)) || 0 })).sort((a, b) => b.own - a.own || b.score - a.score || a.n - b.n || a.i - b.i)[0].m, p = byEmail.get(low(best.counselloremail));
  return { counsellorname: p.name, counselloremail: low(p.email), mappingid: best._id, location: best.location || '' };
}
// Adds the program to the lead, assigns the program and gives a lead without a counselor the mapped one.
async function addProgram(lead, program, by = ORIGIN) {
  const { colid, _id } = lead;
  await Lead.updateOne({ _id, colid, programsinterested: { $not: { $elemMatch: { academicyear: program.academicyear, programcode: program.programcode } } } }, { $push: { programsinterested: { ...program, priority: (lead.programsinterested?.length || 0) + 1 } } });
  const key = { colid, leadid: _id, academicyear: program.academicyear, programcode: program.programcode }, had = await Assignment.findOne(key).lean(), pick = had ? null : await pickCounselor(colid, program.programcode, lead);
  if (pick) {
    if (Assignment.collection) await require('../utils/crm2ProgramYearIndex')(Assignment.collection);
    try { await Assignment.create({ ...key, program: program.program, ...pick, pipeline: lead.pipeline || '', assignedby: by }); } catch (e) { if (e.code !== 11000) throw e; }
  }
  const person = pick || had;
  if (person && !text(lead.counselloremail)) await Lead.updateOne({ _id, colid, counselloremail: { $in: [null, ''] } }, { $set: { counsellorname: person.counsellorname, counselloremail: person.counselloremail, counsellorassignedat: new Date() } });
  return person ? person.counselloremail : '';
}

/* ---------- the lead of one application ---------- */
const SELECT = '+password +passwordvault +emailkey +phonekey';
async function matchLead(colid, a) {
  const email = low(a.email), rows = await Lead.find({ colid, $or: [{ emailkey: email }, { email: exact(email) }, { phonekey: { $in: phoneKeys(a.phone) } }] }).select(SELECT).limit(10).lean();
  const both = rows.find(l => low(l.email) === email && samePhone(l.phone, a.phone)); if (both) return { lead: both };
  const byEmail = rows.find(l => low(l.email) === email), other = byEmail || rows[0]; if (!other) return {};
  return { conflict: other, state: byEmail && rows.length > 1 ? 'two' : byEmail ? 'email' : 'phone', reason: byEmail && rows.length > 1 ? 'The email and the mobile belong to two different leads' : byEmail ? 'A lead has this email with another mobile' : 'A lead has this mobile with another email' };
}
async function freeUsername(colid, a) {
  const u = low(a.username); if (!u || u === low(a.email) || !/^[a-z0-9][a-z0-9._@-]{2,59}$/.test(u)) return {};
  return await Lead.exists({ colid, $or: [{ usernamekey: u }, { emailkey: u }] }) ? {} : { username: u, usernamekey: u };
}
async function createLead(colid, a, program) {
  await masterModels.source.updateOne({ colid, namekey: ORIGIN.toLowerCase() }, { $setOnInsert: { name: ORIGIN, description: 'Registered on an admission application form', status: 'Active', order: 0, createdby: 'System' } }, { upsert: true }).catch(e => { if (e.code !== 11000) throw e; });
  const base = { ...detailsOf(a), colid, name: text(a.name), email: low(a.email), phone: text(a.phone), emailkey: low(a.email), phonekey: digits(a.phone), source: ORIGIN, addedby: ORIGIN, user: ORIGIN, createdby: ORIGIN, dateadded: new Date(), active: 'Yes', admitted: 'No', crm2profileversion: 2, programsinterested: program ? [{ ...program, priority: 1 }] : [], ...(text(a.password) ? await hashed(a.password) : {}) }, name = await freeUsername(colid, a);
  try { return (await Lead.create({ ...base, ...name })).toObject(); } catch (e) { if (e.code === 11000 && name.username) return (await Lead.create(base)).toObject(); throw e; }
}
async function sync(a, before, { force = false } = {}) {
  const colid = Number(a.colid), problem = contactProblem(a); if (!colid) return { state: 'skipped' };
  let lead = a.crmleadid ? await Lead.findOne({ _id: a.crmleadid, colid }).select(SELECT).lean() : null, created = false, linked = !!lead;
  if (!lead && problem) return { state: 'incomplete', reason: problem };
  const program = await programOf(colid, a);
  if (!lead) {
    let m = await matchLead(colid, a);
    if (!m.lead && !m.conflict) { try { lead = await createLead(colid, a, program); created = true; } catch (e) { if (e.code !== 11000) throw e; m = await matchLead(colid, a); if (!m.lead && !m.conflict) throw e; } }
    if (!lead && m.conflict && !force) { if (!before) await recordDuplicate(m.conflict, a, 'Public application form', ORIGIN); return { state: 'conflict', reason: m.reason, leadid: String(m.conflict._id) }; }
    if (!lead) { lead = m.lead || m.conflict; await recordDuplicate(lead, a, 'Public application form', ORIGIN); }
    await Application.updateOne({ _id: a._id, colid }, { $set: { crmleadid: lead._id } }); a.crmleadid = lead._id;
  }
  const ours = lead.addedby === ORIGIN, draft = before?.applicationstatus === 'Draft', set = {};
  if (!created) {
    const now = detailsOf(a), was = before ? detailsOf(before) : {};
    for (const [f, v] of Object.entries(now)) if (lead[f] === undefined || lead[f] === null || lead[f] === '' || (ours && was[f] !== undefined && lead[f] === was[f] && v !== was[f])) set[f] = v;
    if (set.category) set.crm2profileversion = 2;
    if (ours && draft && !problem) {
      if (text(a.name) !== text(before.name) && text(lead.name) === text(before.name)) set.name = text(a.name);
      if (low(a.email) !== low(before.email) && low(lead.email) === low(before.email)) Object.assign(set, { email: low(a.email), emailkey: low(a.email) });
      if (text(a.phone) !== text(before.phone) && samePhone(lead.phone, before.phone)) Object.assign(set, { phone: text(a.phone), phonekey: digits(a.phone) });
      if (text(a.password) && text(a.password) !== text(before.password) && await verify(text(before.password), lead.password)) Object.assign(set, await hashed(a.password));
    }
    // A lead staff added without a password gets the applicant's, only when email and phone both match.
    if (!lead.password && text(a.password) && low(lead.email) === low(a.email) && samePhone(lead.phone, a.phone)) Object.assign(set, await hashed(a.password));
    if (Object.keys(set).length) {
      try { await Lead.updateOne({ _id: lead._id, colid }, { $set: set }); Object.assign(lead, set); }
      catch (e) { if (e.code !== 11000) throw e; const { email, emailkey, phone, phonekey, ...rest } = set; if (Object.keys(rest).length) await Lead.updateOne({ _id: lead._id, colid }, { $set: rest }); }
    }
    // The applicant changed the program of a draft: drop the earlier choice unless another application still uses it.
    const old = { academicyear: text(before?.academicyear), programcode: text(before?.programcode) };
    if (ours && draft && old.programcode && old.academicyear && program && (old.programcode !== program.programcode || old.academicyear !== program.academicyear) && !await Application.exists({ colid, crmleadid: lead._id, _id: { $ne: a._id }, ...old })) {
      const kept = await Assignment.exists({ colid, leadid: lead._id, ...old, $or: [{ assignedby: { $ne: ORIGIN } }, { 'interactions.0': { $exists: true } }] });
      if (!kept) { await Assignment.deleteOne({ colid, leadid: lead._id, ...old }); await Lead.updateOne({ _id: lead._id, colid }, { $pull: { programsinterested: old } }); }
    }
  }
  const counselor = program ? await addProgram(lead, program) : '';
  return { state: created ? 'created' : linked ? 'updated' : 'linked', leadid: String(lead._id), counselor, samelogin: lead.active !== 'No' && lead.isdisabled !== 'Yes' && !!text(a.password) && await verify(text(a.password), lead.password) };
}
// Never throws: an application is always kept, even when its lead could not be saved.
async function syncApplication(application, before, options) {
  try { return application ? await sync(application, before && typeof before.toObject === 'function' ? before.toObject() : before, options) : { state: 'skipped' }; }
  catch (e) { console.error('Application not linked to a CRM 2 lead:', e.message); return { state: 'failed', reason: 'The lead could not be saved. Try again.' }; }
}
// A new password for lead login also opens the lead's application form, so the applicant keeps one password.
async function followLeadPassword(lead, password) {
  try { await Application.updateMany({ colid: lead.colid, crmleadid: lead._id, email: exact(lead.email), password: { $nin: [null, ''] } }, { $set: { password: String(password).trim() } }); }
  catch (e) { console.error('Application password not updated:', e.message); }
}
// Applications that have no lead yet, with what linking would do.
const LISTED = 'name email phone academicyear programapplied programcode formid applicationstatus applicationnumber createdAt';
async function unlinked(colid) {
  const query = { colid, crmleadid: null }, [total, linked, rows] = await Promise.all([Application.countDocuments(query), Application.countDocuments({ colid, crmleadid: { $ne: null } }), Application.find(query).select(LISTED).sort({ createdAt: -1 }).limit(2000).lean()]);
  const leads = rows.length ? await Lead.find({ colid, $or: [{ emailkey: { $in: rows.map(r => low(r.email)) } }, { phonekey: { $in: rows.flatMap(r => phoneKeys(r.phone)) } }] }).select('name email phone').lean() : [], byEmail = new Map(leads.map(l => [low(l.email), l])), byPhone = new Map(leads.map(l => [tail(l.phone), l]));
  return { total, linked, rows: rows.map(r => {
    const e = byEmail.get(low(r.email)), p = tail(r.phone) ? byPhone.get(tail(r.phone)) : null, problem = contactProblem(r), other = e || p;
    const state = problem ? 'incomplete' : e && samePhone(e.phone, r.phone) ? 'link' : !other ? 'create' : 'conflict';
    return { ...r, state, reason: problem || (state === 'conflict' ? (e && p ? 'The email and the mobile belong to two different leads' : e ? 'A lead has this email with another mobile' : 'A lead has this mobile with another email') : ''), lead: other && state !== 'create' ? { name: other.name, email: other.email, phone: other.phone } : null };
  }) };
}
module.exports = { ORIGIN, detailsOf, rank, pickCounselor, addProgram, matchLead, syncApplication, followLeadPassword, unlinked, contactProblem, exact, phoneKeys };
