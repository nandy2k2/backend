// Menu System pages, mounted at /api/v2/menu-system. colid and the user come from the login token.
const router = require('express').Router(), mongoose = require('mongoose'), jwt = require('jsonwebtoken'); require('./manageAllUsers');
const User = require('../Models/user'), Linked = require('../Models/linkedinstitutionds'), Menu = require('../Models/menuaccessds'), Role = mongoose.models.usermanagementrole;
const Department = require('../Models/academicmasterdepartmentds'), Designation = require('../Models/academicdesignationds'), InsDetails = require('../Models/insdetails');
const { canOpen } = require('../services/crm2PageAccess'), R = require('../services/onboardingRules'), S = require('../services/menuSystem'), { reserved } = require('../services/userManagementDashboard'), { text, key } = R;
const PAGE = { entry: '/menu-system/employee-entry', users: '/menu-system/manage-users', roles: '/menu-system/roles', quota: '/menu-system/admission-category-change', mapping: '/settings-linked-username-mapping', allocation: '/menu-system/role-allocation', assign: '/menu-system/user-allocation' }, LU = require('../services/linkedUsername');
const esc = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), exact = v => new RegExp(`^\\s*${esc(v)}\\s*$`, 'i'), STAFF = { role: { $not: /^student$/i } }, ACTIVE = { status: { $not: /^inactive$/i } };
const uniq = list => { const m = new Map(); for (const v of list) { const t = text(v); if (t && !/^na$/i.test(t) && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); };
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors }), stop = errors => { if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors); };
const oid = v => { if (typeof v !== 'string' || !mongoose.isValidObjectId(v)) throw fail('Invalid record'); return v; };
const rowsOf = v => { if (!Array.isArray(v) || !v.length) throw fail('There are no rows to upload'); if (v.length > 500) throw fail('Upload at most 500 rows at a time'); return v.map((r, i) => ({ ...(r && typeof r === 'object' ? r : {}), rowNumber: Number(r?.rowNumber) || i + 2 })); };
const run = fn => async (req, res) => { try { res.json(await fn(req, req.actor)); } catch (e) { if (!e.status) console.error('Menu System', e); res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
async function login(req, res, next) {
  try {
    let id; try { id = jwt.verify(text(req.get('authorization')).replace(/^Bearer\s+/i, ''), process.env.JWT_SECRET); if (id.purpose || !id.user || !Number(id.colid)) throw Error(); } catch { return res.status(401).json({ message: 'Please log in again' }); }
    const a = await require('../services/linkedInstitutionSession').actor(id).catch(() => null); if (!a) return res.status(401).json({ message: 'Please log in again' });
    req.actor = { ...a, colid: Number(a.colid) }; res.set('Cache-Control', 'no-store'); next();
  } catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
}
const page = name => async (req, res, next) => {
  try { if (/^student$/i.test(req.actor.role)) return res.status(403).json({ message: 'Staff login required' }); if (!await canOpen(req.actor, [PAGE[name]])) return res.status(403).json({ message: 'You do not have access to this page. Ask your administrator to allow it in Menu access.' }); next(); }
  catch (e) { console.error(e); res.status(500).json({ message: 'Something went wrong. Try again.' }); }
};
router.use(login);

/* ---------- Password: every user, only the own account ---------- */
const tries = new Map();
router.post('/password', run(async (req, a) => {
  const id = String(a._id), now = Date.now(); for (const [k, v] of tries) if (v.until <= now) tries.delete(k); const t = tries.get(id); if (t?.n >= 8) throw fail('Too many wrong attempts. Try again after 15 minutes.', 429);
  const me = await User.findById(a._id).select('password email colid').lean(), errors = S.ownPassword(req.body, me?.password); if (errors.current && req.body?.current) tries.set(id, { n: (t?.n || 0) + 1, until: t?.until || now + 900000 });
  stop(errors); const r = await User.updateOne({ _id: a._id, password: me.password }, { $set: { password: req.body.next } }); if (!r.matchedCount) throw fail('The password was changed somewhere else. Try again.', 409); await LU.passwordChanged(me.colid, me.email, req.body.next); tries.delete(id); return { message: 'Password changed. Use the new password the next time you log in.' };
}));

/* ---------- Employee entry new ---------- */
router.use('/entry', page('entry'));
async function roleNames(a) {
  const list = uniq([...(await Role.find({ colid: a.colid }).select('name').lean()).map(r => r.name), ...await User.distinct('role', { colid: a.colid, ...STAFF }), 'Admin', 'Faculty', 'HOD']);
  return list.filter(r => !/^student$/i.test(r) && (R.privileged(a.role) || !R.privileged(r))); // Only full access can give full access.
}
async function entryLists(a) {
  const { colid } = a, staff = { colid, ...STAFF }, [roles, dep, usedDep, des, usedDes, links, own] = await Promise.all([roleNames(a), Department.find({ colid, ...ACTIVE }).distinct('department'), User.distinct('department', staff), Designation.find({ colid, ...ACTIVE }).distinct('designation'), User.distinct('designation', staff), Linked.find({ colid }).sort({ institutionname: 1 }).lean(), InsDetails.findOne({ colid }).select('institutionname').lean()]);
  const places = links.map(l => ({ colid: l.linkedcolid, name: text(l.institutionname), description: text(l.description), own: l.linkedcolid === colid })); if (!places.some(p => p.own)) places.unshift({ colid, name: text(own?.institutionname) || 'This institution', description: '', own: true });
  return { roles, departments: uniq([...dep, ...usedDep]), designations: uniq([...des, ...usedDes]), institutions: places };
}
const takenOf = async emails => new Set((await User.find({ email: { $in: [...new Set(emails.map(key))] } }).collation({ locale: 'en', strength: 2 }).select('email').lean()).map(u => key(u.email)));
// Someone who already has this login, or one linked to it, in that institution is not added a second time.
async function already(email, places, own) {
  const [name, domain] = key(email).split('@'), ids = places.map(p => p.colid), mapped = await LU.Map1.find({ colid: own, username: key(email), targetcolid: { $in: ids } }).distinct('targetusername');
  const rows = await User.find({ colid: { $in: ids }, $or: [{ email: new RegExp(`^${esc(name.split('+')[0])}(\\+[^@]*)?@${esc(domain)}$`, 'i') }, { email: { $in: mapped } }] }).select('colid name email').lean();
  return new Map(rows.map(r => [Number(r.colid), r]));
}
const suggest = async (email, places, a) => S.suggest(email, places, await takenOf([email, ...S.numbered(email)]), a.colid);
router.get('/entry/options', run((req, a) => entryLists(a)));
router.post('/entry/logins', run(async (req, a) => {
  const email = key(req.body?.email), lists = await entryLists(a), want = new Set((Array.isArray(req.body?.colids) ? req.body.colids : []).map(Number)), places = lists.institutions.filter(p => want.has(p.colid)); if (!S.EMAIL.test(email) || !places.length) return { logins: [] };
  const [logins, there] = await Promise.all([suggest(email, places, a), already(email, places, a.colid)]); return { logins: logins.map(p => ({ ...p, exists: there.get(p.colid)?.email || '' })) };
}));
async function prepare(input, logins, lists, a) {
  const { value, errors } = S.cleanPerson(input, lists), L = S.cleanLogins(logins, lists.institutions, a.colid, value.email); Object.assign(errors, L.errors);
  if (!errors.email && L.logins.length) { const [used, there] = await Promise.all([takenOf(L.logins.map(l => l.email)), already(value.email, L.logins, a.colid)]); for (const l of L.logins) { const k = `login.${l.colid}`; if (errors[k]) continue; if (there.has(l.colid)) errors[k] = `${there.get(l.colid).name || 'This person'} already has a login in ${l.name}`; else if (used.has(l.email)) errors[k] = `${l.email} is already used by another account`; } }
  // The typed email is the username of the login page, so it must be free or belong to someone of the present institution.
  let source = null; if (!errors.email) { const u = await User.findOne({ email: key(value.email) }).collation({ locale: 'en', strength: 2 }).select('colid role name email password').lean(); if (u && Number(u.colid) !== a.colid) errors.email = 'This email is already used by an account in another institution'; else if (u && /^student$/i.test(u.role)) errors.email = 'This email belongs to a student'; else source = u; }
  return { value, errors, logins: L.logins, source };
}
// All logins are added, or none.
async function create(value, logins, password, a, source) {
  const docs = logins.map(l => ({ _id: new mongoose.Types.ObjectId(), regno: 'NA', semester: 'NA', section: 'NA', programcode: 'NA', admissionyear: 'NA', status: 1, user: a.email, addedby: a.email, ...R.employeeDoc({ ...value, institution: l.name }), colid: l.colid, email: l.email, password }));
  // Linked username mapping: the typed username opens every one of these logins. An account that was already there keeps its password.
  const from = { colid: a.colid, username: value.email, password: source?.password || password, role: source?.role || value.role, name: value.name, addedby: a.email }, own = logins.some(l => l.colid === a.colid), links = docs.map((d, i) => ({ ...from, target: d, targetpassword: password, targetinstitution: logins[i].name }));
  if (source && !own) links.push({ ...from, target: { ...source, colid: a.colid }, targetpassword: source.password, targetinstitution: value.present });
  try { await User.insertMany(docs); for (const l of links) await LU.put(l); } catch (e) { await LU.Map1.deleteMany({ colid: a.colid, username: key(value.email), targetusername: { $in: docs.map(d => key(d.email)) }, addedby: a.email }).catch(() => {}); await User.deleteMany({ _id: { $in: docs.map(d => d._id) }, addedby: a.email }); throw e.code === 11000 ? fail('One of these logins was just taken by someone else. Nothing was saved.', 409) : e; }
}
router.post('/entry/save', run(async (req, a) => {
  const b = req.body || {}, lists = await entryLists(a), { value, errors, logins, source } = await prepare(b, b.logins, lists, a), bad = R.passwordError(b.password); if (bad) errors.password = bad; stop(errors);
  await create({ ...value, present: lists.institutions.find(p => p.own).name }, logins, b.password.trim(), a, source); return { username: key(value.email), colid: a.colid, existing: !!source, message: `${value.name} added in ${logins.length} institution${logins.length === 1 ? '' : 's'}`, logins: logins.map(l => ({ institution: l.name, email: l.email })) };
}));
router.get('/entry/recent', run(async (req, a) => { const { institutions } = await entryLists(a), rows = await User.find({ colid: { $in: institutions.map(p => p.colid) }, addedby: exact(a.email), ...STAFF }).select('name email role department designation institution colid status').sort({ _id: -1 }).limit(100).lean(); return { rows }; }));
async function entryRows(raw, a) {
  const lists = await entryLists(a), out = [], seen = new Map();
  for (const r of rowsOf(raw)) {
    const names = text(r.institutions), wanted = /^all$/i.test(names) ? lists.institutions : names.split(/[;|\n]+/).map(text).filter(Boolean).map(n => lists.institutions.find(p => key(p.name) === key(n)) || n), wrong = wanted.filter(p => typeof p === 'string'), places = [...new Set(wanted.filter(p => typeof p !== 'string'))], email = key(r.email);
    const plan = places.length && S.EMAIL.test(email) ? await suggest(email, places, a) : places.map(p => ({ ...p, email })), x = await prepare(r, plan, lists, a);
    if (wrong.length) x.errors.institutions = `Not a linked institution: ${wrong.join(', ').slice(0, 120)}`; if (!x.errors.email && seen.has(email)) x.errors.email = `Same email as row ${seen.get(email)}`; if (S.EMAIL.test(email) && !seen.has(email)) seen.set(email, r.rowNumber);
    out.push({ rowNumber: r.rowNumber, ...x.value, institutions: places.map(p => p.name).join('; ') || names, error: [...new Set(Object.values(x.errors))].join('. '), value: { ...x.value, present: lists.institutions.find(p => p.own).name }, logins: x.logins, source: x.source });
  } return out;
}
router.post('/entry/upload/check', run(async (req, a) => ({ rows: (await entryRows(req.body?.rows, a)).map(({ value, logins, source, ...r }) => r) })));
router.post('/entry/upload', run(async (req, a) => {
  const results = []; for (const r of await entryRows(req.body?.rows, a)) {
    let error = r.error; const password = R.newPassword(); if (!error) try { await create(r.value, r.logins, password, a, r.source); } catch (e) { error = e.status ? e.message : 'Could not be saved. Try again.'; }
    if (error) results.push({ rowNumber: r.rowNumber, name: r.name, email: r.email, status: 'Failed', error }); else for (const l of r.logins) results.push({ rowNumber: r.rowNumber, name: r.name, institution: l.name, email: l.email, status: 'Saved', password });
  } return { results };
}));

/* ---------- Manage users. The saved password is never sent to the browser. ---------- */
router.use('/users', page('users'));
const usersOf = (colid, role) => ({ colid, role: exact(role) });
router.get('/users/roles', run(async (req, a) => { const m = new Map(); for (const r of await User.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: '$role', n: { $sum: 1 }, on: { $sum: { $cond: [{ $eq: ['$status', 1] }, 1, 0] } } } }])) { const name = text(r._id), k = key(name), o = m.get(k); if (!name) continue; if (o) { o.n += r.n; o.on += r.on; } else m.set(k, { role: name, n: r.n, on: r.on }); } return { roles: [...m.values()].sort((x, y) => x.role.localeCompare(y.role)) }; }));
router.get('/users', run(async (req, a) => {
  const role = text(req.query.role), q = text(req.query.search).slice(0, 100), n = Math.max(0, Math.min(100000, Math.floor(Number(req.query.page)) || 0)), size = req.query.all === 'yes' ? 20000 : 50; if (!role) throw fail('Select a role');
  const base = usersOf(a.colid, role), f = { ...base, ...(q ? { $or: ['name', 'email', 'regno', 'phone'].map(k => ({ [k]: new RegExp(esc(q), 'i') })) } : {}), ...(req.query.active === '1' ? { status: 1 } : req.query.active === '0' ? { status: { $ne: 1 } } : {}) };
  const [rows, count, total, on] = await Promise.all([User.find(f).select('name email regno department program status role').sort({ name: 1, _id: 1 }).skip(size === 50 ? n * 50 : 0).limit(size).lean(), User.countDocuments(f), User.countDocuments(base), User.countDocuments({ ...base, status: 1 })]);
  return { rows: rows.map(u => ({ _id: String(u._id), name: u.name, email: u.email, about: text(u.department) || text(u.program), active: u.status === 1, locked: S.blocked(u, {}, a), self: String(u._id) === String(a._id) })), count, total, on };
}));
router.post('/users/save', run(async (req, a) => {
  const list = req.body?.users; if (!Array.isArray(list) || !list.length || list.length > 200) throw fail('Change 1 to 200 users at a time'); const results = [];
  for (const b of list) { const u = await User.findOne({ _id: oid(b?.id), colid: a.colid }).select('name role email').lean(), { set, errors } = S.userChange(b), error = !u ? 'This user was not found. Refresh the page.' : Object.values(errors)[0] || S.blocked(u, set, a); if (!error) { await User.updateOne({ _id: u._id, colid: a.colid }, { $set: set }); if (set.password) await LU.passwordChanged(a.colid, u.email, set.password); } results.push({ id: b.id, name: u?.name, error, errors, active: set.status === undefined ? undefined : set.status === 1 }); }
  const bad = results.filter(r => r.error); if (list.length === 1 && bad.length) throw fail(bad[0].error, 400, bad[0].errors); return { message: `${results.length - bad.length} user${results.length - bad.length === 1 ? '' : 's'} saved${bad.length ? `, ${bad.length} not saved` : ''}`, results };
}));
async function userRows(raw, a) {
  const rows = rowsOf(raw), found = new Map((await User.find({ colid: a.colid, email: { $in: rows.map(r => key(r.email)) } }).collation({ locale: 'en', strength: 2 }).select('name email role').lean()).map(u => [key(u.email), u])), seen = new Map();
  return rows.map(r => { const email = key(r.email), u = found.get(email), { set, errors } = S.userChange({ password: text(r.password), active: text(r.active) }); let error = !email ? 'Email is required' : /@example\.com$/.test(email) ? 'This is the sample row. Replace it with your own data.' : !u ? 'No user with this email in your institution' : seen.has(email) ? `Same email as row ${seen.get(email)}` : Object.values(errors)[0] || S.blocked(u, set, a); seen.set(email, seen.get(email) || r.rowNumber); return { rowNumber: r.rowNumber, name: u?.name || '', email, active: text(r.active), password: r.password ? 'Will change' : '', error, id: u?._id, set }; });
}
router.post('/users/upload/check', run(async (req, a) => ({ rows: (await userRows(req.body?.rows, a)).map(({ id, set, ...r }) => r) })));
router.post('/users/upload', run(async (req, a) => { const results = []; for (const r of await userRows(req.body?.rows, a)) { if (!r.error) { await User.updateOne({ _id: r.id, colid: a.colid }, { $set: r.set }); if (r.set.password) await LU.passwordChanged(a.colid, r.email, r.set.password); } results.push({ rowNumber: r.rowNumber, name: r.name, email: r.email, status: r.error ? 'Failed' : 'Updated', error: r.error }); } return { results }; }));

/* ---------- Role list ---------- */
router.use('/roles', page('roles'));
const roleError = n => (!n ? 'Enter the role' : n.length > 100 ? 'Use at most 100 letters' : /[<>|]/.test(n) ? 'Do not use | < or >' : reserved(n) ? `${n} is a built-in role` : '');
async function roleRows(a) {
  const [rows, users, pages] = await Promise.all([Role.find({ colid: a.colid }).lean(), User.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: { $toLower: '$role' }, n: { $sum: 1 } } }]), Menu.aggregate([{ $match: { colid: a.colid } }, { $group: { _id: { $toLower: '$role' }, n: { $sum: { $cond: [{ $eq: ['$access', 'Allow'] }, 1, 0] } }, rules: { $sum: 1 } } }])]), U = new Map(users.map(u => [text(u._id), u.n])), P = new Map(pages.map(p => [text(p._id), p]));
  const out = rows.map(r => ({ _id: String(r._id), name: r.name, description: r.description || '', users: U.get(key(r.name)) || 0, pages: P.get(key(r.name))?.n || 0, used: U.has(key(r.name)) || P.has(key(r.name)), builtin: reserved(r.name) })).sort((x, y) => x.name.localeCompare(y.name)), have = new Set(out.map(r => key(r.name)));
  return { rows: out, missing: uniq(await User.distinct('role', { colid: a.colid })).filter(n => !have.has(key(n)) && !roleError(n)) };
}
router.get('/roles', run((req, a) => roleRows(a)));
router.post('/roles/save', run(async (req, a) => {
  const b = req.body || {}, name = text(b.name).replace(/\s+/g, ' '), description = text(b.description), errors = {}, e = roleError(name), old = b.id ? await Role.findOne({ _id: oid(b.id), colid: a.colid }).lean() : null; if (b.id && !old) throw fail('Role not found. Refresh the page.', 404);
  if (old && name !== old.name) { const r = (await roleRows(a)).rows.find(x => x._id === String(old._id)); if (r.used || r.builtin) errors.name = r.builtin ? 'A built-in role cannot be renamed' : 'This role is in use, so its name cannot be changed'; }
  if (!errors.name && e && !(old && old.name === name)) errors.name = e; if (!errors.name && await Role.exists({ colid: a.colid, name: exact(name), ...(old ? { _id: { $ne: old._id } } : {}) })) errors.name = `${name} is already in the list`; if (description.length > 500) errors.description = 'Use at most 500 letters'; stop(errors);
  if (old) await Role.updateOne({ _id: old._id }, { $set: { name, description } }); else await Role.create({ colid: a.colid, name, description }); return { message: `${name} saved` };
}));
router.post('/roles/delete', run(async (req, a) => { const ids = req.body?.ids; if (!Array.isArray(ids) || !ids.length || ids.length > 500) throw fail('Select 1 to 500 roles'); ids.forEach(oid); const rows = (await roleRows(a)).rows.filter(r => ids.includes(r._id)), busy = rows.filter(r => r.used || r.builtin); if (!rows.length) throw fail('Role not found. Refresh the page.', 404); if (busy.length) throw fail(`${busy.slice(0, 5).map(r => r.name).join(', ')} cannot be deleted. ${busy.length === 1 ? 'It is' : 'They are'} built-in or used by users or menu access.`, 409); await Role.deleteMany({ colid: a.colid, _id: { $in: rows.map(r => r._id) } }); return { message: `${rows.length} role${rows.length === 1 ? '' : 's'} deleted` }; }));
async function roleUpload(raw, a) { const have = new Set((await Role.find({ colid: a.colid }).select('name').lean()).map(r => key(r.name))), seen = new Map(); return rowsOf(raw).map(r => { const name = text(r.name).replace(/\s+/g, ' '), description = text(r.description); let error = /^sample/i.test(name) ? 'This is the sample row. Replace it with your own data.' : roleError(name) || (description.length > 500 ? 'Description is too long' : have.has(key(name)) ? 'This role is already in the list' : seen.has(key(name)) ? `Same as row ${seen.get(key(name))}` : ''); seen.set(key(name), seen.get(key(name)) || r.rowNumber); return { rowNumber: r.rowNumber, name, description, error }; }); }
router.post('/roles/upload/check', run(async (req, a) => ({ rows: await roleUpload(req.body?.rows, a) })));
router.post('/roles/upload', run(async (req, a) => { const results = []; for (const r of await roleUpload(req.body?.rows, a)) { let error = r.error; if (!error) try { await Role.create({ colid: a.colid, name: r.name, description: r.description }); } catch (e) { error = e.code === 11000 ? 'This role is already in the list' : 'Could not be saved. Try again.'; } results.push({ rowNumber: r.rowNumber, name: r.name || '-', status: error ? 'Failed' : 'Saved', error }); } return { results }; }));

/* ---------- Admission category change: the quota of a student ---------- */
router.use('/quota', page('quota'));
const Transfer = require('../services/feeCategoryTransfer'), Audit = require('../Models/feecategorytransferds'), LFS = require('../services/ledgerFromStructure'), Ledger = require('../Models/ledgerstud'), QuotaMaster = require('../Models/feeconfigurationnewds').Master, Fees = require('../Models/fees');
const STUDENT = { role: /^student$/i }, quotasOf = async colid => uniq([...(await QuotaMaster.find({ colid, kind: 'quotas', active: 'Yes' }).select('name').lean()).map(r => r.name), ...await Fees.distinct('quota', { colid })]).filter(n => !/^(all|any|none|both)$/i.test(n));
router.get('/quota/options', run(async (req, a) => {
  const [groups, quotas] = await Promise.all([User.aggregate([{ $match: { colid: a.colid, ...STUDENT } }, { $group: { _id: { y: '$academicyear', p: '$program', c: '$programcode', s: '$semester' }, n: { $sum: 1 } } }]), quotasOf(a.colid)]);
  return { groups: groups.map(g => ({ academicyear: text(g._id.y), program: text(g._id.p) || text(g._id.c), programcode: text(g._id.c), semester: text(g._id.s), n: g.n })).filter(g => g.academicyear && g.programcode && g.semester), quotas };
}));
router.get('/quota/students', run(async (req, a) => {
  const { academicyear, programcode, semester } = req.query; if (![academicyear, programcode, semester].every(text)) throw fail('Select the academic year, program and semester');
  const rows = await User.find({ colid: a.colid, ...STUDENT, academicyear: exact(academicyear), programcode: exact(programcode), semester: exact(semester) }).select('name regno email quota photo').sort({ name: 1, _id: 1 }).limit(5000).lean(); return { rows: rows.map(r => ({ ...r, _id: String(r._id) })) };
}));
// Fees of the student's own year, program and semester from the fee configuration, as they are for one quota.
async function feesAs(colid, s, quota) {
  const scope = { academicyear: text(s.academicyear), programcode: text(s.programcode), semester: text(s.semester) }, p = await LFS.plan(colid, { ...s, quota }, scope, { quota: true, gender: true });
  return { items: p.fees.map(f => ({ feegroup: text(f.feegroup), feeitem: text(f.feeeitem), quota: text(f.quota), amount: Number(f.amount) || 0 })), total: p.total, problem: p.conflicts.length ? LFS.conflictText(p.conflicts, { ...s, quota }) : '' };
}
router.get('/quota/student', run(async (req, a) => {
  const id = oid(req.query.id), u = await User.findOne({ _id: id, colid: a.colid, ...STUDENT }).lean(); if (!u) throw fail('Student not found', 404);
  let sum; try { sum = await Transfer.getSummary(a.colid, id); } catch (e) { throw fail(e.message); }
  const [fees, rows, log] = await Promise.all([feesAs(a.colid, u, u.quota), Ledger.find({ colid: a.colid, regno: u.regno }).select('academicyear semester feegroup feeitem type amount paid balance concession').lean(), Audit.find({ colid: a.colid, studentid: u._id }).select('oldquota quota actor createdAt').sort({ createdAt: -1 }).limit(20).lean()]);
  return { student: { ...sum.student, _id: id, email: u.email, phone: u.phone, gender: u.gender || '', photo: u.photo || '', status1: u.status1 || '' }, fees, totals: { amount: sum.summary.amount, paid: sum.summary.paid, balance: sum.summary.balance }, ledger: rows, log, fingerprint: sum.fingerprint };
}));
router.get('/quota/preview', run(async (req, a) => { const u = await User.findOne({ _id: oid(req.query.id), colid: a.colid, ...STUDENT }).lean(), quota = text(req.query.quota); if (!u) throw fail('Student not found', 404); if (!(await quotasOf(a.colid)).includes(quota)) throw fail('Choose the quota from the list'); return feesAs(a.colid, u, quota); }));
// Only the quota changes. The ledger is not touched; Fee category transfer keeps the same history.
async function change(a, id, quota, fingerprint, requestid) {
  try { const now = await Transfer.getSummary(a.colid, id), c = now.student; if (key(c.quota) === key(quota)) throw Error(`The quota is already ${c.quota}`); return await Transfer.apply({ colid: a.colid, actor: a.email, body: { requestid, studentid: String(id), category: c.category || '', quota, changefees: false, fingerprint: fingerprint || now.fingerprint } }); }
  catch (e) { throw e.status ? e : fail(/replica set|Transaction numbers/i.test(e.message) ? 'The database must be a replica set to save this' : e.message, 409); }
}
router.post('/quota/save', run(async (req, a) => {
  const b = req.body || {}, quota = text(b.quota), hit = (await quotasOf(a.colid)).find(q => key(q) === key(quota)); oid(b.id); if (!hit) throw fail('Choose the new quota from the list', 400, { quota: 'Choose the new quota from the list' }); if (typeof b.fingerprint !== 'string' || !b.fingerprint) throw fail('Load the student again');
  const r = await change(a, b.id, hit, b.fingerprint, text(b.requestid)); return { message: `Quota of ${r.student} changed from ${r.oldquota || 'none'} to ${r.quota}` };
}));
router.get('/quota/report', run(async (req, a) => { const rows = await Audit.find({ colid: a.colid }).select('student regno oldquota quota totalpaid actor createdAt').sort({ createdAt: -1 }).limit(5000).lean(); return { rows: rows.filter(r => key(r.oldquota) !== key(r.quota)).map(r => ({ ...r, _id: String(r._id) })) }; }));
async function quotaRows(raw, a) {
  const rows = rowsOf(raw), quotas = await quotasOf(a.colid), list = await User.find({ colid: a.colid, ...STUDENT, regno: { $in: rows.map(r => exact(r.regno)) } }).select('name regno quota').lean(), seen = new Map();
  return rows.map(r => { const regno = text(r.regno), k = key(regno), found = list.filter(u => key(u.regno) === k), quota = quotas.find(q => key(q) === key(r.quota)); const error = !k ? 'Reg no is required' : /^sample/i.test(k) ? 'This is the sample row. Replace it with your own data.' : !found.length ? 'No student with this reg no' : found.length > 1 ? 'More than one student has this reg no' : !text(r.quota) ? 'New quota is required' : !quota ? `Quota "${text(r.quota).slice(0, 60)}" is not in the list` : key(found[0].quota) === key(quota) ? `The quota is already ${quota}` : seen.has(k) ? `Same reg no as row ${seen.get(k)}` : ''; seen.set(k, seen.get(k) || r.rowNumber); return { rowNumber: r.rowNumber, regno, name: found[0]?.name || '', oldquota: found[0]?.quota || '', quota: quota || text(r.quota), error, id: found[0]?._id }; });
}
router.post('/quota/upload/check', run(async (req, a) => ({ rows: (await quotaRows(req.body?.rows, a)).map(({ id, ...r }) => r) })));
router.post('/quota/upload', run(async (req, a) => { const results = []; for (const { id, ...r } of await quotaRows(req.body?.rows, a)) { let error = r.error; if (!error) try { await change(a, id, r.quota, '', require('crypto').randomUUID()); } catch (e) { error = e.message; } results.push({ rowNumber: r.rowNumber, name: r.name || r.regno || '-', regno: r.regno, status: error ? 'Failed' : 'Updated', error }); } return { results }; }));
module.exports = Object.assign(router, { guard: login, page, roleNames });
