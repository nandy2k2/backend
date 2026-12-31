// Fees dashboard admin > Fees setup > Quotas and categories: the lists behind the Quota and Category dropdowns of fee structures.
// Quotas live in Fee configuration new > Quota master and categories in University setup > Category master, so every screen shares them.
const mongoose = require('mongoose'), { Master } = require('../Models/feeconfigurationnewds'), Category = require('../Models/studentcategoryds'), User = require('../Models/user'), Fees = require('../Models/fees');
const { FeeStructureAssignment: Assign } = require('../Models/feestructureds'), Advanced = require('../Models/feestructureadvancedds'), { AwardRule } = require('../Models/feeawardds');
const { CATEGORIES } = require('./feesDashboard');
const word = v => (['string', 'number'].includes(typeof v) ? String(v) : '').trim().replace(/\s+/g, ' '), low = v => word(v).toLowerCase(), natural = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, ...(errors ? { extra: { errors } } : {}) });
// How each list is stored. rule = where the value is kept in fee structure assignments; fee = in the fee rows.
const KIND = {
  quota: { label: 'Quota', many: 'quotas', max: 60, fee: 'quota', where: colid => ({ colid, kind: 'quotas' }), Model: Master, name: 'name', key: 'key' },
  category: { label: 'Category', many: 'categories', max: 40, fee: 'feecategory', where: colid => ({ colid }), Model: Category, name: 'category', key: 'uniquekey' }
};
const kindOf = v => { const k = Object.keys(KIND).find(x => x === low(v)); if (!k) throw fail('Choose Quota or Category', 400, { kind: 'Choose Quota or Category' }); return k; };
const fixed = (kind, name) => kind === 'category' && CATEGORIES.some(c => low(c) === low(name));
function nameError(kind, value) {
  const s = word(value), K = KIND[kind];
  if (!s) return `Enter the ${low(K.label)}`;
  if (s.length < 2 || s.length > K.max) return `Use 2 to ${K.max} letters`;
  if (/[|<>]/.test(s)) return 'Do not use | < or >';
  return /^(na|n\/a|all|any|none|both)$/i.test(s) ? `${s} has a special meaning in fee structures. Choose another name.` : '';
}
const activeOf = v => (!word(v) || /^(yes|y|active)$/i.test(word(v)) ? 'Yes' : /^(no|n|inactive|not active)$/i.test(word(v)) ? 'No' : '');
// The names shown in the dropdowns. General, SC, ST and OBC are always there.
async function categoryNames(colid) { const m = new Map(CATEGORIES.map(c => [low(c), c])); for (const c of await Category.find({ colid, active: 'Yes' }).select('category').sort({ category: 1 }).lean()) if (word(c.category) && !m.has(low(c.category))) m.set(low(c.category), word(c.category)); return [...m.values()]; }
const quotaNames = async colid => (await Master.find({ colid, kind: 'quotas', active: 'Yes' }).select('name').sort({ name: 1 }).lean()).map(q => q.name);
const names = async colid => { const [quotas, categories] = await Promise.all([quotaNames(colid), categoryNames(colid)]); return { quotas, categories }; };

const STUDENT = { role: /^student$/i }, tally = rows => { const m = new Map(); for (const r of rows) { const k = low(r._id); if (k) m.set(k, { name: m.get(k)?.name || word(r._id), n: (m.get(k)?.n || 0) + r.n }); } return m; };
const group = (Model, match, field) => Model.aggregate([{ $match: match }, { $group: { _id: field, n: { $sum: 1 } } }]).then(tally);
// Students, fee structure assignments and fee rows that use each name. A student's category is the fee category first, as in fee collection.
async function used(colid, kind) {
  const field = kind === 'quota' ? '$quota' : { $cond: [{ $gt: [{ $strLenCP: { $trim: { input: { $toString: { $ifNull: ['$feecategory', ''] } } } } }, 0] }, '$feecategory', '$category'] };
  const [students, plain, advanced, fees, rules] = await Promise.all([group(User, { colid, ...STUDENT }, field), group(Assign, { colid }, `$${kind}`), group(Advanced, { colid }, `$${kind}`), group(Fees, { colid }, `$${KIND[kind].fee}`), kind === 'category' ? group(AwardRule, { colid }, '$category') : new Map()]);
  return { students, structures: k => (plain.get(k)?.n || 0) + (advanced.get(k)?.n || 0), fees: k => fees.get(k)?.n || 0, rules: k => rules.get(k)?.n || 0 };
}
const why = (u, k) => { const s = u.students.get(k)?.n || 0, a = u.structures(k), f = u.fees(k), r = u.rules(k); return [s && `${s} student${s === 1 ? '' : 's'}`, a && `${a} fee structure assignment${a === 1 ? '' : 's'}`, !a && f && `${f} fee${f === 1 ? '' : 's'}`, r && `${r} scholarship or concession rule${r === 1 ? '' : 's'}`].filter(Boolean).join(', '); };
async function kindList(colid, kind) {
  const K = KIND[kind], [docs, u] = await Promise.all([K.Model.find(K.where(colid)).lean(), used(colid, kind)]), have = new Set();
  const row = (d, name) => { const k = low(name), always = fixed(kind, name); have.add(k); return { _id: d ? String(d._id) : '', kind, name, description: d?.description || '', active: always ? 'Yes' : d?.active || 'Yes', always, students: u.students.get(k)?.n || 0, structures: u.structures(k), used: why(u, k) }; };
  const rows = docs.map(d => row(d, word(d[K.name]))).filter(r => r.name);
  if (kind === 'category') for (const c of CATEGORIES) if (!have.has(low(c))) rows.push(row(null, c));
  rows.sort((a, b) => (b.always - a.always) || natural(a.name, b.name));
  // Written on students but not in the list yet, so no fee structure can be assigned to them.
  const missing = [...u.students.values()].filter(s => !have.has(low(s.name)) && !nameError(kind, s.name)).map(s => ({ name: s.name, students: s.n })).sort((a, b) => b.students - a.students).slice(0, 30);
  return { rows, missing };
}
async function list(colid) {
  const [quota, category, institution] = await Promise.all([kindList(colid, 'quota'), kindList(colid, 'category'), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]);
  return { quota, category, institution: institution || {}, ...(await names(colid)) };
}
async function summary(colid) { const n = await names(colid); return { quotas: n.quotas.length, categories: n.categories.length }; }

const make = (actor, kind, name, description = '', active = 'Yes') => { const K = KIND[kind]; return { ...K.where(Number(actor.colid)), [K.name]: name, [K.key]: low(name), description, active, user: actor.email }; };
// Names already saved, by lower case name (older rows may have another key).
async function saved(colid, kind) { const K = KIND[kind]; return new Map((await K.Model.find(K.where(colid)).select(`${K.name} active`).lean()).map(d => [low(d[K.name]), d])); }
async function add(actor, b = {}) {
  const colid = Number(actor.colid), kind = kindOf(b.kind), K = KIND[kind], wanted = (Array.isArray(b.names) ? b.names : [b.names]).map(word).filter(Boolean), description = word(b.description), seen = new Set();
  const stop = (message, status) => { throw fail(message, status, { names: message }); };
  if (!wanted.length) stop(`Enter at least one ${low(K.label)}`); if (wanted.length > 50) stop(`Add at most 50 ${K.many} at a time`); if (description.length > 200) throw fail('Use at most 200 letters', 400, { description: 'Use at most 200 letters' });
  for (const n of wanted) { const e = nameError(kind, n); if (e) stop(`${n.slice(0, 40)}: ${e}`); if (seen.has(low(n))) stop(`${n} is entered twice`); seen.add(low(n)); }
  const old = await saved(colid, kind), there = wanted.filter(n => fixed(kind, n) || old.get(low(n))?.active === 'Yes'); if (there.length) stop(`Already in the list: ${there.join(', ')}`, 409);
  const off = wanted.filter(n => old.has(low(n))), fresh = wanted.filter(n => !old.has(low(n)));
  if (off.length) await K.Model.updateMany({ ...K.where(colid), _id: { $in: off.map(n => old.get(low(n))._id) } }, { $set: { active: 'Yes', user: actor.email } });
  if (fresh.length) await K.Model.insertMany(fresh.map(n => make(actor, kind, n, description)), { ordered: false }).catch(e => { if (e.code !== 11000) throw e; }); // 11000: someone added the same name a moment ago
  const added = wanted.map(n => (old.has(low(n)) ? word(old.get(low(n))[K.name]) : n));
  return { message: `${added.length === 1 ? added[0] : `${added.length} ${K.many}`} added${off.length ? `. ${off.length === 1 ? 'One was' : `${off.length} were`} switched off before and ${off.length === 1 ? 'is' : 'are'} on again` : ''}`, added, ...(await names(colid)) };
}
async function one(colid, b) {
  const kind = kindOf(b?.kind), K = KIND[kind]; if (typeof b.id !== 'string' || !mongoose.isValidObjectId(b.id)) throw fail('Select a valid record');
  const doc = await K.Model.findOne({ ...K.where(colid), _id: b.id }).lean(); if (!doc) throw fail(`This ${low(K.label)} was not found. Refresh the page.`, 404);
  const name = word(doc[K.name]); if (fixed(kind, name)) throw fail(`${name} is always in the list and cannot be changed`, 409); return { kind, K, doc, name };
}
async function update(actor, b = {}) {
  const colid = Number(actor.colid), { kind, K, doc, name } = await one(colid, b), next = word(b.name), description = word(b.description), active = activeOf(b.active), errors = {}, e = next === name ? '' : nameError(kind, next);
  if (e) errors.name = e; else if (low(next) !== low(name)) { const by = why(await used(colid, kind), low(name)), other = (await saved(colid, kind)).get(low(next)); if (fixed(kind, next) || other) errors.name = `${next} is already in the list`; else if (by) errors.name = `Used by ${by}, so the name cannot be changed`; }
  if (description.length > 200) errors.description = 'Use at most 200 letters'; if (!active) errors.active = 'Active must be Yes or No';
  if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors);
  await K.Model.updateOne({ ...K.where(colid), _id: doc._id }, { $set: { [K.name]: next, [K.key]: low(next), description, active, user: actor.email } });
  return { message: `${next} saved` };
}
async function remove(actor, b = {}) {
  const colid = Number(actor.colid), { kind, K, doc, name } = await one(colid, b), by = why(await used(colid, kind), low(name)); if (by) throw fail(`${name} is used by ${by}. Switch it off instead.`, 409);
  await K.Model.deleteOne({ ...K.where(colid), _id: doc._id }); return { message: `${name} deleted` };
}
async function checkRows(colid, rows) {
  if (!Array.isArray(rows) || !rows.length) throw fail('The file has no rows'); if (rows.length > 500) throw fail('Upload at most 500 rows at a time');
  const old = { quota: await saved(colid, 'quota'), category: await saved(colid, 'category') }, seen = new Map();
  return rows.map((x, i) => {
    const r = x && typeof x === 'object' ? x : {}, rowNumber = Number(r.rowNumber) || i + 2, kind = Object.keys(KIND).find(k => k === low(r.kind)) || '', name = word(r.name), description = word(r.description), active = activeOf(r.active), k = `${kind}|${low(name)}`;
    let error = !kind ? 'List must be Quota or Category' : nameError(kind, name) || (description.length > 200 ? 'Description: use at most 200 letters' : !active ? 'Active must be Yes or No' : '');
    if (!error) { if (seen.has(k)) error = `Same as row ${seen.get(k)}`; else if (fixed(kind, name)) error = `${name} is always in the list`; else if (old[kind].has(low(name))) error = `Already in the list${old[kind].get(low(name)).active === 'No' ? ' (switched off)' : ''}`; else seen.set(k, rowNumber); }
    return { rowNumber, kind: kind ? KIND[kind].label : word(r.kind), name, description, active: active || word(r.active), error };
  });
}
async function upload(actor, rows) {
  const out = [];
  for (const { error, ...r } of await checkRows(Number(actor.colid), rows)) { let e = error; const kind = low(r.kind); if (!e) try { await KIND[kind].Model.create(make(actor, kind, r.name, r.description, r.active)); } catch (x) { if (x.code !== 11000) console.error('Fee dropdown upload', x.message); e = x.code === 11000 ? 'Already in the list' : 'Could not be saved. Try again.'; } out.push({ ...r, status: e ? 'Not saved' : 'Saved', error: e }); }
  return out;
}
module.exports = { used, why, nameError, categoryNames, quotaNames, names, list, summary, add, update, remove, checkRows, upload };
