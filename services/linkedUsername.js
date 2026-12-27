// Rules shared by Employee entry new, Linked username mapping and its login page.
const { createHash, timingSafeEqual } = require('node:crypto'), Map1 = require('../Models/linkedusernameds'), User = require('../Models/user'), Linked = require('../Models/linkedinstitutionds'), InsDetails = require('../Models/insdetails');
const { seal, open } = require('./crm2PasswordVault'), { text, key } = require('./onboardingRules');
const fold = { locale: 'en', strength: 2 }, digest = v => createHash('sha256').update(String(v)).digest(), same = (a, b) => typeof a === 'string' && typeof b === 'string' && !!a && timingSafeEqual(digest(a), digest(b));
const account = (colid, email) => User.findOne({ colid, email: key(email) }).collation(fold).select('name email password role status colid').lean();
// The present institution and the ones in Linked institutions.
async function places(colid) {
  const [links, own] = await Promise.all([Linked.find({ colid }).sort({ institutionname: 1 }).lean(), InsDetails.findOne({ colid }).select('institutionname logolink').lean()]);
  const out = links.map(l => ({ colid: l.linkedcolid, name: text(l.institutionname), own: l.linkedcolid === colid })); if (!out.some(p => p.own)) out.unshift({ colid, name: text(own?.institutionname) || 'This institution', own: true });
  return Object.assign(out, { logo: text(own?.logolink) });
}
async function put({ colid, username, password, role, name, target, targetpassword, targetinstitution, addedby }) {
  await Map1.updateOne({ colid, username: key(username), targetcolid: target.colid }, { $set: { password: seal(password), role, name, targetusername: key(target.email), targetpassword: seal(targetpassword), targetrole: target.role, targetinstitution, addedby } }, { upsert: true });
}
// Keeps the mapping right when a password is changed in Manage users or Password.
async function passwordChanged(colid, email, password) {
  try { const e = key(email); await Promise.all([Map1.updateMany({ colid, username: e }, { $set: { password: seal(password) } }), Map1.updateMany({ targetcolid: colid, targetusername: e }, { $set: { targetpassword: seal(password) } })]); } catch (x) { console.error('Linked username mapping', x); }
}
// Keeps the role shown in the mapping right when the role of a login changes.
const roleChanged = (colid, email, role) => { const e = key(email); return Promise.all([Map1.updateMany({ colid, username: e }, { $set: { role } }), Map1.updateMany({ targetcolid: colid, targetusername: e }, { $set: { targetrole: role } })]); };
// When the username has an account in its institution, that account decides the password. Otherwise the mapping does.
const sourceOk = (user, row, password) => (user ? same(user.password, password) : !!row && same(open(row.password), password));
function stateOf(row, target, linked) {
  if (!linked) return 'Institution not linked'; if (!target) return 'Login not found'; if (target.status === 0) return 'Not active';
  return same(open(row.targetpassword), target.password) ? 'Ready' : 'Password changed';
}
// Only wrong attempts are counted, for 15 minutes.
function limiter(max) {
  const m = new Map(); const clean = now => { for (const [k, v] of m) if (v.until <= now) m.delete(k); };
  return { blocked: k => { clean(Date.now()); return (m.get(k)?.n || 0) >= max; }, fail: k => { const o = m.get(k) || { n: 0, until: Date.now() + 900000 }; o.n++; if (m.size < 20000 || m.has(k)) m.set(k, o); }, clear: k => m.delete(k) };
}
module.exports = { Map1, account, places, put, passwordChanged, roleChanged, sourceOk, stateOf, limiter, same, seal, open };
