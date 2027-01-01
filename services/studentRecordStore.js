// Saves changes to a student's user record. Used by Menu Students > Student profile and by the student profile on
// Academic coordinator dashboard 2, so both follow the same rules (services/studentRecord.js).
const User = require('../Models/user'), Fees = require('../Models/fees'), S = require('./studentRecord'), masters = require('./studentMasters'), quotas = require('./quotaMaster'), { locked } = require('./ledgerFromStructure'), { exact, fail } = require('./staffGuard');
const { text, key, semKey } = S, ROLE = { role: /^\s*student\s*$/i }, HERE = { ...ROLE, excluded: { $ne: 'Yes' }, status: { $ne: 0 } }, SELECT = [...S.FIELDS.keys(), 'birthdate', 'photo'].join(' ');
const listsOf = async colid => { const [m, names, own, used] = await Promise.all([masters.load(colid), quotas.names(colid), Fees.distinct('feecategory', { colid }), User.distinct('feecategory', { colid, ...ROLE })]); return { ...m, quotas: names, feecategories: masters.uniq([...own, ...used]) }; };
const pupil = async (a, id) => { const u = await User.findOne({ colid: a.colid, ...ROLE, _id: id }).select(`${SELECT} customFields documents`).lean(); if (!u) throw fail('This student was not found. Refresh the page.', 404); return u; };
// Aadhaar and ABC ID belong to one student; a roll no belongs to one student of a class.
async function taken(a, u, r) {
  for (const f of S.EDIT) if (f.unique && r.set[f.key]) { const o = await User.findOne({ colid: a.colid, ...ROLE, _id: { $ne: u._id }, [f.key]: r.set[f.key] }).select('name regno').lean(); if (o) r.errors[f.key] = `This belongs to ${text(o.name)} (${text(o.regno)})`; }
  const now = { ...u, ...r.set }; if (['rollno', 'academicyear', 'program', 'semester', 'section'].some(k => k in r.set) && !S.none(now.rollno)) {
    const same = (await User.find({ colid: a.colid, ...HERE, _id: { $ne: u._id }, rollno: exact(now.rollno), academicyear: exact(now.academicyear), programcode: exact(now.programcode) }).select('name regno semester section').lean()).find(o => semKey(o.semester) === semKey(now.semester) && (S.none(o.section) ? '' : key(o.section)) === (S.none(now.section) ? '' : key(now.section)));
    if (same) r.errors.rollno = `Roll no ${text(now.rollno)} is already given to ${text(same.name)} (${text(same.regno)}) in this class`;
  }
  return r;
}
const stop = errors => { const list = Object.values(errors).filter(Boolean); if (list.length) throw fail(list[0], 400, errors); };
// allow(present record, changed record) may refuse the change.
const change = (a, id, values, lists, keep, allow) => locked(`${a.colid}|studentprofile`, async () => {
  const u = await pupil(a, id), r = await taken(a, u, S.changes(typeof values === 'function' ? values(u) : values, u, lists, keep)); stop(r.errors); if (allow) allow(u, { ...u, ...r.set });
  if (r.changed.length) await User.updateOne({ _id: u._id, colid: a.colid }, { ...(Object.keys(r.set).length ? { $set: r.set } : {}), ...(Object.keys(r.unset).length ? { $unset: r.unset } : {}) }, { runValidators: true }); return { u, r };
});
module.exports = { ROLE, HERE, SELECT, listsOf, pupil, taken, change, stop };
