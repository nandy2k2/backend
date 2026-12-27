// Quotas of an institution, from the Fee configuration new master, so fee structures and students use the same names.
// Used by User management dashboard and Onboarding > Student upload.
const { Master } = require('../Models/feeconfigurationnewds');
const word = v => (['string', 'number'].includes(typeof v) ? String(v) : '').trim().replace(/\s+/g, ' ');
const exact = v => new RegExp(`^${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const names = async colid => (await Master.find({ colid, kind: 'quotas', active: 'Yes' }).select('name').sort({ name: 1 }).lean()).map(r => r.name);
// The name as written in the list, or '' when it is not there.
const match = (value, list) => list.find(q => q.toLowerCase() === word(value).toLowerCase()) || '';
async function add(colid, value, user) {
  const name = word(value);
  if (name.length < 2 || name.length > 60) throw Error('Write a quota name of 2 to 60 letters');
  if (/^(all|any|na|none|both)$/i.test(name)) throw Error('This name has a special meaning in fee structures. Choose another.');
  const old = await Master.findOne({ colid, kind: 'quotas', $or: [{ key: name.toLowerCase() }, { name: exact(name) }] });
  if (old?.active === 'Yes') throw Object.assign(Error(`${old.name} is already in the list`), { status: 409 });
  if (old) { old.active = 'Yes'; await old.save(); }
  else try { await Master.create({ colid, kind: 'quotas', name, key: name.toLowerCase(), active: 'Yes', user }); } catch (e) { if (e.code !== 11000) throw e; }
  return { message: 'Quota added', name: old?.name || name, quotas: await names(colid) };
}
module.exports = { names, match, add };
