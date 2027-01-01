// Conduct Examination > Examroll edit 3, mounted at /api/v2/examroll-edit-3. Only the exam roll is read and written: nothing is compared
// with exams, courses, students, fees or other pages. colid and the user come from the login token.
const router = require('express').Router(), mongoose = require('mongoose'), Roll = require('../Models/conductexamrollds'), Log = require('../Models/examrolledit3logds');
const { text, key, natural, fail, oid, plural, invalid, rowsOf, run, guard } = require('../services/staffGuard'), E = require('../services/examrollEdit3');
const PAGE = '/examroll-edit-3', SELECT = [...E.FIELDS.map(f => f.name), 'uploadtypekey', 'updatedAt'].join(' '), MANY = 5000, EXPORT = 20000, BLANK = { $in: ['', null] };
const esc = s => text(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), chunks = (l, n = 500) => { const o = []; for (let i = 0; i < l.length; i += n) o.push(l.slice(i, i + n)); return o; }, when = d => (d ? new Date(d).toISOString() : '');

// filters: [{ field, op: any | contains | blank | filled, values, text }]
function queryOf(a, b, skip) {
  const and = [{ colid: a.colid }], list = b.filters === undefined ? [] : b.filters; if (!Array.isArray(list) || list.length > 20) throw fail('Use at most 20 filters');
  for (const f of list) {
    const name = text(f?.field), d = E.BY.get(name); if (!d) throw fail('Unknown filter'); if (name === skip) continue; const number = ['whole', 'percent'].includes(d.kind);
    if (f.op === 'blank') and.push({ [name]: number ? null : BLANK }); else if (f.op === 'filled') and.push({ [name]: number ? { $ne: null } : { $nin: ['', null] } });
    else if (f.op === 'contains') { const t = text(f.text).slice(0, 100); if (!t) continue; if (number) { if (!Number.isFinite(Number(t))) throw fail(`Enter a number for ${d.label}`); and.push({ [name]: Number(t) }); } else and.push({ [name]: new RegExp(esc(t), 'i') }); }
    else if (f.op === 'any') { const v = (Array.isArray(f.values) ? f.values : []).filter(x => ['string', 'number'].includes(typeof x)).slice(0, 500); if (v.length) and.push({ [name]: { $in: number ? v.map(Number) : v.map(String) } }); } else throw fail('Unknown filter');
  }
  const q = text(b.q).slice(0, 100); if (q) { const m = new RegExp(esc(q), 'i'); and.push({ $or: ['student', 'regno', 'email', 'phone', 'seatno', 'shortbarcode'].map(f => ({ [f]: m })) }); } return { $and: and };
}
const out = r => ({ id: String(r._id), stamp: when(r.updatedAt), ...Object.fromEntries(E.FIELDS.map(f => [f.name, r[f.name] ?? ''])) });
// Entries that would repeat another entry, or use a short barcode of another entry. items: [{ id, doc }] as they would be after saving.
async function repeats(colid, items) {
  const bad = new Map(), ids = new Set(items.map(x => x.id).filter(Boolean)), list = f => [...new Set(items.flatMap(x => [x.doc[f], text(x.doc[f]).toUpperCase(), text(x.doc[f]).toLowerCase()]).filter(Boolean))], codes = list('shortbarcode'), others = [];
  for (const part of chunks(list('regno'))) others.push(...await Roll.find({ colid, regno: { $in: part } }).select([...E.IDENTITY, 'uploadtypekey', 'papertype', 'coursetype', 'subjecttype'].join(' ')).lean());
  const by = new Map(); for (const r of others) if (!ids.has(String(r._id))) { const k = E.identity(r); by.set(k, [...(by.get(k) || []), r]); }
  const coded = new Map(); for (const part of chunks(codes)) for (const r of await Roll.find({ colid, shortbarcode: { $in: part } }).select('shortbarcode regno').lean()) if (!ids.has(String(r._id))) coded.set(key(r.shortbarcode), r.regno);
  const seen = new Map();
  for (const x of items) {
    const k = E.identity(x.doc), c = key(x.doc.shortbarcode), mates = seen.get(k) || [];
    if (x.same !== false && (by.get(k) || []).some(r => E.clash(r, x.doc))) bad.set(x, { regno: 'This student already has an entry for the same exam, program, semester and course' }); else if (x.same !== false && mates.some(r => E.clash(r, x.doc))) bad.set(x, { regno: 'The same entry would come twice' }); else if (x.code !== false && c && coded.has(c)) bad.set(x, { shortbarcode: `This barcode is used by ${coded.get(c)}` }); else if (x.code !== false && c && seen.has(`#${c}`)) bad.set(x, { shortbarcode: 'This barcode comes twice' });
    seen.set(k, [...mates, x.doc]); if (c) seen.set(`#${c}`, true);
  } return bad;
}
const touches = (set, names) => names.some(f => Object.hasOwn(set, f)), PAPER = ['papertype', 'coursetype', 'subjecttype'];
// Attended also keeps the mark that the exam day screens show.
const extras = (r, set) => (!Object.hasOwn(set, 'attended') ? {} : set.attended === 'Yes' ? { attendedmark: 'Present' } : r.attendedmark === 'Present' ? { attendedmark: 'Absent' } : {});
const logOf = (a, r, set, action, at) => ({ colid: a.colid, rollid: String(r._id), regno: set.regno ?? r.regno, student: set.student ?? r.student, coursecode: set.coursecode ?? r.coursecode, examcode: set.examcode ?? r.examcode, action, by: a.email, at, changes: Object.keys(set).map(f => ({ field: f, from: E.show(r[f]), to: E.show(set[f]) })) });
// work: [{ r, set }]. An entry that somebody else changed in between is left alone.
async function saveChanges(a, work, action) {
  const at = new Date(), done = []; for (const part of chunks(work)) {
    const res = await Promise.all(part.map(w => Roll.updateOne({ _id: w.r._id, colid: a.colid, updatedAt: w.r.updatedAt ?? null }, { $set: { ...w.set, ...extras(w.r, w.set), user: a.email } }).then(x => x.matchedCount, e => { if (e.code === 11000) return 0; throw e; })));
    const ok = part.filter((_, i) => res[i]); if (ok.length) await Log.insertMany(ok.map(w => logOf(a, w.r, w.set, action, at))); done.push(...ok); } return new Set(done);
}
async function insert(a, docs, action) {
  const ready = docs.map(d => { const _id = new mongoose.Types.ObjectId(); return { _id, examseatno: String(_id), ...d, ...(d.attended === 'Yes' ? { attendedmark: 'Present' } : {}), colid: a.colid, user: a.email }; }), saved = await Promise.all(ready.map(d => Roll.create(d).then(() => true, e => { if (e.code === 11000) return false; throw e; }))), at = new Date(), ok = ready.filter((_, i) => saved[i]);
  if (ok.length) await Log.insertMany(ok.map(d => logOf(a, { _id: d._id }, Object.fromEntries(E.FIELDS.filter(f => d[f.name] !== undefined && f.name !== 'examseatno').map(f => [f.name, d[f.name]])), action, at))); return { saved, ready };
}

// The same routes are used by Examroll edit 4, behind its own access check.
const routes = require('express').Router();
routes.get('/fields', run(async () => ({ fields: E.FIELDS, defaults: E.DEFAULTS })));
routes.post('/search', run(async (req, a) => {
  const b = req.body || {}, q = queryOf(a, b), size = [25, 50, 100, 200].includes(Number(b.size)) ? Number(b.size) : 50, page = Math.max(1, Math.floor(Number(b.page)) || 1), yes = f => ({ $sum: { $cond: [f, 1, 0] } }), empty = f => ({ $in: [{ $ifNull: [`$${f}`, ''] }, ['', null]] });
  const [rows, sums] = await Promise.all([Roll.find(q).select(SELECT).sort({ academicyear: -1, examcode: 1, programcode: 1, semester: 1, coursecode: 1, regno: 1, _id: 1 }).skip((page - 1) * size).limit(size).allowDiskUse(true).lean(),
    Roll.aggregate([{ $match: q }, { $facet: { t: [{ $group: { _id: null, n: { $sum: 1 }, attended: yes({ $eq: ['$attended', 'Yes'] }), barred: yes({ $eq: ['$admitcardeligible', 'No'] }), noseat: yes(empty('seatno')), noroom: yes(empty('examroom')), ufm: yes({ $not: [empty('ufm')] }) } }], s: [{ $group: { _id: '$regno' } }, { $count: 'n' }], c: [{ $group: { _id: '$coursecode' } }, { $count: 'n' }] } }]).allowDiskUse(true)]), t = sums[0].t[0] || { n: 0, attended: 0, barred: 0, noseat: 0, noroom: 0, ufm: 0 }; delete t._id;
  return { rows: rows.map(out), total: t.n, page, size, summary: { ...t, students: sums[0].s[0]?.n || 0, courses: sums[0].c[0]?.n || 0 } };
}));
// The values of one field that are on the exam roll now, with the other filters applied.
routes.post('/values', run(async (req, a) => {
  const b = req.body || {}, field = text(b.field); if (!E.BY.has(field)) throw fail('Unknown field'); const q = queryOf(a, b, field), t = text(b.search).slice(0, 100); if (t && !['whole', 'percent'].includes(E.BY.get(field).kind)) q.$and.push({ [field]: new RegExp(esc(t), 'i') });
  const l = await Roll.aggregate([{ $match: q }, { $group: { _id: `$${field}`, n: { $sum: 1 } } }, { $match: { _id: { $nin: ['', null] } } }, { $sort: { n: -1, _id: 1 } }, { $limit: 501 }]).allowDiskUse(true); return { values: l.slice(0, 500).map(x => ({ value: x._id, n: x.n })).sort((x, y) => natural(x.value, y.value)), more: l.length > 500 };
}));
routes.post('/export', run(async (req, a) => { const rows = await Roll.find(queryOf(a, req.body || {})).select(SELECT).sort({ academicyear: -1, examcode: 1, programcode: 1, semester: 1, coursecode: 1, regno: 1, _id: 1 }).limit(EXPORT + 1).allowDiskUse(true).lean(); if (rows.length > EXPORT) throw fail(`Use the filters: at most ${EXPORT.toLocaleString('en-IN')} entries can be downloaded at a time`); return { rows: rows.map(out) }; }));
routes.get('/history/:id', run(async (req, a) => ({ rows: await Log.find({ colid: a.colid, rollid: oid(req.params.id) }).sort({ at: -1 }).limit(100).select('action changes by at').lean() })));
routes.post('/save', run(async (req, a) => {
  const b = req.body || {}, v = b.values; if (!v || typeof v !== 'object' || Array.isArray(v)) throw fail('Nothing to save');
  if (!b.id) { const { doc, errors } = E.newEntry(v); invalid(errors); const bad = [...(await repeats(a.colid, [{ doc }])).values()][0]; if (bad) invalid(bad); const { saved, ready } = await insert(a, [doc], 'Added'); if (!saved[0]) throw fail('This entry is already on the exam roll', 409); return { message: `${doc.student} added to the exam roll`, id: String(ready[0]._id), regno: doc.regno }; }
  const r = await Roll.findOne({ _id: oid(b.id), colid: a.colid }).lean(); if (!r) throw fail('This entry is no longer on the exam roll', 404); if (when(r.updatedAt) !== text(b.stamp)) throw fail('Somebody changed this entry while you were editing. Close it and open it again', 409);
  const { set, errors } = E.changesOf(r, v); invalid(errors); if (!Object.keys(set).length) throw fail('Nothing has changed');
  const bad = [...(await repeats(a.colid, [{ id: String(r._id), doc: { ...r, ...set }, same: touches(set, [...E.IDENTITY, ...PAPER]), code: touches(set, ['shortbarcode']) }])).values()][0]; if (bad) invalid(bad);
  if (!(await saveChanges(a, [{ r, set }], 'Edited')).size) throw fail('Somebody changed this entry while you were editing. Close it and open it again', 409); return { message: `${plural(Object.keys(set).length, 'field')} of ${set.student ?? r.student} saved` };
}));
// Many entries: the ticked ones (ids), or everything the filters show (all, with the number the user saw).
routes.post('/bulk', run(async (req, a) => {
  const b = req.body || {}, v = b.values, errors = {}, clean = {}; if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.keys(v).length) throw fail('Choose at least one field to change');
  for (const f of Object.keys(v)) { const d = E.BY.get(f); if (!d || d.single) { errors[f] = 'This field cannot be changed for many entries'; continue; } const r = E.clean(f, v[f]); if (r.error) errors[f] = r.error; else clean[f] = r.value; } invalid(errors);
  let q; if (b.all === true) { q = queryOf(a, b); const n = await Roll.countDocuments(q); if (n !== Number(b.count)) throw fail(`The list has changed: it now has ${plural(n, 'entry', 'entries')}. Check it again`, 409); } else { const ids = [...new Set(Array.isArray(b.ids) ? b.ids : [])].map(oid); if (!ids.length) throw fail('Select at least one entry'); q = { colid: a.colid, _id: { $in: ids.slice(0, MANY + 1) } }; }
  const rows = await Roll.find(q).limit(MANY + 1).lean(); if (rows.length > MANY) throw fail(`Change at most ${MANY.toLocaleString('en-IN')} entries at a time`); if (!rows.length) throw fail('These entries are no longer on the exam roll', 404);
  const work = rows.map(r => ({ r, set: Object.fromEntries(Object.entries(clean).filter(([f, x]) => E.show(x) !== E.show(r[f]))) })).filter(w => Object.keys(w.set).length); if (!work.length) throw fail('These entries already have these values');
  if (touches(clean, [...E.IDENTITY, ...PAPER])) { const bad = await repeats(a.colid, work.map(w => ({ id: String(w.r._id), doc: { ...w.r, ...w.set }, same: touches(w.set, [...E.IDENTITY, ...PAPER]), code: false }))); if (bad.size) { const first = [...bad.keys()][0].doc; throw fail(`Nothing was saved: ${plural(bad.size, 'entry', 'entries')} would repeat an entry of the exam roll, for example ${first.regno}, ${first.coursecode}`, 409); } }
  const done = await saveChanges(a, work, 'Changed together'), left = work.length - done.size; return { message: `${plural(done.size, 'entry', 'entries')} changed${rows.length > work.length ? `, ${rows.length - work.length} already had the values` : ''}${left ? `, ${left} left because they were changed by somebody else` : ''}`, changed: done.size };
}));

// Excel. A row with a Record ID, or with the same exam, program, semester, course and reg no, is an existing entry. Blank cells keep its values.
async function checkRows(a, given, existing) {
  const rows = rowsOf(given), mode = existing === 'skip' ? 'skip' : 'update', ids = [...new Set(rows.map(r => text(r.id)).filter(i => mongoose.isValidObjectId(i)))], regnos = [...new Set(rows.flatMap(r => [text(r.regno), text(r.regno).toUpperCase(), text(r.regno).toLowerCase()]).filter(Boolean))], byId = new Map(), same = new Map();
  for (const part of chunks(ids)) for (const r of await Roll.find({ colid: a.colid, _id: { $in: part } }).lean()) byId.set(String(r._id), r);
  for (const part of chunks(regnos)) for (const r of await Roll.find({ colid: a.colid, regno: { $in: part } }).lean()) { const k = E.identity(r); same.set(k, [...(same.get(k) || []), r]); }
  const list = [], items = [], used = new Map();
  for (const [i, x] of rows.entries()) {
    const o = { rowNumber: Number(x.rowNumber) || i + 2, student: text(x.student), regno: text(x.regno), examcode: text(x.examcode), coursecode: text(x.coursecode) }, w = { o }; list.push(w); const id = text(x.id); let r = null;
    if (id) { r = byId.get(id.toLowerCase()); if (!r) { o.errors = { id: 'This Record ID is not on the exam roll' }; continue; } } else { let hit = same.get(E.identity(x)) || []; if (hit.length > 1) { const p = key(x.papertype || x.coursetype), only = p ? hit.filter(h => key(h.papertype || h.coursetype || h.subjecttype) === p) : hit; hit = only; if (hit.length !== 1) { o.errors = { regno: 'This student has more than one entry for this course. Enter the Record ID' }; continue; } } r = hit[0] || null; }
    if (r) {
      Object.assign(o, { student: o.student || text(r.student), regno: o.regno || text(r.regno), examcode: o.examcode || text(r.examcode), coursecode: o.coursecode || text(r.coursecode) });
      const first = used.get(String(r._id)); if (first) { o.errors = { regno: `Row ${first} is for the same entry` }; continue; } used.set(String(r._id), o.rowNumber); if (mode === 'skip') { o.action = 'Skip'; o.warning = 'Already on the exam roll: left as it is'; continue; }
      const { set, errors } = E.changesOf(r, x, { blankKeeps: true }); if (Object.keys(errors).length) { o.errors = errors; continue; } if (!Object.keys(set).length) { o.action = 'Skip'; o.warning = 'No change'; continue; }
      o.action = 'Update'; o.warning = `Changes: ${Object.keys(set).map(f => E.BY.get(f).label).join(', ')}`; Object.assign(w, { r, set }); items.push(Object.assign(w, { id: String(r._id), doc: { ...r, ...set }, same: touches(set, [...E.IDENTITY, ...PAPER]), code: touches(set, ['shortbarcode']) }));
    } else { const { doc, errors } = E.newEntry(x); if (Object.keys(errors).length) { o.errors = errors; continue; } o.action = 'Add'; items.push(Object.assign(w, { doc })); }
  }
  for (const [w, e] of await repeats(a.colid, items)) w.o.errors = e; for (const { o } of list) if (o.errors) { o.error = Object.values(o.errors).join('; '); delete o.action; } return list;
}
routes.post('/upload/check', run(async (req, a) => ({ rows: (await checkRows(a, req.body?.rows, req.body?.existing)).map(w => w.o) })));
routes.post('/upload/save', run(async (req, a) => {
  const list = await checkRows(a, req.body?.rows, req.body?.existing), ready = list.filter(w => !w.o.error), add = ready.filter(w => w.o.action === 'Add'), edit = ready.filter(w => w.o.action === 'Update');
  const done = await saveChanges(a, edit, 'Changed by Excel'), { saved } = await insert(a, add.map(w => w.doc), 'Added by Excel'), on = new Set(add.filter((_, i) => saved[i]));
  return { results: list.map(w => ({ ...w.o, warning: undefined, status: w.o.error ? 'Failed' : w.o.action === 'Skip' ? 'Skipped' : w.o.action === 'Add' ? (on.has(w) ? 'Saved' : 'Failed') : done.has(w) ? 'Updated' : 'Failed', error: w.o.error || (w.o.action === 'Skip' ? w.o.warning : (w.o.action === 'Add' ? on : done).has(w) ? '' : 'Somebody changed the exam roll in between. Upload this row again') })) };
}));
router.use(guard(() => [PAGE])); router.use(routes);
module.exports = Object.assign(router, { routes, out, repeats, logOf, SELECT, esc, when });
