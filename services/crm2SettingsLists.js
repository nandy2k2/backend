// The lists of CRM 2 Admin Dashboard 2 > Settings: counselor program mapping and every CRM 2 master.
// Each list has the same steps: load(ctx) once, check(row, ctx, old) without the database, save, and where it is used.
const { Lead, masterModels, masters, masterLeadFields } = require('../Models/crm2ds'), { Mapping, Assignment } = require('../Models/crm2programds'), { Address, FormMapping } = require('../Models/crm2configurationds');
const mongoose = require('mongoose'), Program = require('../Models/mprograms'), Form = require('../Models/admissiondynamicform'), User = require('../Models/user'), Rate = require('../Models/crm2partnerpaymentds'), Application = require('../Models/admissionapplicationdynamic');
const { text, key, exact, fail, invalid, natural } = require('./staffGuard');
const crm = () => require('../controllers/crm2ctlrds'), Capacity = () => { require('../controllers/crm2admindashboard'); return mongoose.models.crm2seatcapacity; };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/, digits = v => text(v).replace(/\D/g, ''), join = (...v) => v.map(key).join('|'), STAFF = { role: { $not: /^student$/i } };
const LABEL = { ...masters, mapping: 'Mapping', address: 'Address', formmap: 'Program form', capacity: 'Seat capacity', agentrate: 'Agent rate', publisherrate: 'Publisher rate' };

/* ---------- reference data, loaded once for a save or an upload ---------- */
const load = {
  programs: async colid => { const rows = await Program.find({ colid }).select('program programcode year').lean(); return { rows, byYear: new Map(rows.map(p => [join(p.year, p.programcode), p])), byCode: new Map(rows.map(p => [key(p.programcode), p])), years: new Set(rows.map(p => key(p.year))) }; },
  staff: async colid => new Map((await User.find({ colid, ...STAFF }).select('name email role').lean()).map(u => [key(u.email), u])),
  addresses: async colid => { const rows = await Address.find({ colid }).select('country state city').lean(), all = new Map(); for (const a of rows) for (const n of [1, 2, 3]) { const k = join(...[a.country, a.state, a.city].slice(0, n)); if (!all.has(k)) all.set(k, a); } return all; },
  forms: async colid => { const rows = await Form.find({ colid }).select('formid title').lean(), m = new Map(); for (const f of rows) { if (f.title) m.set(key(f.title), f); } for (const f of rows) m.set(key(f.formid), f); return m; }
};
const NEEDS = { mapping: ['programs', 'staff', 'addresses'], formmap: ['programs', 'forms'], capacity: ['programs'], agentrate: ['programs'], publisherrate: ['programs'], admissionoffice: ['addresses'], agent: ['staff'], publisher: ['staff'] };
const place = (r, errors, ctx, full) => {
  const p = { country: text(r.country), state: text(r.state), city: text(r.city) };
  if (full ? !p.country && !p.state && !p.city : !p.country && !p.state && !p.city) return p;
  if (!p.country) errors.country = 'Choose the country first'; else if (!p.state && (p.city || full)) errors.state = 'Choose the state'; else if (full && !p.city) errors.city = 'Choose the city';
  else { const hit = ctx.addresses.get(join(...[p.country, p.state, p.city].filter(Boolean))); if (!hit) errors[p.city ? 'city' : p.state ? 'state' : 'country'] = 'This place is not in Address master'; else { p.country = hit.country; if (p.state) p.state = hit.state; if (p.city) p.city = hit.city; } }
  return p;
};
const programIn = (r, errors, ctx) => { const year = text(r.academicyear), code = text(r.programcode); if (!year) errors.academicyear = 'Choose the academic year'; else if (!ctx.programs.years.has(key(year))) errors.academicyear = 'This academic year is not in Program master'; if (!code) errors.programcode = 'Choose the program'; const p = ctx.programs.byYear.get(join(year, code)); if (year && code && !errors.academicyear && !p) errors.programcode = 'This program is not in Program master for the year'; return p ? { academicyear: p.year, program: p.program, programcode: p.programcode } : {}; };
const number = (v, whole) => { const t = String(v ?? '').replace(/,/g, '').trim(), n = Number(t); return t === '' || !Number.isFinite(n) || n < 0 || (whole && !Number.isInteger(n)) ? null : Math.round(n * 100) / 100; };

/* ---------- lists ---------- */
const same = (rows, k, old) => rows.get(k) && String(rows.get(k)._id) !== String(old?._id || '');
function masterList(kind) {
  const Model = masterModels[kind], rate = { publisher: r => key(r.email) }[kind], idOf = rate || (r => key(r.name));
  return {
    kind, Model, keyOf: idOf, sort: { order: 1, name: 1 },
    check(r, ctx, old) {
      const errors = {}, name = text(r.name), out = { name, description: text(r.description).slice(0, 500), status: /^inactive$/i.test(text(r.status)) ? 'Inactive' : 'Active', order: 0 };
      if (text(r.status) && !/^(active|inactive)$/i.test(text(r.status))) errors.status = 'Enter Active or Inactive';
      if (text(r.order)) { const n = number(r.order, true); if (n === null || n > 9999) errors.order = 'Enter a whole number from 0 to 9999'; else out.order = n; }
      if (kind === 'publisher') {
        const u = ctx.staff.get(key(r.email)); if (!text(r.email)) errors.email = 'Choose the publisher'; else if (!u || !/^publisher$/i.test(u.role)) errors.email = 'Choose a user with the role Publisher'; else { out.email = key(u.email); out.name = u.name; }
        if (out.email && same(ctx.existing, out.email, old)) errors.email = 'This publisher is already added'; return { errors, out };
      }
      if (!name) errors.name = 'Enter the name'; else if (name.length > 150) errors.name = 'Keep the name under 150 characters'; else if (same(ctx.existing, key(name), old)) errors.name = 'This name already exists';
      if (kind === 'agent') {
        for (const f of ['phone', 'pan', 'gst', 'address', 'state', 'country', 'source']) out[f] = text(r[f]);
        out.email = key(r.email); out.password = text(r.password); out.counselloremail = key(r.counselloremail);
        if (!EMAIL.test(out.email)) errors.email = out.email ? 'Enter a valid email' : 'Enter the email'; else if (ctx.agentEmails.has(out.email) && ctx.agentEmails.get(out.email) !== String(old?._id || '')) errors.email = 'Another agent has this email';
        const n = digits(out.phone); if (!out.phone) errors.phone = 'Enter the phone number'; else if (!/^[+\d\s().-]+$/.test(out.phone) || n.length < 7 || n.length > 15) errors.phone = 'Enter 7 to 15 digits';
        if (out.pan && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(out.pan)) errors.pan = 'A PAN looks like ABCDE1234F'; if (out.gst && !/^[0-9A-Z]{15}$/i.test(out.gst)) errors.gst = 'A GST number has 15 letters and digits';
        const login = ctx.staff.get(out.email); if (!old && !login && !out.password) errors.password = 'Enter a password for the agent login'; else if (out.password && (out.password.length < 8 || out.password.length > 72)) errors.password = 'Use 8 to 72 characters';
        if (login && !/^agent$/i.test(login.role)) errors.email = 'This email belongs to another user';
        if (out.source && !ctx.sources.has(key(out.source))) errors.source = 'Choose a source from Source master'; else if (out.source) out.source = ctx.sources.get(key(out.source));
        if (out.counselloremail && (!ctx.staff.get(out.counselloremail) || /^(agent|publisher)$/i.test(ctx.staff.get(out.counselloremail).role))) errors.counselloremail = 'Choose a staff member';
      }
      if (kind === 'admissionoffice') {
        Object.assign(out, place(r, errors, ctx, true), { address: text(r.address), pincode: text(r.pincode), latitude: text(r.latitude), longitude: text(r.longitude) });
        if (out.pincode && !/^[A-Z0-9 -]{3,10}$/i.test(out.pincode)) errors.pincode = 'Enter a valid PIN code'; if (/^india$/i.test(out.country) && out.pincode && !/^\d{6}$/.test(out.pincode)) errors.pincode = 'An Indian PIN code has 6 digits';
        for (const [f, max] of [['latitude', 90], ['longitude', 180]]) if (out[f] && !(Math.abs(Number(out[f])) <= max)) errors[f] = `Enter a number from -${max} to ${max}`;
      }
      return { errors, out };
    },
    async extra(colid) { return kind === 'agent' ? { agentEmails: new Map((await Model.find({ colid }).select('email').lean()).map(a => [key(a.email), String(a._id)])), sources: new Map((await masterModels.source.find({ colid }).select('name').lean()).map(s => [key(s.name), s.name])) } : {}; },
    save: (colid, out, actor, old) => crm().saveMaster(kind, { ...out, id: old?._id, user: actor.email }, colid),
    async used(colid) {
      const f = kind === 'publisher' ? 'publisheremail' : masterLeadFields[kind] || kind, [head] = f.split('.'), pipe = [{ $match: { colid, [f]: { $nin: [null, ''] } } }, ...(head !== f ? [{ $project: { [f]: 1 } }, { $unwind: `$${head}` }, { $group: { _id: { l: '$_id', v: `$${f}` } } }, { $group: { _id: '$_id.v', n: { $sum: 1 } } }] : [{ $group: { _id: `$${f}`, n: { $sum: 1 } } }])];
      const m = new Map(); for (const x of await Lead.aggregate(pipe)) m.set(key(x._id), (m.get(key(x._id)) || 0) + x.n); return r => m.get(kind === 'publisher' ? key(r.email) : key(r.name)) || 0;
    },
    usedBy: 'lead', guarded: true
  };
}
const partnerList = kind => ({
  kind: `${kind}rate`, Model: Rate, scope: { kind }, updates: true, sort: { academicyear: -1, partner: 1, program: 1 }, keyOf: r => join(r.partneremail, r.academicyear, r.programcode),
  extra: async colid => ({ partners: new Map((await masterModels[kind].find({ colid, status: 'Active' }).select('name email').lean()).map(p => [key(p.email), p])) }),
  check(r, ctx, old) { const errors = {}, p = ctx.partners.get(key(r.partneremail)), out = { ...programIn(r, errors, ctx), partneremail: key(p?.email || r.partneremail) }; if (!text(r.partneremail)) errors.partneremail = `Choose the ${kind}`; else if (!p) errors.partneremail = `This ${kind} is not active in ${masters[kind]} master`; const n = number(r.amount); if (n === null) errors.amount = 'Enter an amount of 0 or more'; else out.amount = n; out.partner = p; if (!Object.keys(errors).length && same(ctx.existing, join(out.partneremail, out.academicyear, out.programcode), old)) errors.programcode = 'A rate already exists for this partner, year and program'; return { errors, out }; },
  save(colid, { partner, ...o }, actor, old) { const set = { colid, kind, partnerid: partner._id, partner: partner.name, partneremail: partner.email, [kind]: partner.name, [`${kind}email`]: partner.email, [`${kind}id`]: partner._id, academicyear: o.academicyear, program: o.program, programcode: o.programcode, amount: o.amount, user: actor.email }; return old ? Rate.findOneAndUpdate({ _id: old._id, colid, kind }, { $set: set }, { new: true, runValidators: true }) : Rate.create(set); }
});
const LISTS = Object.fromEntries(Object.keys(masters).map(k => [k, masterList(k)]));
Object.assign(LISTS, {
  mapping: {
    kind: 'mapping', Model: Mapping, sort: { program: 1, counsellorname: 1 }, keyOf: r => join(r.programcode, r.counselloremail, r.location, r.country, r.state, r.city), usedBy: 'program lead',
    check(r, ctx, old) {
      const errors = {}, p = ctx.programs.byCode.get(key(r.programcode)), u = ctx.staff.get(key(r.counselloremail)), out = { ...place(r, errors, ctx, false), location: text(r.location).slice(0, 120) };
      if (!text(r.programcode)) errors.programcode = 'Choose the program'; else if (!p) errors.programcode = 'This program is not in Program master'; else Object.assign(out, { program: p.program, programcode: p.programcode });
      if (!text(r.counselloremail)) errors.counselloremail = 'Choose the counselor'; else if (!u || /^(agent|publisher)$/i.test(u.role)) errors.counselloremail = 'Choose a staff member of your institution'; else Object.assign(out, { counsellorname: u.name, counselloremail: key(u.email) });
      if (!Object.keys(errors).length && same(ctx.existing, this.keyOf(out), old)) errors.counselloremail = 'This counselor is already mapped to the program for this place'; return { errors, out };
    },
    async save(colid, out, actor, old) { if (Mapping.collection) await require('../utils/crm2MappingAddressIndex')(Mapping.collection); const set = { ...out, createdby: actor.email }; return old ? Mapping.findOneAndUpdate({ _id: old._id, colid }, { $set: set }, { new: true, runValidators: true }) : Mapping.create({ colid, ...set }); },
    async used(colid) { const m = new Map((await Assignment.aggregate([{ $match: { colid, active: { $ne: 'No' } } }, { $group: { _id: { p: '$programcode', c: '$counselloremail' }, n: { $sum: 1 } } }])).map(x => [join(x._id.p, x._id.c), x.n])); return r => m.get(join(r.programcode, r.counselloremail)) || 0; }
  },
  address: {
    kind: 'address', Model: Address, sort: { country: 1, state: 1, city: 1 }, keyOf: r => join(r.country, r.state, r.city), guarded: true, usedBy: 'record',
    check(r, ctx, old) { const errors = {}, out = {}; for (const f of ['country', 'state', 'city']) { out[f] = text(r[f]); if (!out[f]) errors[f] = `Enter the ${f}`; else if (out[f].length > 80) errors[f] = 'Keep it under 80 characters'; } if (!Object.keys(errors).length && same(ctx.existing, this.keyOf(out), old)) errors.city = 'This place already exists'; return { errors, out }; },
    async save(colid, o, actor, old) {
      const set = { ...o, countrykey: key(o.country), statekey: key(o.state), citykey: key(o.city), user: actor.email }; if (!old) return Address.create({ colid, ...set });
      const row = await Address.findOneAndUpdate({ _id: old._id, colid }, { $set: set }, { new: true });
      // Leads, mappings and offices keep pointing to the renamed place.
      const at = { colid, country: exact(old.country), state: exact(old.state), city: exact(old.city) }; await Promise.all([Lead, Mapping, masterModels.admissionoffice].map(M => M.updateMany(at, { $set: o }))); return row;
    },
    async used(colid) { const m = new Map(); for (const M of [Lead, Mapping, masterModels.admissionoffice]) for (const x of await M.aggregate([{ $match: { colid, city: { $nin: [null, ''] } } }, { $group: { _id: { a: '$country', b: '$state', c: '$city' }, n: { $sum: 1 } } }])) { const k = join(x._id.a, x._id.b, x._id.c); m.set(k, (m.get(k) || 0) + x.n); } return r => m.get(join(r.country, r.state, r.city)) || 0; }
  },
  formmap: {
    kind: 'formmap', Model: FormMapping, sort: { academicyear: -1, program: 1 }, keyOf: r => join(r.academicyear, r.programcode, r.formid), usedBy: 'application',
    check(r, ctx, old) { const errors = {}, f = ctx.forms.get(key(r.formid)), out = programIn(r, errors, ctx); if (!text(r.formid)) errors.formid = 'Choose the application form'; else if (!f) errors.formid = 'This form does not exist'; else Object.assign(out, { formid: f.formid, formtitle: f.title }); if (!Object.keys(errors).length && same(ctx.existing, this.keyOf(out), old)) errors.formid = 'This program already uses this form in the year'; return { errors, out }; },
    save: (colid, out, actor, old) => (old ? FormMapping.findOneAndUpdate({ _id: old._id, colid }, { $set: { ...out, user: actor.email } }, { new: true }) : FormMapping.create({ colid, ...out, user: actor.email })),
    async used(colid) { const m = new Map((await Application.aggregate([{ $match: { colid } }, { $group: { _id: { y: '$academicyear', p: '$programcode', f: '$formid' }, n: { $sum: 1 } } }])).map(x => [join(x._id.y, x._id.p, x._id.f), x.n])); return r => m.get(join(r.academicyear, r.programcode, r.formid)) || 0; }
  },
  capacity: {
    kind: 'capacity', get Model() { return Capacity(); }, updates: true, sort: { academicyear: -1, program: 1 }, keyOf: r => join(r.academicyear, r.programcode),
    check(r, ctx, old) { const errors = {}, out = programIn(r, errors, ctx), n = number(r.capacity, true); if (n === null || n > 100000) errors.capacity = 'Enter a whole number of seats'; else out.capacity = n; if (!Object.keys(errors).length && same(ctx.existing, this.keyOf(out), old)) errors.programcode = 'Seats are already set for this program and year'; return { errors, out }; },
    save: (colid, out, actor, old) => (old ? Capacity().findOneAndUpdate({ _id: old._id, colid }, { $set: out }, { new: true, runValidators: true }) : Capacity().create({ colid, ...out }))
  },
  agentrate: partnerList('agent'), publisherrate: partnerList('publisher')
});
const listOf = kind => { const l = Object.hasOwn(LISTS, kind) ? LISTS[kind] : null; if (!l) throw fail('Unknown list', 404); return l; };
async function context(l, colid) {
  const ctx = {}, [rows, extra] = await Promise.all([l.Model.find({ colid, ...l.scope }).lean(), l.extra ? l.extra(colid) : {}]); await Promise.all((NEEDS[l.kind] || []).map(async n => { ctx[n] = await load[n](colid); }));
  return Object.assign(ctx, extra, { existing: new Map(rows.map(r => [l.keyOf(r), r])) });
}
async function rowsOf(kind, colid) { const l = listOf(kind), [rows, used] = await Promise.all([l.Model.find({ colid, ...l.scope }).sort(l.sort).limit(10000).lean(), l.used ? l.used(colid) : null]); return rows.map(({ colid: c, __v, namekey, countrykey, statekey, citykey, ...r }) => ({ ...r, ...(used ? { used: used(r) } : {}) })); }
async function save(kind, body, actor) {
  const l = listOf(kind), { colid } = actor, old = body.id ? await l.Model.findOne({ _id: body.id, colid, ...l.scope }).lean() : null; if (body.id && !old) throw fail('This record no longer exists. Refresh the list.', 404);
  const { errors, out } = l.check(body, await context(l, colid), old); invalid(errors); return l.save(colid, out, actor, old);
}
async function remove(kind, ids, actor) {
  const l = listOf(kind), { colid } = actor, rows = await l.Model.find({ _id: { $in: ids }, colid, ...l.scope }).lean(), used = l.guarded && l.used ? await l.used(colid) : () => 0, busy = rows.filter(r => used(r)), free = rows.filter(r => !used(r));
  if (!free.length && busy.length) throw fail(l.kind === 'address' ? 'This place is used by leads, mappings or offices, so it cannot be deleted' : 'This is used by leads. Set it to Inactive instead of deleting it.', 409);
  const r = await l.Model.deleteMany({ _id: { $in: free.map(x => x._id) }, colid, ...l.scope }); return { deleted: r.deletedCount, kept: busy.length };
}
// Checks every row of an upload, also against the other rows of the file.
async function checkRows(kind, rows, actor) {
  const l = listOf(kind), ctx = await context(l, actor.colid), seen = new Map(), emails = new Map();
  return rows.map((r, i) => {
    const rowNumber = Number(r.rowNumber) || i + 2, wanted = l.updates ? l.keyOf(r) : null; let old = null;
    let { errors, out } = l.check(r, ctx, null);
    if (l.updates && ctx.existing.get(wanted)) { old = ctx.existing.get(wanted); ({ errors, out } = l.check(r, ctx, old)); }
    const k = l.keyOf({ ...r, ...out }); if (!Object.keys(errors).length) { if (seen.has(k)) errors.row = `Same as row ${seen.get(k)}`; else seen.set(k, rowNumber); if (kind === 'agent') { if (emails.has(out.email)) errors.email = `Same email as row ${emails.get(out.email)}`; else emails.set(out.email, rowNumber); } }
    const { password, partner, ...shown } = out; return { ...r, ...shown, password: undefined, rowNumber, errors, error: Object.values(errors).join('. '), warning: old ? 'Will update the present entry' : '', out, old };
  });
}
async function upload(kind, rows, actor) {
  const l = listOf(kind), results = [];
  for (const r of await checkRows(kind, rows, actor)) { const base = { rowNumber: r.rowNumber, name: nameOf(kind, r) }; if (r.error) { results.push({ ...base, status: 'Not saved', error: r.error }); continue; } try { await l.save(actor.colid, r.out, actor, r.old); results.push({ ...base, status: r.old ? 'Updated' : 'Saved' }); } catch (e) { results.push({ ...base, status: 'Not saved', error: e.code === 11000 ? 'This already exists' : e.message }); } }
  return results;
}
const nameOf = (kind, r) => ({ mapping: () => `${r.program || r.programcode} · ${r.counsellorname || r.counselloremail}`, address: () => [r.city, r.state, r.country].join(', '), formmap: () => `${r.program || r.programcode} · ${r.formtitle || r.formid}`, capacity: () => `${r.program || r.programcode} · ${r.academicyear}`, agentrate: () => `${r.partneremail} · ${r.programcode}`, publisherrate: () => `${r.partneremail} · ${r.programcode}` }[kind] || (() => r.name || r.email))();
module.exports = { LISTS, LABEL, listOf, rowsOf, save, remove, checkRows, upload, nameOf, load, natural };
