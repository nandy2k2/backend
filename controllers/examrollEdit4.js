// Conduct Examination > Examroll edit 4, mounted at /api/v2/examroll-edit-4. One student by reg no: every exam roll entry, with edit, add and delete.
// Editing, adding and the Excel upload are the same as in Examroll edit 3. Nothing outside the exam roll is checked or changed.
const router = require('express').Router(), Roll = require('../Models/conductexamrollds'), Log = require('../Models/examrolledit3logds'), Deleted = require('../Models/examrolldeletedds');
const { text, key, exact, fail, oid, plural, invalid, run, guard } = require('../services/staffGuard'), { routes, out, repeats, logOf, SELECT, esc, when } = require('./examrollEdit3');
const regnoOf = b => { const t = text(b?.regno); if (!t) throw fail('Enter the reg no', 400, { regno: 'Enter the reg no' }); if (t.length > 200) throw fail('This reg no is too long', 400, { regno: 'This reg no is too long' }); return t; };

router.use(guard(() => ['/examroll-edit-4']));
router.post('/student', run(async (req, a) => {
  const regno = regnoOf(req.body), q = { colid: a.colid, regno: exact(regno) };
  const [rows, deleted] = await Promise.all([Roll.find(q).select(SELECT).sort({ academicyear: -1, examcode: 1, semester: 1, coursecode: 1, _id: 1 }).limit(2000).lean(), Deleted.find({ colid: a.colid, regkey: key(regno), restoredat: null }).sort({ at: -1 }).limit(200).select('-entry -colid -regkey').lean()]);
  const similar = rows.length ? [] : await Roll.aggregate([{ $match: { colid: a.colid, regno: new RegExp(esc(regno), 'i') } }, { $group: { _id: '$regno', student: { $first: '$student' }, n: { $sum: 1 } } }, { $sort: { _id: 1 } }, { $limit: 8 }]);
  return { regno, rows: rows.map(out), deleted, similar: similar.map(({ _id, ...x }) => ({ regno: _id, ...x })) };
}));
// items: [{ id, stamp }]. The copy is saved first, so an entry is never lost. An entry that somebody changed in between stays.
router.post('/delete', run(async (req, a) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : []; if (!items.length) throw fail('Select at least one entry'); if (items.length > 500) throw fail('Delete at most 500 entries at a time');
  const stamps = new Map(items.map(x => [String(oid(x?.id)), text(x?.stamp)])), rows = await Roll.find({ colid: a.colid, _id: { $in: [...stamps.keys()] } }).lean(), ready = rows.filter(r => when(r.updatedAt) === stamps.get(String(r._id))), at = new Date();
  const copies = ready.length ? await Deleted.insertMany(ready.map(r => ({ colid: a.colid, rollid: String(r._id), regkey: key(r.regno), ...Object.fromEntries(['regno', 'student', 'exam', 'examcode', 'course', 'coursecode', 'academicyear', 'semester'].map(f => [f, r[f]])), entry: r, by: a.email, at }))) : [];
  const gone = await Promise.all(ready.map(r => Roll.deleteOne({ _id: r._id, colid: a.colid, updatedAt: r.updatedAt ?? null }).then(x => x.deletedCount))), done = ready.filter((_, i) => gone[i]), stay = copies.filter((_, i) => !gone[i]);
  if (stay.length) await Deleted.deleteMany({ _id: { $in: stay.map(c => c._id) } }); if (done.length) await Log.insertMany(done.map(r => logOf(a, r, {}, 'Deleted', at)));
  const left = stamps.size - done.length; if (!done.length) throw fail('Nothing was deleted, because somebody changed or deleted these entries. Load the student again', 409); return { message: `${plural(done.length, 'entry', 'entries')} deleted${left ? `, ${left} left because somebody changed them` : ''}`, deleted: done.length };
}));
router.post('/restore', run(async (req, a) => {
  const d = await Deleted.findOne({ _id: oid(req.body?.id), colid: a.colid, restoredat: null }).lean(); if (!d) throw fail('This entry is already restored', 404);
  const bad = [...(await repeats(a.colid, [{ id: d.rollid, doc: d.entry }])).values()][0]; if (bad) throw fail(`It cannot be restored. ${Object.values(bad)[0]}`, 409);
  try { await Roll.collection.insertOne({ ...d.entry, updatedAt: new Date() }); } catch (e) { if (e.code === 11000) throw fail('It cannot be restored, because the exam roll already has this entry', 409); throw e; }
  await Deleted.updateOne({ _id: d._id }, { $set: { restoredat: new Date(), restoredby: a.email } }); await Log.insertMany([logOf(a, d.entry, {}, 'Restored', new Date())]); return { message: `${d.coursecode} of ${d.student} restored` };
}));
router.use(routes);
module.exports = router;
