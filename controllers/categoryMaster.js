// University setup > Category master, mounted at /api/v2/category-master. colid and the user come from the login token.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken');
const User = require('../Models/user'), Category = require('../Models/studentcategoryds'), { text, key, natural } = require('../services/studentMasters');
const { canOpen } = require('../services/crm2PageAccess');
const PAGE = '/category-master', MAX = 40, NOTE = 200, USUAL = ['General', 'OBC', 'SC', 'ST', 'EWS'];
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors }), first = e => Object.values(e)[0], some = n => `${n} categor${n === 1 ? 'y' : 'ies'}`;
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status && e.code !== 11000) console.error('Category master', e); res.status(e.status || (e.code === 11000 ? 409 : 500)).json({ message: e.code === 11000 ? 'This category was just added by someone else. Refresh the page.' : e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
router.use(async (req, res, next) => {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = id.user && Number(id.colid) ? await User.findOne({ colid: Number(id.colid), email: exact(id.user) }).select('colid name email role').lean() : null;
    if (!a || /^student$/i.test(a.role)) return res.status(403).json({ message: 'Staff login required' });
    // Users who add students may also read and add categories from the student form. The rest needs the page itself.
    const shared = (req.method === 'GET' && req.path === '/') || req.path === '/save';
    if (!await canOpen(a, shared ? [PAGE, '/user-management-dashboard'] : [PAGE])) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' });
    req.actor = a; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
});
// All, any and none mean "every category" in fee and scholarship rules, so they cannot be a category.
const nameError = s => (!s ? 'Enter the category' : s.length > MAX ? `Use at most ${MAX} letters` : /[|<>]/.test(s) ? 'Do not use | < or >' : /^(na|n\/a|all|any|none|both)$/i.test(s) ? `${s} has a special meaning. Choose another name.` : '');
const activeOf = v => (!text(v) || /^(yes|y|active)$/i.test(text(v)) ? 'Yes' : /^(no|n|inactive)$/i.test(text(v)) ? 'No' : '');
async function counts(colid) {
  const m = new Map(); for (const r of await User.aggregate([{ $match: { colid, role: /^student$/i } }, { $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1, _id: 1 } }])) { const category = text(r._id), k = key(category), o = m.get(k); if (!category) continue; if (o) o.students += r.n; else m.set(k, { category, students: r.n }); } return m;
}
const missing = (used, rows) => { const have = new Set(rows.map(r => key(r.category))); return [...used.values()].filter(v => !nameError(v.category) && !have.has(key(v.category))).sort((a, b) => natural(a.category, b.category)); };
const doc = (a, category, description = '', active = 'Yes') => ({ colid: a.colid, category, description, active, uniquekey: key(category), user: a.email });
const clean = b => { const category = text(b?.category), description = text(b?.description), active = activeOf(b?.active), errors = {}, e = nameError(category); if (e) errors.category = e; if (description.length > NOTE) errors.description = `Use at most ${NOTE} letters`; if (!active) errors.active = 'Active must be Yes or No'; return { value: { category, description, active }, errors }; };

router.get('/', run(async (req, a) => {
  const [rows, used] = await Promise.all([Category.find({ colid: a.colid }).lean(), counts(a.colid)]), wait = missing(used, rows), have = new Set([...rows, ...wait].map(r => key(r.category)));
  return { rows: rows.map(r => ({ _id: String(r._id), category: r.category, description: r.description || '', active: r.active, students: used.get(key(r.category))?.students || 0 })).sort((x, y) => natural(x.category, y.category)), fromstudents: wait, usual: USUAL.filter(c => !have.has(key(c))) };
}));
// Several names at once: from the page, the student form, or the list of suggestions.
router.post('/save', run(async (req, a) => {
  const b = req.body || {}, list = (Array.isArray(b.categories) ? b.categories : []).map(text), { value, errors } = clean({ ...b, category: list[0] }), seen = new Set(); delete errors.category;
  if (!list.length) errors.categories = 'Enter at least one category'; else if (list.length > 50) errors.categories = 'Add at most 50 categories at a time';
  for (const c of list) { if (errors.categories) break; const e = nameError(c); if (e) errors.categories = c ? `${c.slice(0, 40)}: ${e}` : e; else if (seen.has(key(c))) errors.categories = `${c} is entered twice`; seen.add(key(c)); }
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  const old = await Category.find({ colid: a.colid, uniquekey: { $in: [...seen] } }).lean(); if (old.length) { const message = `Already added: ${old.map(o => `${o.category}${o.active === 'No' ? ' (not active)' : ''}`).join(', ')}`; throw fail(message, 409, { categories: message }); }
  await Category.insertMany(list.map(c => doc(a, c, value.description, value.active))); return { message: `${some(list.length)} added` };
}));
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
const chosen = async (req, a) => { const ids = req.body?.ids; if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw fail('Select 1 to 500 categories'); const rows = await Category.find({ _id: { $in: ids.map(oid) }, colid: a.colid }).lean(); if (!rows.length) throw fail('These categories were not found. Refresh the page.', 404); return rows; };
router.post('/update', run(async (req, a) => {
  const old = await Category.findOne({ _id: oid(req.body?.id), colid: a.colid }).lean(); if (!old) throw fail('This category was not found. Refresh the page.', 404); const { value: v, errors } = clean(req.body);
  if (!errors.category && v.category !== old.category) { const n = (await counts(a.colid)).get(key(old.category))?.students || 0; if (n) errors.category = `${n} student${n === 1 ? ' has' : 's have'} this category, so its name cannot be changed`; else if (await Category.exists({ colid: a.colid, uniquekey: key(v.category), _id: { $ne: old._id } })) errors.category = `${v.category} is already added`; }
  if (Object.keys(errors).length) throw fail(first(errors), 400, errors);
  await Category.updateOne({ _id: old._id, colid: a.colid }, { $set: { ...v, uniquekey: key(v.category), user: a.email } }); return { message: `${v.category} saved` };
}));
router.post('/active', run(async (req, a) => {
  const active = ['Yes', 'No'].includes(req.body?.active) ? req.body.active : ''; if (!active) throw fail('Active must be Yes or No'); const rows = await chosen(req, a);
  await Category.updateMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }, { $set: { active, user: a.email } }); return { message: `${some(rows.length)} set to ${active === 'Yes' ? 'active' : 'inactive'}` };
}));
router.post('/delete', run(async (req, a) => {
  const rows = await chosen(req, a), used = await counts(a.colid), busy = rows.filter(r => used.has(key(r.category))); if (busy.length) throw fail(`Students have ${busy.slice(0, 5).map(r => r.category).join(', ')}${busy.length > 5 ? ` and ${busy.length - 5} more` : ''}. Set Active to No instead.`, 409);
  await Category.deleteMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }); return { message: `${some(rows.length)} deleted` };
}));
async function check(raw, a) {
  if (!Array.isArray(raw) || !raw.length) throw fail('There are no rows to upload'); if (raw.length > 500) throw fail('Upload at most 500 rows at a time');
  const have = new Set(await Category.distinct('uniquekey', { colid: a.colid })), seen = new Map();
  return raw.map((r, i) => { const { value, errors } = clean(r), rowNumber = Number(r?.rowNumber) || i + 2, k = key(value.category); if (/^sample/i.test(value.category)) errors.category = 'This is the sample row. Replace it with your own data.'; let error = Object.values(errors).join('. '); if (!error) { if (seen.has(k)) error = `Same as row ${seen.get(k)}`; else if (have.has(k)) error = 'This category is already added'; else seen.set(k, rowNumber); } return { rowNumber, ...value, active: value.active || text(r?.active), error }; });
}
router.post('/upload/check', run(async (req, a) => ({ rows: await check(req.body?.rows, a) })));
router.post('/upload', run(async (req, a) => {
  const results = []; for (const { rowNumber, error, ...v } of await check(req.body?.rows, a)) { let e = error; if (!e) try { await Category.create(doc(a, v.category, v.description, v.active)); } catch (x) { e = x.code === 11000 ? 'This category is already added' : 'Could not be saved. Try again.'; } results.push({ rowNumber, name: v.category || '-', status: e ? 'Failed' : 'Saved', error: e }); } return { results };
}));
Object.assign(router, { nameError, missing });
module.exports = router;
