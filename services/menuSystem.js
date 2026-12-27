// Rules of the Menu System pages: Employee entry new, Manage users, Role list, Password and Admission category change.
const rules = require('./onboardingRules'), { text, key } = rules;
const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;.]{2,}$/;
const PERSON = ['role', 'department', 'name', 'designation', 'address', 'city', 'pin', 'state', 'country', 'mobile', 'phone', 'email'];
// The same person in another institution: asha@x.in, asha47@x.in. Emails are unique in the whole system.
const numbered = email => { const at = key(email).lastIndexOf('@'); return Array.from({ length: 90 }, (_, i) => `${key(email).slice(0, at)}${i + 10}${key(email).slice(at)}`); };
// The present institution keeps the typed username. Every other one gets it with a random 2 digit number that is still free.
function suggest(email, places, taken, own, pick = require('node:crypto').randomInt) {
  const free = numbered(email).filter(e => !taken.has(e));
  return places.map(p => ({ ...p, email: p.colid === own ? key(email) : free.length ? free.splice(pick(free.length), 1)[0] : '' }));
}
function cleanPerson(input = {}, lists) {
  const { value, errors } = rules.cleanEmployee({ ...input, institution: 'x' }, { ...lists, institutions: ['x'] }); delete errors.institution; delete value.institution; return { value, errors };
}
// logins: [{ colid, email }] chosen by the user, one for each ticked institution.
function cleanLogins(raw, places, own, base) {
  const errors = {}, out = [], seen = new Map(), used = new Set();
  if (!Array.isArray(raw) || !raw.length) return { logins: [], errors: { institutions: 'Tick at least one institution' } };
  if (raw.length > 100) return { logins: [], errors: { institutions: 'Tick at most 100 institutions' } };
  for (const r of raw) {
    const p = places.find(x => x.colid === Number(r?.colid)), email = key(r?.email); if (!p) { errors.institutions = 'An institution is no longer linked. Refresh the page.'; continue; }
    if (used.has(p.colid)) continue; used.add(p.colid);
    if (!EMAIL.test(email) || email.length > 150) errors[`login.${p.colid}`] = 'Enter a valid email'; else if (p.colid === own && email !== key(base)) errors[`login.${p.colid}`] = 'Your own institution uses the email typed above'; else if (seen.has(email)) errors[`login.${p.colid}`] = `Same login as ${seen.get(email)}`; else seen.set(email, p.name);
    out.push({ ...p, email });
  }
  return { logins: out, errors };
}
const newPasswordError = p => (typeof p !== 'string' || !p ? 'Enter the new password' : p !== p.trim() ? 'Remove the space at the start or end' : p.length < 6 ? 'Use at least 6 characters' : p.length > 100 ? 'Use at most 100 characters' : '');
const activeOf = v => (/^(yes|y|1|active)$/i.test(text(v)) ? 1 : /^(no|n|0|inactive)$/i.test(text(v)) ? 0 : null);
// password and active are optional; only what is sent is changed.
function userChange(b = {}) {
  const set = {}, errors = {};
  if (b.password !== undefined && b.password !== '') { const e = newPasswordError(b.password); if (e) errors.password = e; else set.password = b.password; }
  if (b.active !== undefined && b.active !== '') { const a = activeOf(b.active); if (a === null) errors.active = 'Active must be Yes or No'; else set.status = a; }
  if (!Object.keys(set).length && !Object.keys(errors).length) errors.row = 'Nothing to change';
  return { set, errors };
}
function blocked(user, set, actor) {
  if (rules.privileged(user.role) && !rules.privileged(actor.role)) return 'Only a user with full access can change this account';
  if (String(user._id) === String(actor._id) && set.status === 0) return 'You cannot make your own account inactive';
  return '';
}
function ownPassword(b = {}, saved) {
  const errors = {}, next = b.next; if (typeof b.current !== 'string' || !b.current) errors.current = 'Enter your current password'; else if (b.current !== saved) errors.current = 'The current password is not correct';
  const bad = typeof next === 'string' && next.length > 0 && next.length < 8 ? 'Use at least 8 characters' : newPasswordError(next); if (bad) errors.next = bad; else if (!/\p{L}/u.test(next) || !/\d/.test(next)) errors.next = 'Use letters and at least one number'; else if (next === b.current) errors.next = 'Choose a password different from the current one';
  if (b.confirm !== next) errors.confirm = 'Both new passwords must be the same'; return errors;
}
module.exports = { PERSON, EMAIL, numbered, suggest, cleanPerson, cleanLogins, newPasswordError, activeOf, userChange, blocked, ownPassword };
