// Pure helpers for the User management dashboard (controllers/manageAllUsers.js, /umd/* routes).
const text = v => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());
const key = v => text(v).toLowerCase();
const isStudent = role => /^student$/i.test(text(role));
const fullAccess = role => /^(all|sysadmin)$/i.test(text(role));
const appControlled = fullAccess;
// Built-in roles: never created or renamed from the role list.
const reserved = role => /^(student|all|sysadmin)$/i.test(text(role));

const listFields = 'name email phone role department designation regno program programcode semester section academicyear admissionyear status';

// Group label for a user: department for staff, program for students; 'Unassigned' otherwise.
const groupOf = (role, department, program) => {
  const d = text(department), p = text(program);
  const pick = isStudent(role) ? p || d : d || p;
  return pick && pick !== 'NA' ? pick : 'Unassigned';
};

// Merge role master, user counts and menu access counts into one card per role (case-insensitive).
function summarise(master, users, access, scopes = []) {
  const roles = new Map();
  const ensure = name => {
    const k = key(name);
    if (!k) return null;
    if (!roles.has(k)) roles.set(k, { name: text(name), description: '', inmaster: false, users: 0, groups: {}, pages: 0, menugroups: 0, fullaccess: fullAccess(name) });
    return roles.get(k);
  };
  for (const r of master) { const role = ensure(r.name); if (role) Object.assign(role, { name: text(r.name), description: r.description || '', inmaster: true, _id: r._id }); }
  if (users.some(u => isStudent(u._id.role))) ensure('Student');
  for (const u of users) {
    const role = ensure(u._id.role); if (!role) continue;
    role.users += u.n;
    const g = groupOf(u._id.role, u._id.department, u._id.program);
    role.groups[g] = (role.groups[g] || 0) + u.n;
  }
  for (const m of access) { if (isStudent(m._id.role)) continue; const role = ensure(m._id.role); if (!role) continue; role.pages += m.pages; role.menugroups++; }
  const student = roles.get('student');
  if (student) { student.studentmenus = scopes.length; student.pages = scopes.reduce((s, x) => s + x.pages, 0); student.menugroups = 0; }
  return [...roles.values()]
    .map(r => ({ ...r, groups: Object.entries(r.groups).map(([group, count]) => ({ group, count })).sort((x, y) => y.count - x.count || x.group.localeCompare(y.group)) }))
    .sort((x, y) => y.users - x.users || x.name.localeCompare(y.name));
}

const staffFields = ['institution', 'department', 'designation', 'gender'];
const studentFields = ['institution', 'regno', 'program', 'programcode', 'admissionyear', 'academicyear', 'regulation', 'semester', 'section', 'gender', 'category', 'quota', 'rollno', 'abcid'];

// Build a safe user document; role and colid come from the server, never from the draft.
function newUser(role, draft = {}, actor) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw Error('Enter the user details');
  const value = field => { const v = draft[field]; if (v != null && typeof v !== 'string') throw Error(`Invalid ${field}`); const t = text(v); if (t.length > (field === 'password' ? 256 : 300)) throw Error(`${field} is too long`); return t; };
  const doc = { name: value('name'), email: value('email').toLowerCase(), phone: value('phone'), password: typeof draft.password === 'string' ? draft.password : '' };
  if (!doc.name) throw Error('Enter the name');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(doc.email)) throw Error('Enter a valid email');
  if (!/^[0-9+\-\s]{6,20}$/.test(doc.phone)) throw Error('Enter a valid phone number');
  if (doc.password.length < 6 || doc.password.length > 256) throw Error('Password must be at least 6 characters');
  const student = isStudent(role);
  for (const field of student ? studentFields : staffFields) { const v = value(field); if (v) doc[field] = v; }
  if (student) {
    for (const [field, label] of [['regno', 'enrollment number'], ['programcode', 'program'], ['admissionyear', 'admission year'], ['semester', 'semester'], ['section', 'section']]) if (!doc[field]) throw Error(`Enter the ${label}`);
    doc.department = doc.department || doc.program || 'NA';
  } else {
    if (!doc.department) throw Error('Enter the department');
    Object.assign(doc, { regno: 'NA', semester: 'NA', section: 'NA', programcode: 'NA', admissionyear: 'NA' });
  }
  return { ...doc, role: student ? 'Student' : role, colid: actor.colid, status: 1, user: actor.email };
}

const { check: checkMasters, FIELDS: MASTER_FIELDS } = require('./studentMasters');
// Student Excel upload: every row is checked the same way as Add user. quotas = names from the quota master.
const uploadFields = ['name', 'email', 'phone', 'password', ...studentFields], lower = v => String(v ?? '').trim().toLowerCase();
function checkStudents(input, quotas, taken, actor, masters) {
  if (!Array.isArray(input) || !input.length || input.some(r => !r || typeof r !== 'object' || Array.isArray(r))) throw Error('There are no rows to upload');
  if (input.length > 500) throw Error('Upload at most 500 rows at a time');
  const known = new Map(quotas.map(q => [lower(q), q])), seen = { email: new Set(), regno: new Set() };
  return input.map((r, i) => {
    const row = { rowNumber: Number(r.rowNumber) || i + 2, ...Object.fromEntries(uploadFields.map(f => [f, ['string', 'number'].includes(typeof r[f]) ? String(r[f]).trim() : ''])) };
    try {
      if (/^sample\d+@example\.com$/i.test(row.email)) throw Error('This is the sample row. Replace it with your own data.');
      if (masters) { const c = checkMasters(row, masters); Object.assign(row, Object.fromEntries(MASTER_FIELDS.map(f => [f, c.value[f]]))); const wrong = Object.values(c.errors); if (wrong.length) throw Error(wrong.join('. ')); }
      row.data = newUser('Student', Object.fromEntries(uploadFields.map(f => [f, row[f]])), actor);
      if (row.quota) { const q = known.get(lower(row.quota)); if (!q) { row.newquota = row.quota; throw Error(`Quota "${row.quota}" is not in the list. Add it or choose another.`); } row.quota = row.data.quota = q; }
      for (const [f, label] of [['email', 'email'], ['regno', 'enrollment number']]) { const k = lower(row[f]); if (seen[f].has(k)) throw Error(`This ${label} is repeated in the file`); seen[f].add(k); if (taken[f].has(k)) throw Error(`A user with this ${label} already exists`); }
    } catch (e) { row.error = e.message; delete row.data; }
    delete row.password; return row;
  });
}

// Distinct academic year + program pairs for the Student menu, newest year first.
function studentScopes(rows) {
  const map = new Map();
  for (const r of rows) {
    const academicyear = text(r.academicyear), programcode = text(r.programcode);
    if (!academicyear || !programcode || programcode === 'NA') continue;
    const k = academicyear + '|' + programcode;
    if (!map.has(k) || (!map.get(k).program && text(r.program))) map.set(k, { academicyear, programcode, program: text(r.program) });
  }
  const list = [...map.values()].map(r => ({ ...r, program: r.program || r.programcode })).sort((x, y) => y.academicyear.localeCompare(x.academicyear) || x.program.localeCompare(y.program));
  return { years: [...new Set(list.map(r => r.academicyear))], programs: list };
}

// Validate the add/remove lists sent by the Student access popup.
function studentMenuChanges(body = {}) {
  const add = Array.isArray(body.add) ? body.add : [], remove = Array.isArray(body.remove) ? body.remove : [];
  if (!add.length && !remove.length) throw Error('No changes to save');
  if (add.length + remove.length > 2000) throw Error('Too many changes at once');
  const validPath = p => typeof p === 'string' && /^\/(?!\/)[^\s\\]{0,300}$/.test(p.trim());
  const seen = new Set();
  const cleanAdd = add.map((item, index) => {
    if (!item || !validPath(item.path) || !text(item.title) || !text(item.menugroup) || seen.has(item.path)) throw Error('Menu pages must be valid and unique');
    seen.add(item.path);
    return { path: item.path.trim(), title: text(item.title).slice(0, 300), menugroup: text(item.menugroup).slice(0, 200), order: Number.isFinite(Number(item.order)) ? Number(item.order) : index };
  });
  for (const p of remove) if (!validPath(p) || seen.has(p)) throw Error('Menu pages must be valid and unique');
  return { add: cleanAdd, remove: [...new Set(remove.map(p => p.trim()))] };
}


/* ---------- user search, details and edit ---------- */
// Never shown or changed from the dashboard: secrets, device tokens and system bookkeeping.
const HIDDEN = new Set(['_id', '__v', 'password', 'authenticatorsecret', 'authenticator', 'authenticatordate', 'authenticatorsetupdate', 'expotoken', 'expopushtoken', 'customFields', 'colid', 'emailkey', 'passwordviewkey']);
const READONLY = new Set(['lastlogin', 'user', 'addedby', 'createdAt', 'updatedAt', 'scholarshipapplicationrevision', 'feecategorytransferrevision', 'enrollmentprofilerevision', 'crmleadid', 'education']);
const searchFields = 'name email phone role regno program programcode department designation photo status';
const escape = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function searchFilter(colid, q) {
  const query = text(q);
  if (query.length < 2) throw Error('Type at least 2 characters');
  if (query.length > 100) throw Error('Search text is too long');
  const digits = query.replace(/\D/g, '');
  const or = [{ name: new RegExp(escape(query), 'i') }, { email: new RegExp(escape(query), 'i') }];
  if (digits.length >= 3) or.push({ phone: new RegExp(digits.split('').join('[\\s+\\-]*')) });
  else or.push({ phone: new RegExp(escape(query)) });
  return { colid, $or: or };
}

// Full user for the detail view, without secrets. Extra fields (e.g. education fields created at admission) are kept.
function publicUser(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc || {})) if (!HIDDEN.has(k)) out[k] = v;
  out._id = String(doc._id);
  return out;
}

// Validate an edit. schemaPaths: { field: 'String' | 'Number' | 'Date' | 'Boolean' }. Returns { set, extra }.
function userChanges(current, changes, schemaPaths, actor, knownRole) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) throw Error('Nothing to save');
  const keys = Object.keys(changes);
  if (!keys.length) throw Error('Nothing to save');
  if (keys.length > 200) throw Error('Too many changes');
  const actorFull = fullAccess(actor.role), self = key(current.email) === key(actor.email);
  if (fullAccess(current.role) && !actorFull) throw Error(`Only All or Sysadmin users can edit a ${current.role} user`);
  const set = {}, extra = {};
  for (const field of keys) {
    if (HIDDEN.has(field) && field !== 'password') throw Error(`${field} cannot be changed here`);
    if (READONLY.has(field)) throw Error(`${field} cannot be changed here`);
    if (!/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(field)) throw Error(`Invalid field ${field}`);
    let v = changes[field];
    const type = schemaPaths[field];
    if (field === 'password') {
      if (typeof v !== 'string' || v.length < 6 || v.length > 256) throw Error('Password must be at least 6 characters');
      set.password = v; continue;
    }
    if (!type && !Object.prototype.hasOwnProperty.call(current, field)) throw Error(`Unknown field ${field}`);
    if (type === 'Number' || (!type && typeof current[field] === 'number')) {
      if (v === '' || v === null) v = null; else { v = Number(v); if (!Number.isFinite(v)) throw Error(`${field} must be a number`); }
    } else if (type === 'Date') {
      if (v === '' || v === null) v = null; else { const d = new Date(v); if (Number.isNaN(d.getTime())) throw Error(`${field} must be a date`); v = d; }
    } else if (type === 'Boolean') {
      v = v === true || v === 'true';
    } else {
      if (v != null && typeof v !== 'string' && typeof v !== 'number') throw Error(`Invalid ${field}`);
      v = text(v); if (v.length > 2000) throw Error(`${field} is too long`);
    }
    (type ? set : extra)[field] = v;
  }
  if ('name' in set && !set.name) throw Error('Enter the name');
  if ('email' in set) { set.email = String(set.email).toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(set.email)) throw Error('Enter a valid email'); }
  if ('phone' in set && !/^[0-9+\-\s]{6,20}$/.test(set.phone)) throw Error('Enter a valid phone number');
  if ('status' in set && ![0, 1].includes(set.status)) throw Error('Status must be Active or Inactive');
  if (self && 'status' in set && set.status !== 1) throw Error('You cannot deactivate your own account');
  if ('role' in set) {
    const role = text(set.role);
    if (self) throw Error('You cannot change your own role');
    if (isStudent(role) !== isStudent(current.role)) throw Error('A student cannot be changed to a staff role or back here');
    if (fullAccess(role) && !actorFull) throw Error(`Only All or Sysadmin users can give the ${role} role`);
    if (!isStudent(role) && !knownRole) throw Error('Select a role from the role list');
    set.role = isStudent(role) ? 'Student' : role;
  }
  for (const req of ['regno', 'programcode', 'admissionyear', 'semester', 'section', 'department']) if (req in set && !text(String(set[req] ?? ''))) throw Error(`${req} cannot be empty`);
  return { set, extra };
}

module.exports = { checkStudents, searchFields, searchFilter, publicUser, userChanges, HIDDEN, READONLY, listFields, groupOf, summarise, newUser, isStudent, appControlled, reserved, studentScopes, studentMenuChanges };
