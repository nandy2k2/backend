// Rules of Menu System > Role allocation and User Allocation. A role is a name in the role list of an institution together
// with its Allow and Deny pages in menu access.
const mongoose = require('mongoose'), User = require('../Models/user'), Menu = require('../Models/menuaccessds'); require('../controllers/manageAllUsers');
const Role = mongoose.models.usermanagementrole, { text, key, privileged } = require('./onboardingRules');
const clean = v => text(v).replace(/\s+/g, ' ');
function roleError(name) { const n = clean(name); return !n ? 'Enter the role' : n.length > 100 ? `${n.slice(0, 30)}: use at most 100 letters` : /[<>|]/.test(n) ? `${n}: do not use | < or >` : privileged(n) ? `${n} sees every page, so its pages cannot be set` : ''; }
const number = v => (v === undefined || v === null || text(v) === '' ? null : Number(v));
function cleanRule(b) {
  const errors = {}, pages = [], seen = new Set(), roles = [];
  for (const p of Array.isArray(b?.pages) ? b.pages : []) { const v = { path: text(p?.path), title: text(p?.title), menugroup: text(p?.menugroup) }; if (!v.path.startsWith('/') || v.path.length > 300 || !v.title || !v.menugroup) { errors.pages = 'A chosen page is not in the menu'; break; } if (!seen.has(v.path)) { seen.add(v.path); pages.push(v); } }
  if (!errors.pages && !pages.length) errors.pages = 'Choose at least one page'; if (pages.length > 2500) errors.pages = 'Choose at most 2,500 pages at a time';
  for (const r of Array.isArray(b?.roles) ? b.roles : []) { const e = roleError(r); if (e) { errors.roles = e; break; } if (!roles.some(x => key(x) === key(clean(r)))) roles.push(clean(r)); }
  if (!errors.roles && !roles.length) errors.roles = 'Choose at least one role'; if (roles.length > 50) errors.roles = 'Choose at most 50 roles at a time'; if (!errors.pages && !errors.roles && pages.length * roles.length > 5000) errors.pages = 'This is more than 5,000 rules. Choose fewer pages or roles.';
  const access = text(b?.access); if (!['Allow', 'Deny'].includes(access)) errors.access = 'Choose Allow or Deny';
  const groupname = clean(b?.groupname); if (groupname.length > 100) errors.groupname = 'Use at most 100 letters';
  const order = number(b?.order), grouporder = number(b?.grouporder); for (const [k, v] of [['order', order], ['grouporder', grouporder]]) if (v !== null && (!Number.isInteger(v) || v < 0 || v > 100000)) errors[k] = 'Enter a whole number, 0 or more';
  return { value: { pages, roles, access, groupname, order, grouporder }, errors };
}
// How a role is written in one institution, so that "faculty" and "Faculty" never become two roles.
async function spellings(colid) {
  const [a, b, c] = await Promise.all([Role.find({ colid }).select('name').lean(), User.distinct('role', { colid }), Menu.distinct('role', { colid })]), m = new Map();
  for (const n of [...a.map(r => r.name), ...b, ...c]) { const k = key(clean(n)); if (!k) continue; if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(n)) m.get(k).push(n); }
  return { names: m, listed: new Set(a.map(r => key(clean(r.name)))) };
}
// Adds the roles that are missing in the role list of an institution. Returns the names it added.
async function ensureRoles(colid, roles, note, known) {
  const s = known || await spellings(colid), add = roles.filter(r => !s.listed.has(key(clean(r)))); if (!add.length) return [];
  await Role.insertMany(add.map(r => ({ colid, name: s.names.get(key(clean(r)))?.[0] || clean(r), description: note }))); return add;
}
// One rule for each page and role: an existing rule is changed, never repeated.
async function writeRules(colid, v, user, known) {
  const s = known || await spellings(colid), ops = [];
  for (const r of v.roles) { const names = s.names.get(key(r)) || [r]; for (const p of v.pages) { const set = { menugroup: p.menugroup, groupname: v.groupname || p.menugroup, title: p.title, access: v.access, user, status1: 'Submitted', ...(v.groupname ? { groupdisplaytitle: '' } : {}) }, unset = {}; if (v.order === null) unset.order = 1; else set.order = v.order; if (v.grouporder !== null) set.grouporder = v.grouporder;
    ops.push({ updateMany: { filter: { colid, path: p.path, role: { $in: names } }, update: { $set: set, ...(v.order === null ? { $unset: unset } : {}), $setOnInsert: { role: names[0], comments: 'NA' } }, upsert: true } }); } }
  for (let i = 0; i < ops.length; i += 1000) await Menu.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  // All pages under one heading share its place in the menu.
  if (v.grouporder !== null) for (const r of v.roles) { const heads = [...new Set(v.pages.map(p => v.groupname || p.menugroup))]; await Menu.updateMany({ colid, role: { $in: s.names.get(key(r)) || [r] }, $or: [{ groupname: { $in: heads } }, { groupname: { $in: ['', null] }, menugroup: { $in: heads } }] }, { $set: { grouporder: v.grouporder } }); }
  return ops.length;
}
// Allows or denies pages one by one. Headings, titles and order that somebody chose for a page stay as they are.
async function writeAccess(colid, role, pages, user, known) {
  const names = (known || await spellings(colid)).names.get(key(role)) || [role];
  const ops = pages.map(p => ({ updateMany: { filter: { colid, path: p.path, role: { $in: names } }, update: { $set: { access: p.access, user }, ...(p.access === 'Allow' ? { $setOnInsert: { role: names[0], title: p.title, menugroup: p.menugroup, groupname: p.menugroup, status1: 'Submitted', comments: 'NA' } } : {}) }, upsert: p.access === 'Allow' } }));
  for (let i = 0; i < ops.length; i += 1000) await Menu.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
}
// Copies the pages of a role to another institution. Pages that already have a rule there are left as they are.
async function copyRole(from, to, role, user) {
  const [a, b] = await Promise.all([spellings(from), spellings(to)]), k = key(role), names = b.names.get(k) || [a.names.get(k)?.[0] || clean(role)], rules = await Menu.find({ colid: from, role: { $in: a.names.get(k) || [role] } }).lean(), there = new Set(await Menu.distinct('path', { colid: to, role: { $in: names } }));
  const created = await ensureRoles(to, [names[0]], 'Copied from a linked institution', b), docs = [...new Map(rules.map(r => [r.path, r])).values()].filter(r => !there.has(r.path)).map(({ _id, __v, createdAt, updatedAt, ...r }) => ({ ...r, colid: to, role: names[0], user }));
  if (docs.length) await Menu.insertMany(docs, { ordered: false }); return { role: names[0], created: created.length > 0, pages: docs.length };
}
module.exports = { clean, roleError, cleanRule, spellings, ensureRoles, writeRules, writeAccess, copyRole, Role };
