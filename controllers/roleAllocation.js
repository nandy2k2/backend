// Menu System > Role allocation (menu access of roles, for all linked institutions) and User Allocation (the role of a user
// and of the linked username), mounted at /api/v2/role-allocation. colid and the user come from the login token.
const router = require('express').Router(), mongoose = require('mongoose'), User = require('../Models/user'), Menu = require('../Models/menuaccessds'), Log = require('../Models/userallocationds');
const { guard, page, roleNames } = require('./menuSystem'), LU = require('../services/linkedUsername'), S = require('../services/roleAllocation'), { text, key, privileged } = require('../services/onboardingRules');
const SELF = '/menu-system/role-allocation', ASSIGN = '/menu-system/user-allocation', { canOpen } = require('../services/crm2PageAccess'), plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors }), stop = errors => { const e = Object.values(errors); if (e.length) throw fail(e[0], 400, errors); };
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status) console.error('Role allocation', e); res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
const rowsOf = v => { if (!Array.isArray(v) || !v.length) throw fail('There are no rows to upload'); if (v.length > 1000) throw fail('Upload at most 1,000 rows at a time'); return v.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })); };
const linkedOf = async a => (await LU.places(a.colid)).filter(p => p.colid !== a.colid);
// Nobody can take away their own way into this page.
const ownLoss = (a, roles, paths) => !privileged(a.role) && roles.some(r => key(r) === key(a.role)) && paths.includes(SELF);
router.use(guard);

/* ---------- Role allocation ---------- */
router.use('/rules', page('allocation'));
router.get('/rules', run(async (req, a) => {
  const [linked, own, names, rules, users] = await Promise.all([linkedOf(a), S.spellings(a.colid), roleNames(a), Menu.find({ colid: a.colid }).select('menugroup groupname title path role access order grouporder').lean(), User.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: '$role', n: { $sum: 1 } } }])]);
  const there = await Promise.all(linked.map(async p => ({ ...p, listed: (await S.spellings(p.colid)).listed }))), roles = new Map(), count = new Map();
  for (const u of users) count.set(key(S.clean(u._id)), (count.get(key(S.clean(u._id))) || 0) + u.n);
  for (const n of [...names, ...rules.map(r => r.role)]) { const name = S.clean(n), k = key(name); if (name && !privileged(name) && !roles.has(k)) roles.set(k, { name, users: count.get(k) || 0, missing: there.filter(p => !p.listed.has(k)).map(p => p.name), listed: own.listed.has(k) }); }
  return { institutions: linked.map(({ colid, name }) => ({ colid, name })), roles: [...roles.values()].sort((x, y) => x.name.localeCompare(y.name)), rules: rules.map(r => ({ ...r, _id: String(r._id), groupname: r.groupname || r.menugroup })) };
}));
async function save(a, v, everywhere, linked) {
  if (v.access === 'Deny' && ownLoss(a, v.roles, v.pages.map(p => p.path))) throw fail('You would lose this page yourself. Leave out Role allocation for your own role.');
  let created = 0; const places = [{ colid: a.colid }, ...linked];
  for (const p of places) { const s = await S.spellings(p.colid); created += (await S.ensureRoles(p.colid, v.roles, 'Added in Role allocation', s)).length; if (p.colid === a.colid || everywhere) await S.writeRules(p.colid, v, a.email, s); }
  return created;
}
router.post('/rules/save', run(async (req, a) => {
  const { value, errors } = S.cleanRule(req.body); stop(errors); const linked = await linkedOf(a), everywhere = req.body.everywhere !== false, created = await save(a, value, everywhere, linked);
  return { created, message: `${plural(value.pages.length, 'page')} set to ${value.access} for ${plural(value.roles.length, 'role')}${linked.length ? everywhere ? `, also in ${plural(linked.length, 'linked institution')}` : `. The roles are also in ${plural(linked.length, 'linked institution')}` : ''}` };
}));
// Creates roles with their pages in the linked institutions that do not have them yet.
router.post('/rules/copy', run(async (req, a) => {
  const roles = (Array.isArray(req.body?.roles) ? req.body.roles : []).map(S.clean), linked = await linkedOf(a), own = await S.spellings(a.colid); if (!roles.length || roles.length > 200) throw fail('Choose 1 to 200 roles'); if (!linked.length) throw fail('Add the institutions in Settings > Linked institutions first');
  for (const r of roles) { const e = S.roleError(r) || (own.names.has(key(r)) ? '' : `${r} is not a role of this institution`); if (e) throw fail(e); }
  let created = 0, pages = 0; await S.ensureRoles(a.colid, roles, 'Added in Role allocation', own); for (const p of linked) for (const r of roles) { const x = await S.copyRole(a.colid, p.colid, r, a.email); created += x.created ? 1 : 0; pages += x.pages; }
  return { message: created || pages ? `${plural(created, 'role')} created and ${plural(pages, 'page')} copied in the linked institutions` : 'The linked institutions already have these roles and pages' };
}));
router.post('/rules/delete', run(async (req, a) => {
  const ids = req.body?.ids; if (!Array.isArray(ids) || !ids.length || ids.length > 5000) throw fail('Select 1 to 5,000 rules'); const rows = await Menu.find({ _id: { $in: ids.map(oid) }, colid: a.colid }).select('role path').lean(); if (!rows.length) throw fail('These rules were not found. Refresh the page.', 404);
  for (const r of rows) if (ownLoss(a, [r.role], [r.path])) throw fail('You would lose this page yourself. Leave out Role allocation for your own role.');
  await Menu.deleteMany({ _id: { $in: rows.map(r => r._id) }, colid: a.colid }); let more = 0;
  if (req.body.everywhere === true) for (const p of await linkedOf(a)) { const s = await S.spellings(p.colid), by = new Map(); for (const r of rows) { const k = key(S.clean(r.role)); by.set(k, [...(by.get(k) || []), r.path]); } for (const [k, paths] of by) if (s.names.has(k)) more += (await Menu.deleteMany({ colid: p.colid, role: { $in: s.names.get(k) }, path: { $in: paths } })).deletedCount; }
  return { message: `${plural(rows.length, 'rule')} deleted${more ? `, and ${more} in the linked institutions` : ''}` };
}));
// The page name and menu group are filled in from the menu by the screen.
function checkRules(raw, a) {
  const seen = new Map(); return rowsOf(raw).map(r => {
    const access = /^(allow|yes)$/i.test(text(r.access)) ? 'Allow' : /^(deny|no)$/i.test(text(r.access)) ? 'Deny' : '', path = text(r.path), { value, errors } = S.cleanRule({ pages: [{ path, title: r.title, menugroup: r.menugroup }], roles: [r.role], access, groupname: r.groupname, order: r.order, grouporder: r.grouporder });
    if (!access) errors.access = 'Access must be Allow or Deny'; if (errors.pages) errors.pages = path ? 'This page address is not in the menu' : 'Enter the page address'; let error = /^sample/i.test(text(r.role)) ? 'This is the sample row. Replace it with your own data.' : Object.values(errors).join('. ');
    if (!error && access === 'Deny' && ownLoss(a, value.roles, [path])) error = 'You would lose this page yourself'; const k = `${key(S.clean(r.role))}|${path}`; if (!error) { if (seen.has(k)) error = `Same role and page as row ${seen.get(k)}`; else seen.set(k, r.rowNumber); }
    return { rowNumber: r.rowNumber, role: S.clean(r.role), path, title: text(r.title), menugroup: text(r.menugroup), access: access || text(r.access), groupname: text(r.groupname), order: text(r.order), grouporder: text(r.grouporder), error };
  });
}
router.post('/rules/upload/check', run(async (req, a) => ({ rows: checkRules(req.body?.rows, a) })));
router.post('/rules/upload', run(async (req, a) => {
  const linked = await linkedOf(a), results = []; for (const r of checkRules(req.body?.rows, a)) { let error = r.error; if (!error) try { await save(a, S.cleanRule({ ...r, pages: [r], roles: [r.role] }).value, req.body.everywhere !== false, linked); } catch (e) { error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ rowNumber: r.rowNumber, role: r.role || '-', title: r.title || r.path, status: error ? 'Failed' : 'Saved', error }); }
  return { results };
}));

/* ---------- User Allocation ---------- */
router.use('/users', page('assign'));
const why = (a, source, target) => (!target ? 'The linked login was deleted' : !source ? '' : String(source._id) === String(a._id) ? 'You cannot change your own role' : [source, target].some(u => /^student$/i.test(text(u.role))) ? 'This is a student login' : !privileged(a.role) && [source, target].some(u => privileged(u.role)) ? 'Only a user with full access can change this user' : '');
router.get('/users/options', run(async (req, a) => {
  const [institutions, roles, links] = await Promise.all([linkedOf(a), roleNames(a), LU.Map1.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: '$targetcolid', n: { $sum: 1 } } }])]), n = new Map(links.map(l => [l._id, l.n]));
  return { institutions: institutions.map(p => ({ colid: p.colid, name: p.name, users: n.get(p.colid) || 0 })), roles };
}));
async function linkRows(a, targetcolid) {
  const links = await LU.Map1.find({ colid: a.colid, targetcolid }).select('username targetusername name').lean(), find = (colid, emails) => User.find({ colid, email: { $in: emails } }).collation({ locale: 'en', strength: 2 }).select('name email role department designation').lean();
  const [mine, theirs] = await Promise.all([find(a.colid, links.map(l => l.username)), find(targetcolid, links.map(l => l.targetusername))]), by = list => new Map(list.map(u => [key(u.email), u])), M = by(mine), T = by(theirs);
  return links.map(l => { const s = M.get(l.username), t = T.get(l.targetusername); return { id: String(l._id), name: text(s?.name || l.name || t?.name) || l.username, username: l.username, role: text(s?.role), targetusername: l.targetusername, targetrole: text(t?.role), department: text(s?.department), here: !!s, locked: why(a, s, t) }; }).sort((x, y) => x.name.localeCompare(y.name));
}
const placeOf = async (a, v) => { const p = (await linkedOf(a)).find(x => x.colid === Number(v)); if (!p) throw fail('Select a linked institution', 400, { institution: 'Select a linked institution' }); return p; };
router.get('/users', run(async (req, a) => {
  const p = await placeOf(a, req.query.colid), rows = await linkRows(a, p.colid), s = await S.spellings(p.colid), staff = await User.countDocuments({ colid: a.colid, role: { $not: /^student$/i } });
  return { rows, unlinked: Math.max(0, staff - rows.filter(r => r.here).length), targetroles: [...s.listed] };
}));
async function assign(a, place, id, wanted, allowed) {
  const role = allowed.find(r => key(r) === key(S.clean(wanted))); if (!role) throw fail('Select a role from the list', 400, { role: 'Select a role from the list' });
  const link = await LU.Map1.findOne({ _id: oid(id), colid: a.colid, targetcolid: place.colid }).select('username targetusername name').lean(); if (!link) throw fail('This user is no longer linked to the institution. Refresh the page.', 404);
  const [source, target] = await Promise.all([LU.account(a.colid, link.username), LU.account(place.colid, link.targetusername)]), no = why(a, source, target); if (no) throw fail(no, 400, { user: no });
  if (key(target.role) === key(role) && (!source || key(source.role) === key(role))) throw fail(`${source?.name || link.name || link.username} already has the role ${role}`, 400, { role: 'The user already has this role' });
  const made = privileged(role) ? { role } : await (async () => { const s = await S.spellings(place.colid); return s.listed.has(key(role)) ? { role: s.names.get(key(role))[0] } : S.copyRole(a.colid, place.colid, role, a.email); })();
  // Both logins change, or none. The old role is part of the filter so that a change made meanwhile is not overwritten.
  const change = async (u, next) => { const r = await User.updateOne({ _id: u._id, role: u.role }, { $set: { role: next } }); if (!r.matchedCount) throw fail('The role was changed somewhere else. Refresh the page.', 409); };
  await change(target, made.role);
  try { if (source) await change(source, role); await LU.roleChanged(place.colid, target.email, made.role); if (source) await LU.roleChanged(a.colid, source.email, role); }
  catch (e) { await User.updateOne({ _id: target._id, role: made.role }, { $set: { role: target.role } }); await LU.roleChanged(place.colid, target.email, target.role).catch(() => {}); if (source) { await User.updateOne({ _id: source._id, role }, { $set: { role: source.role } }); await LU.roleChanged(a.colid, source.email, source.role).catch(() => {}); } throw e; }
  const name = text(source?.name || link.name || target.name); await Log.create({ colid: a.colid, name, username: link.username, oldrole: text(source?.role), targetcolid: place.colid, targetinstitution: place.name, targetusername: link.targetusername, targetoldrole: text(target.role), role, user: a.email }).catch(e => console.error('User allocation history', e));
  return { message: `${name || link.username} is now ${role}${source ? ' in this institution and' : ''} in ${place.name}`, created: !!made.created };
}
router.post('/users/assign', run(async (req, a) => assign(a, await placeOf(a, req.body?.colid), req.body?.id, req.body?.role, await roleNames(a))));
// The menu access of the chosen role. Only somebody who may also open Role allocation can change it.
const roleOf = async (a, v) => { const name = S.clean(v), role = (await roleNames(a)).find(r => key(r) === key(name)); if (!role) throw fail('Select a role from the list', 400, { role: 'Select a role from the list' }); return role; };
router.get('/users/access', run(async (req, a) => {
  const role = await roleOf(a, req.query.role); if (privileged(role)) return { role, full: true, editable: false, rules: [], institutions: [], users: 0 };
  const names = (await S.spellings(a.colid)).names.get(key(role)) || [role], [rules, users, institutions, editable] = await Promise.all([Menu.find({ colid: a.colid, role: { $in: names } }).select('menugroup groupname title path access displaytitle groupdisplaytitle order grouporder').sort({ updatedAt: 1 }).lean(), User.countDocuments({ colid: a.colid, role: { $in: names } }), linkedOf(a), canOpen(a, [SELF])]);
  return { role, full: false, editable, users, institutions: institutions.map(({ colid, name }) => ({ colid, name })), rules: rules.map(r => ({ ...r, _id: String(r._id), role })) };
}));
router.post('/users/access/save', page('allocation'), run(async (req, a) => {
  const role = await roleOf(a, req.body?.role), list = Array.isArray(req.body?.pages) ? req.body.pages : []; if (!list.length) throw fail('There are no changes to save');
  const { value, errors } = S.cleanRule({ pages: list, roles: [role], access: 'Allow' }); stop(errors); const want = new Map(); for (const p of list) { const path = text(p.path); if (!['Allow', 'Deny'].includes(p.access)) throw fail('Choose Allow or Deny for each page'); if (want.has(path)) throw fail('A page is in the list twice'); want.set(path, p.access); }
  const pages = value.pages.map(p => ({ ...p, access: want.get(p.path) })), off = pages.filter(p => p.access === 'Deny').map(p => p.path); if (ownLoss(a, [role], off) || ownLoss(a, [role], off.includes(ASSIGN) ? [SELF] : [])) throw fail('You would lose this page yourself. Keep Role allocation and User Allocation for your own role.');
  const own = await S.spellings(a.colid); await S.ensureRoles(a.colid, [role], 'Added in User Allocation', own); await S.writeAccess(a.colid, role, pages, a.email, own);
  const linked = req.body.everywhere === true ? await linkedOf(a) : [];
  // A role that is new in a linked institution gets all its pages, not only the ones changed now.
  for (const p of linked) { let s = await S.spellings(p.colid); if (!s.listed.has(key(role))) { await S.copyRole(a.colid, p.colid, role, a.email); s = await S.spellings(p.colid); } await S.writeAccess(p.colid, role, pages, a.email, s); }
  const n = pages.length - off.length; return { message: `Access of ${role} saved: ${n} added, ${off.length} removed${linked.length ? `, also in ${plural(linked.length, 'linked institution')}` : ''}` };
}));
router.get('/users/history', run(async (req, a) => ({ rows: (await Log.find({ colid: a.colid }).sort({ createdAt: -1 }).limit(2000).lean()).map(r => ({ ...r, _id: String(r._id) })) })));
async function checkUsers(raw, a) {
  const list = rowsOf(raw), places = await linkedOf(a), roles = await roleNames(a), cache = new Map(), seen = new Map(), out = [];
  for (const r of list) {
    const username = key(r.username), inst = text(r.institution), named = places.filter(p => key(p.name) === key(inst) || String(p.colid) === inst), place = named[0], role = roles.find(x => key(x) === key(S.clean(r.role))); let error = '', row = null;
    if (/^sample/i.test(username)) error = 'This is the sample row. Replace it with your own data.'; else if (!username) error = 'Enter the username'; else if (!place) error = inst ? 'This institution is not in Linked institutions' : 'Enter the institution'; else if (named.length > 1) error = 'Two linked institutions have this name. Enter the colid instead.'; else if (!role) error = text(r.role) ? 'This role is not in the list' : 'Enter the role';
    if (!error) { if (!cache.has(place.colid)) cache.set(place.colid, await linkRows(a, place.colid)); row = cache.get(place.colid).find(x => x.username === username); error = !row ? `This username is not linked to ${place.name}` : row.locked || (key(row.targetrole) === key(role) && (!row.here || key(row.role) === key(role)) ? 'The user already has this role' : ''); }
    // The role of the original user changes too, so one username can get only one role in a file.
    if (!error) { const old = seen.get(username); if (old && key(old.role) !== key(role)) error = `Row ${old.n} gives this user another role`; else if (old?.places.has(place.colid)) error = `Same as row ${old.n}`; else if (old) old.places.add(place.colid); else seen.set(username, { n: r.rowNumber, role, places: new Set([place.colid]) }); }
    out.push({ rowNumber: r.rowNumber, id: row?.id, colid: place?.colid, name: row?.name || '', username, institution: place?.name || inst, oldrole: row?.targetrole || '', role: role || text(r.role), error });
  }
  return { rows: out, places, roles };
}
router.post('/users/upload/check', run(async (req, a) => ({ rows: (await checkUsers(req.body?.rows, a)).rows })));
router.post('/users/upload', run(async (req, a) => {
  const { rows, places, roles } = await checkUsers(req.body?.rows, a), results = [];
  for (const r of rows) { let error = r.error; if (!error) try { await assign(a, places.find(p => p.colid === r.colid), r.id, r.role, roles); } catch (e) { if (!e.status) console.error(e); error = e.status ? e.message : 'Could not be saved. Try again.'; } results.push({ rowNumber: r.rowNumber, username: r.username || '-', institution: r.institution, role: r.role, status: error ? 'Failed' : 'Saved', error }); }
  return { results };
}));
module.exports = router;
