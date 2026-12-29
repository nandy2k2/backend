// Menu order of a role (User management dashboard > a role > Menu order).
const Order = require('../Models/rolemenuorderds');
const text = v => (typeof v === 'string' ? v.trim() : ''), key = v => text(v).toLowerCase();
const PATH = /^\/(?!\/)[^\s\\]{0,300}$/;
function cleanGroups(input) {
  if (!Array.isArray(input) || !input.length) throw Error('There are no menu groups to save');
  if (input.length > 600) throw Error('Too many menu groups');
  const names = new Set(); let total = 0;
  return input.map(g => {
    const name = text(g?.name);
    if (!name || name.length > 200) throw Error('Every menu group needs a name of up to 200 characters');
    if (names.has(key(name))) throw Error(`Menu group "${name}" is there twice`);
    names.add(key(name));
    if (!Array.isArray(g.pages) || !g.pages.length) throw Error(`Menu group "${name}" has no pages`);
    const pages = g.pages.map(text), seen = new Set(pages.map(key));
    if (pages.some(p => !PATH.test(p))) throw Error(`Menu group "${name}" has a page address that is not valid`);
    if (seen.size !== pages.length) throw Error(`Menu group "${name}" has the same page twice`);
    total += pages.length; if (total > 6000) throw Error('Too many menu pages');
    return { name, pages };
  });
}
const view = d => (d ? { groups: d.groups, revision: d.revision, savedby: d.user || '', savedat: d.updatedAt } : { groups: [], revision: 0 });
const get = async (colid, role) => view(await Order.findOne({ colid, rolekey: key(role) }).lean());
// Only what the menu needs, or undefined when the role keeps the standard order.
async function forMenu(colid, role) { const d = await Order.findOne({ colid, rolekey: key(role) }).select('groups').lean(); return d?.groups?.length ? d.groups : undefined; }
const stale = () => Object.assign(Error('Somebody else changed this menu order meanwhile. Reload it and arrange it again.'), { status: 409 });
// revision is the one the page was opened with, so two people cannot silently overwrite each other.
async function save(colid, role, input, revision, user) {
  const groups = cleanGroups(input), rolekey = key(role), rev = Number(revision) || 0;
  if (!rev) { try { return view((await Order.create({ colid, rolekey, role: text(role), groups, user })).toObject()); } catch (e) { throw e.code === 11000 ? stale() : e; } }
  const d = await Order.findOneAndUpdate({ colid, rolekey, revision: rev }, { $set: { groups, role: text(role), user }, $inc: { revision: 1 } }, { new: true }).lean();
  if (!d) throw stale(); return view(d);
}
const reset = (colid, role) => Order.deleteOne({ colid, rolekey: key(role) });
module.exports = { cleanGroups, get, forMenu, save, reset };
