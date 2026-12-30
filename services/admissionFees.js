// Fees dashboard admin > Fees setup > Application fee / Provisional admission fee / Entrance test fee. Same records as the older pages
// (/applicationfee, /provisionaladmissionfee; the entrance test fee has no older page) and the ones the admission forms read, with checks for duplicates and programs.
const mongoose = require('mongoose');
const Program = require('../Models/mprograms');
const Application = require('../Models/admissionapplicationdynamic');
const KINDS = {
  application: { kind: 'Application', one: 'an application fee', active: true, name: 'Application fee', Model: require('../Models/applicationfeeds'), status: 'paymentstatus', paid: 'paidamount', fee: 'applicationfeeamount' },
  provisional: { kind: 'Provisional', one: 'a provisional admission fee', description: true, name: 'Provisional admission fee', Model: require('../Models/provisionaladmissionfeeds'), status: 'provisionalpaymentstatus', paid: 'provisionalpaidamount', fee: 'provisionalfeeamount' },
  entrance: { kind: 'Entrance', one: 'an entrance test fee', active: true, description: true, name: 'Entrance test fee', Model: require('../Models/entrancefeeds'), status: 'entrancepaymentstatus', paid: 'entrancepaidamount', fee: 'entrancefeeamount' }
};
const text = v => (['string', 'number'].includes(typeof v) ? String(v).trim() : ''), key = v => text(v).toLowerCase(), at = r => `${key(r.academicyear)}|${key(r.programcode)}`;
const fail = (message, status = 400, extra) => Object.assign(new Error(message), { status, extra });
const kindOf = v => { const K = Object.hasOwn(KINDS, v) && KINDS[v]; if (!K) throw fail('Choose a valid fee', 404); return K; };
const MAX = 10000000, DONE = ['SUCCESS', 'PAID', 'Success', 'Paid', 'success', 'paid'];

async function programsOf(colid) {
  const rows = await Program.find({ colid }).select('year program name programcode').sort({ program: 1 }).lean(), seen = new Map();
  for (const p of rows) { const r = { academicyear: text(p.year), program: text(p.program) || text(p.name), programcode: text(p.programcode) }; if (r.academicyear && r.program && r.programcode && !seen.has(at(r))) seen.set(at(r), r); }
  return seen;
}
function amountOf(value) {
  const raw = text(value).replace(/,/g, ''), n = Number(raw);
  if (!raw) return { error: 'Enter the amount' };
  if (!Number.isFinite(n) || n < 1) return { error: 'Enter an amount of ₹1 or more' };
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return { error: 'Use at most 2 decimals' };
  return n > MAX ? { error: 'The amount is too large' } : { amount: n };
}
// Checks one row. used = year|code -> id of the row that already has it.
function check(K, row, programs, used, old) {
  const errors = {}, academicyear = text(row.academicyear), code = text(row.programcode), a = amountOf(row.amount), same = old && at(old) === at({ academicyear, programcode: code });
  const program = programs.get(at({ academicyear, programcode: code })) || (same ? { academicyear: old.academicyear, program: old.program, programcode: old.programcode } : null);
  if (!academicyear) errors.academicyear = 'Choose the academic year';
  else if (!same && ![...programs.values()].some(p => key(p.academicyear) === key(academicyear))) errors.academicyear = `${academicyear} has no programs in Program master`;
  if (!code) errors.programcode = 'Choose the program';
  else if (!errors.academicyear && !program) errors.programcode = `${code} is not in Program master for ${academicyear}`;
  if (a.error) errors.amount = a.error;
  if (program) { const other = used.get(at(program)); if (other && String(other) !== String(old?._id || '')) errors.programcode = `${program.program} already has ${K.one} for ${program.academicyear}. Change that one instead.`; }
  const doc = { academicyear: program?.academicyear || academicyear, program: program?.program || '', programcode: program?.programcode || code, amount: a.amount };
  if (K.active) { const v = key(row.active); if (v && !['yes', 'no', 'true', 'false'].includes(v)) errors.active = 'Active must be Yes or No'; doc.active = ['no', 'false'].includes(v) ? 'No' : 'Yes'; }
  if (K.description) { doc.description = text(row.description); if (doc.description.length > 300) errors.description = 'Use at most 300 letters'; }
  return { doc, errors, error: Object.values(errors)[0] || '' };
}
const usedOf = async (K, colid) => new Map((await K.Model.find({ colid }).select('academicyear programcode').lean()).map(r => [at(r), r._id]));

async function list(colid, slug) {
  const K = kindOf(slug), [rows, programs, institution, paid] = await Promise.all([
    K.Model.find({ colid }).sort({ academicyear: -1, program: 1, programcode: 1 }).lean(), programsOf(colid),
    require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean(),
    Application.aggregate([{ $match: { colid, [K.status]: { $in: DONE } } }, { $group: { _id: { y: '$academicyear', c: '$programcode' }, count: { $sum: 1 }, amount: { $sum: { $cond: [{ $gt: [`$${K.paid}`, 0] }, `$${K.paid}`, `$${K.fee}`] } } } }])
  ]);
  const by = new Map(), times = new Map(); for (const p of paid) { const k = at({ academicyear: p._id.y, programcode: p._id.c }), o = by.get(k) || { count: 0, amount: 0 }; by.set(k, { count: o.count + p.count, amount: o.amount + (p.amount || 0) }); }
  for (const r of rows) times.set(at(r), (times.get(at(r)) || 0) + 1);
  return { rows: rows.map(r => ({ _id: String(r._id), academicyear: r.academicyear, program: r.program, programcode: r.programcode, amount: Number(r.amount) || 0, active: K.active ? r.active || 'Yes' : 'Yes', description: r.description || '', updatedAt: r.updatedAt, paidcount: by.get(at(r))?.count || 0, paidamount: by.get(at(r))?.amount || 0, repeated: times.get(at(r)) > 1 })), programs: [...programs.values()], institution: institution || {} };
}
async function summary(colid, year) {
  const programs = [...(await programsOf(colid)).values()].filter(p => !year || key(p.academicyear) === key(year)), out = {};
  for (const [slug, K] of Object.entries(KINDS)) {
    const rows = (await K.Model.find({ colid, ...(year ? { academicyear: year } : {}) }).select('academicyear programcode amount active').lean()).filter(r => r.amount > 0 && r.active !== 'No'), has = new Set(rows.map(at)), amounts = rows.map(r => r.amount);
    out[slug] = { programs: has.size, missing: programs.filter(p => !has.has(at(p))).length, min: amounts.length ? Math.min(...amounts) : 0, max: amounts.length ? Math.max(...amounts) : 0 };
  }
  return out;
}
async function save(actor, slug, body = {}) {
  const K = kindOf(slug), colid = Number(actor.colid), id = text(body.id); let old = null;
  if (id) { old = mongoose.isValidObjectId(id) && await K.Model.findOne({ _id: id, colid }).lean(); if (!old) throw fail('This fee was deleted. Refresh the page.', 404); }
  const codes = id ? [body.programcode] : Array.isArray(body.programcodes) ? [...new Set(body.programcodes.map(text).filter(Boolean))] : [];
  if (!codes.length) codes.push(''); if (codes.length > 300) throw fail('Choose at most 300 programs at a time');
  const [programs, used] = await Promise.all([programsOf(colid), usedOf(K, colid)]), rows = codes.map(programcode => check(K, { ...body, programcode }, programs, used, old)), bad = rows.filter(r => r.error);
  if (bad.length) throw fail(bad.length > 1 && !bad[0].errors.amount ? `${bad.length} programs cannot be saved. ${bad[0].error}` : bad[0].error, 400, { errors: Object.assign({}, ...bad.map(b => b.errors)) });
  if (old) { const r = await K.Model.updateOne({ _id: old._id, colid }, { $set: { ...rows[0].doc, user: actor.email } }, { runValidators: true }); if (!r.matchedCount) throw fail('This fee was deleted. Refresh the page.', 404); }
  else await K.Model.insertMany(rows.map(r => ({ ...r.doc, colid, user: actor.email })));
  return { saved: rows.length };
}
async function remove(colid, slug, id) {
  const K = kindOf(slug), r = mongoose.isValidObjectId(id) && await K.Model.deleteOne({ _id: String(id), colid });
  if (!r?.deletedCount) throw fail('This fee is already deleted', 404);
}
async function checkRows(colid, slug, list) {
  const K = kindOf(slug); if (!Array.isArray(list) || !list.length) throw fail('The file has no rows'); if (list.length > 500) throw fail('Upload at most 500 rows at a time');
  const [programs, used] = await Promise.all([programsOf(colid), usedOf(K, colid)]), seen = new Map();
  return list.map((r, i) => {
    const row = r && typeof r === 'object' ? r : {}, c = check(K, row, programs, used), k = at(c.doc), rowNumber = Number(row.rowNumber) || i + 2;
    if (!c.error && seen.has(k)) c.error = `Same year and program as row ${seen.get(k)}`; else if (!c.error) seen.set(k, rowNumber);
    return { ...c.doc, amount: c.doc.amount ?? text(row.amount), rowNumber, error: c.error };
  });
}
async function upload(actor, slug, list) {
  const K = kindOf(slug), rows = await checkRows(Number(actor.colid), slug, list), out = [];
  for (const { rowNumber, error, ...doc } of rows) {
    let problem = error; if (!problem) try { await K.Model.create({ ...doc, colid: Number(actor.colid), user: actor.email }); } catch (e) { console.error('Admission fee upload', e.message); problem = 'Could not be saved. Try again.'; }
    out.push({ ...doc, rowNumber, status: problem ? 'Not saved' : 'Saved', error: problem });
  }
  return out;
}
module.exports = { KINDS, DONE, kindOf, fail, text, key, at, amountOf, check, list, summary, save, remove, checkRows, upload };
