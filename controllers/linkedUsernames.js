// /api/v2/linked-usernames. Public: the institutions of a login link and the login itself. The rest needs the mapping page.
const router = require('express').Router(), mongoose = require('mongoose'), Menu = require('./menuSystem'), User = require('../Models/user');
const L = require('../services/linkedUsername'), { EMAIL } = require('../services/menuSystem'), { text, key } = require('../services/onboardingRules'), { Map1 } = L;
const fail = (message, status = 400, errors) => Object.assign(Error(message), { status, errors });
const run = fn => async (req, res) => { try { res.set('Cache-Control', 'no-store'); const r = await fn(req, req.actor, res); if (r !== undefined) res.json(r); } catch (e) { if (!e.status) console.error('Linked usernames', e); res.status(e.status || 500).json({ message: e.status ? e.message : 'Something went wrong. Try again.', errors: e.errors }); } };
const idOf = v => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw fail('This login link is not complete. Ask your institution for the right link.'); return n; };

/* ---------- Login page ---------- */
router.get('/institutions', run(async req => { const p = await L.places(idOf(req.query.colid)); return { name: p.find(x => x.own).name, logo: /^https:\/\//i.test(p.logo) ? p.logo : '', institutions: p.map(({ colid, name, own }) => ({ colid, name, own })) }; }));
const perUser = L.limiter(8), perPlace = L.limiter(200);
router.post('/login', run(async (req, _, res) => {
  const b = req.body || {}, colid = idOf(b.colid), target = Number(b.targetcolid), username = typeof b.username === 'string' ? key(b.username) : '', password = b.password;
  if (!username || typeof password !== 'string' || !password || username.length > 200 || password.length > 256 || !Number.isSafeInteger(target)) throw fail('Enter the username and password, and select the institution');
  const who = `${colid}:${username}`; if (perUser.blocked(who) || perPlace.blocked(req.ip)) throw fail('Too many wrong attempts. Try again after 15 minutes.', 429);
  const [row, any, user, list] = await Promise.all([Map1.findOne({ colid, username, targetcolid: target }).lean(), Map1.findOne({ colid, username }).lean(), L.account(colid, username), L.places(colid)]);
  if (!any || !L.sourceOk(user, any, password)) { perUser.fail(who); perPlace.fail(req.ip); throw fail('The username or password is not correct', 401); } perUser.clear(who);
  if (user?.status === 0) throw fail('This username is not active. Contact your administrator.', 403);
  const place = list.find(p => p.colid === target); if (!row || !place) throw fail('Your username is not linked to this institution. Ask your administrator to add it in Linked username mapping.', 403);
  if (user && !L.same(L.open(row.password), password)) await L.passwordChanged(colid, username, password);
  const to = target === colid && row.targetusername === username ? user : await L.account(target, row.targetusername);
  if (!to) throw fail(`Your login in ${place.name} was not found. Contact your administrator.`, 403); if (to.status === 0) throw fail(`Your login in ${place.name} is not active. Contact your administrator.`, 403);
  if (to !== user && !L.same(L.open(row.targetpassword), to.password)) throw fail(`The password of your login in ${place.name} was changed. Ask your administrator to update it in Linked username mapping.`, 403);
  // From here it is the regular login of the target account: expiry, subscription, All-role password and authenticator.
  req.institutionLoginScope = { colid: target }; req.query = { email: to.email, password: to.password }; await require('./facapicontroller').loginapi(req, res);
}));

/* ---------- Linked username mapping ---------- */
router.use(Menu.guard, Menu.page('mapping'));
async function rowsFor(a) {
  const [rows, list] = await Promise.all([Map1.find({ colid: a.colid }).sort({ username: 1, targetinstitution: 1 }).limit(20000).lean(), L.places(a.colid)]);
  const emails = [...new Set(rows.flatMap(r => [r.username, r.targetusername]))], users = new Map((await User.find({ colid: { $in: list.map(p => p.colid) }, email: { $in: emails } }).collation({ locale: 'en', strength: 2 }).select('name email password role status colid').lean()).map(u => [`${u.colid}:${key(u.email)}`, u]));
  return { colid: a.colid, institutions: list.map(({ colid, name, own }) => ({ colid, name, own })), rows: rows.map(r => { const s = users.get(`${r.colid}:${r.username}`), t = users.get(`${r.targetcolid}:${r.targetusername}`), p = list.find(x => x.colid === r.targetcolid); return { _id: String(r._id), name: s?.name || r.name || t?.name || '', username: r.username, role: s?.role || r.role || '', colid: r.colid, targetinstitution: p?.name || r.targetinstitution || '', targetcolid: r.targetcolid, targetusername: r.targetusername, targetrole: t?.role || r.targetrole || '', state: L.stateOf(r, t, p) }; }) };
}
router.get('/', run((req, a) => rowsFor(a)));
// Both passwords must be right, so nobody can link an account they do not hold the password of.
const wrong = L.limiter(20);
async function check(b, a, list) {
  const username = key(b?.username), targetusername = key(b?.targetusername), errors = {}, p = list.find(x => x.colid === Number(b?.targetcolid));
  for (const [k, v] of [['username', username], ['targetusername', targetusername]]) if (!v) errors[k] = 'Enter the username'; else if (!EMAIL.test(v)) errors[k] = 'Enter a valid username (email)'; else if (/@example\.com$/.test(v)) errors[k] = 'This is the sample row. Replace it with your own data.';
  for (const k of ['password', 'targetpassword']) if (typeof b?.[k] !== 'string' || !b[k]) errors[k] = 'Enter the password'; else if (b[k].length > 256) errors[k] = 'The password is too long'; if (!p) errors.targetcolid = 'Select an institution from the list';
  if (p?.colid === a.colid && !errors.targetusername && username !== targetusername) errors.targetusername = 'In your own institution the target must be the same username'; if (Object.keys(errors).length) return { errors };
  const who = String(a._id); if (wrong.blocked(who)) throw fail('Too many wrong passwords. Try again after 15 minutes.', 429);
  const [user, target, old] = await Promise.all([L.account(a.colid, username), L.account(p.colid, targetusername), Map1.findOne({ colid: a.colid, username }).lean()]);
  if (!user && !old) errors.username = 'No user with this username in your institution'; else if (!L.sourceOk(user, old, b.password)) { errors.password = 'The password is not correct'; wrong.fail(who); }
  if (!target) errors.targetusername = `No user with this username in ${p.name}`; else if (/^student$/i.test(target.role) !== /^student$/i.test(user?.role || old?.role || '')) errors.targetusername = 'A student and a staff login cannot be linked'; else if (!L.same(target.password, b.targetpassword)) { errors.targetpassword = 'The password is not correct'; wrong.fail(who); }
  return { errors, value: { colid: a.colid, username, password: b.password, role: user?.role || old?.role, name: user?.name || old?.name || target?.name, target: target && { ...target, colid: p.colid }, targetpassword: b.targetpassword, targetinstitution: p.name, addedby: a.email } };
}
router.post('/save', run(async (req, a) => {
  const b = req.body || {}, old = b.id ? mongoose.isValidObjectId(b.id) && typeof b.id === 'string' && await Map1.findOne({ _id: b.id, colid: a.colid }).lean() : null; if (b.id && !old) throw fail('This link was not found. Refresh the page.', 404);
  const { errors, value } = await check(b, a, await L.places(a.colid)), there = value && await Map1.findOne({ colid: a.colid, username: value.username, targetcolid: value.target?.colid }).lean();
  if (there && String(there._id) !== String(old?._id)) errors.targetcolid = `${value.username} is already linked to ${value.targetinstitution}`; if (Object.keys(errors).length) throw fail(Object.values(errors)[0], 400, errors);
  if (old && (old.username !== value.username || old.targetcolid !== value.target.colid)) await Map1.deleteOne({ _id: old._id, colid: a.colid }); await L.put(value); return { message: `${value.username} linked to ${value.targetinstitution}` };
}));
router.post('/delete', run(async (req, a) => { const ids = req.body?.ids; if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(i => typeof i === 'string' && mongoose.isValidObjectId(i))) throw fail('Select 1 to 1000 links'); const r = await Map1.deleteMany({ colid: a.colid, _id: { $in: ids } }); if (!r.deletedCount) throw fail('Nothing was found. Refresh the page.', 404); return { message: `${r.deletedCount} link${r.deletedCount === 1 ? '' : 's'} removed. The logins were not deleted.` }; }));
async function uploadRows(raw, a) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 500) throw fail('Upload 1 to 500 rows at a time'); const list = await L.places(a.colid), seen = new Map(), out = [];
  for (const [i, r] of raw.entries()) {
    const rowNumber = Number(r?.rowNumber) || i + 2, name = text(r?.targetinstitution), hits = list.filter(p => key(p.name) === key(name) || String(p.colid) === name), x = await check({ ...r, password: String(r?.password ?? ''), targetpassword: String(r?.targetpassword ?? ''), targetcolid: hits.length === 1 ? hits[0].colid : 0 }, a, list), e = x.errors;
    if (e.targetcolid) e.targetcolid = !name ? 'Target institution is required' : hits.length ? 'More than one institution has this name. Write its colid.' : `${name.slice(0, 80)} is not a linked institution`;
    const k = `${key(r?.username)}|${hits[0]?.colid}`; if (!Object.keys(e).length) { if (seen.has(k)) e.row = `Same username and institution as row ${seen.get(k)}`; else if (await Map1.exists({ colid: a.colid, username: x.value.username, targetcolid: x.value.target.colid })) e.row = 'Already linked. Edit it in the list.'; } if (!seen.has(k)) seen.set(k, rowNumber);
    const label = { password: 'Password: ', targetpassword: 'Target password: ', username: 'Username: ', targetusername: 'Target username: ' }; out.push({ rowNumber, username: key(r?.username), targetinstitution: name, targetusername: key(r?.targetusername), error: Object.entries(e).map(([f, m]) => `${label[f] || ''}${m}`).join('. '), value: x.value });
  } return out;
}
router.post('/upload/check', run(async (req, a) => ({ rows: (await uploadRows(req.body?.rows, a)).map(({ value, ...r }) => r) })));
router.post('/upload', run(async (req, a) => { const results = []; for (const { value, ...r } of await uploadRows(req.body?.rows, a)) { let error = r.error; if (!error) try { await L.put(value); } catch { error = 'Could not be saved. Try again.'; } results.push({ ...r, status: error ? 'Failed' : 'Saved', error }); } return { results }; }));
module.exports = router;
