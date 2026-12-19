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
const studentFields = ['institution', 'regno', 'program', 'programcode', 'admissionyear', 'academicyear', 'regulation', 'semester', 'section', 'gender', 'rollno', 'abcid'];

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
    for (const [field, label] of [['regno', 'enrollment number'], ['programcode', 'program'], ['admissionyear', 'admission year'], ['semester', 'semester']]) if (!doc[field]) throw Error(`Enter the ${label}`);
    doc.section = doc.section || 'A';
    doc.department = doc.department || doc.program || 'NA';
  } else {
    if (!doc.department) throw Error('Enter the department');
    Object.assign(doc, { regno: 'NA', semester: 'NA', section: 'NA', programcode: 'NA', admissionyear: 'NA' });
  }
  return { ...doc, role: student ? 'Student' : role, colid: actor.colid, status: 1, user: actor.email };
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

module.exports = { listFields, groupOf, summarise, newUser, isStudent, appControlled, reserved, studentScopes, studentMenuChanges };
