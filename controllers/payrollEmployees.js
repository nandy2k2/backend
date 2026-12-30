// Payroll dashboard 2 > Manage employees. The records are the users of the institution (every role except Student), saved in the user model.
// The routes are added to the payroll router, so the login and page check there apply here too.
const User = require('../Models/user'), Department = require('../Models/academicmasterdepartmentds'), Designation = require('../Models/academicdesignationds'), Institution = require('../Models/academicmasterinstitutionds'), InsDetails = require('../Models/insdetails');
const StaffBank = require('../Models/userbankaccountds'), { Person } = require('../Models/payrolltaxds'), mongoose = require('mongoose');
const E = require('../services/employeeRecord'), R = require('../services/payrollRules'), rules = require('../services/onboardingRules');
const { text, key } = R, ACTIVE = { status: { $not: /^inactive$/i } }, HIDDEN = '+bankaccountno +passportno +drivinglicenseno +electioncardno';

module.exports = (router, { run, fail, oid, checked, list, rowsOf, map, record, assignments, bankMap, saveBank, STAFF, exact }) => {
  const uniq = values => { const m = new Map(); for (const v of values) { const t = E.tidy(v); if (t && !m.has(key(t))) m.set(key(t), t); } return [...m.values()].sort((a, b) => a.localeCompare(b)); }, plural = n => `${n} employee${n === 1 ? '' : 's'}`;
  const setting = v => (['Yes', 'No'].includes(v) ? v : ''), isBlank = v => !/^(yes|no)$/i.test(text(v));
  // Lists come from the masters and from what other employees already have.
  async function lists(a) {
    const staff = { colid: a.colid, ...STAFF }, Role = mongoose.models.usermanagementrole, [dep, des, ins, own, roles, used, ...values] = await Promise.all([Department.find({ colid: a.colid, ...ACTIVE }).distinct('department'), Designation.find({ colid: a.colid, ...ACTIVE }).distinct('designation'), Institution.find({ colid: a.colid, ...ACTIVE }).distinct('institution'), InsDetails.distinct('institutionname', { colid: a.colid }), Role ? Role.distinct('name', { colid: a.colid }) : [], User.distinct('role', staff), ...E.LISTED.map(f => User.distinct(f, staff))]);
    const known = Object.fromEntries(E.LISTED.map((f, i) => [f, uniq([...(f === 'department' ? dep : f === 'designation' ? des : f === 'institution' ? [...ins, ...own] : []), ...values[i]])]));
    return { known, roles: uniq([...roles, ...used, 'Faculty', 'HOD', 'Admin']).filter(r => !/^student$/i.test(r) && (rules.privileged(a.role) || !rules.privileged(r))) };
  }
  const extras = async a => { const [banks, tax] = await Promise.all([StaffBank.find({ colid: a.colid, status: /^active$/i }).lean(), Person.find({ colid: a.colid }).lean()]); return { bank: bankMap(banks), tax: map(tax, p => p.empid) }; };
  const full = (u, x) => ({ id: String(u._id), role: text(u.role), active: Number(u.status) !== 0, ...E.fromUser(u, x.bank.get(key(u.email)), x.tax.get(key(u.email))) });

  router.get('/people', run(async (req, a) => {
    const [users, x, assigned, l, ins] = await Promise.all([User.find({ colid: a.colid, ...STAFF }).select(`name email regno phone department designation employeetype hrstatus role status joiningdate payrollapplicable isresigned isretired photo`).sort({ name: 1 }).lean(), extras(a), assignments(a), lists(a), InsDetails.findOne({ colid: a.colid }).select('institutionname address logolink').lean()]);
    return { groups: E.GROUPS, required: E.REQUIRED, ...l, institution: ins || {}, rows: users.filter(u => text(u.email)).map(u => ({ id: String(u._id), name: text(u.name), email: text(u.email), regno: E.tidy(u.regno), phone: E.tidy(u.phone), department: E.tidy(u.department), designation: E.tidy(u.designation), employeetype: E.tidy(u.employeetype), hrstatus: E.tidy(u.hrstatus), role: text(u.role), active: Number(u.status) !== 0, joined: u.joiningdate ? E.dateOf(new Date(u.joiningdate)) : '', applicable: isBlank(u.payrollapplicable) ? '' : E.applicable(u) ? 'Yes' : 'No', left: /^yes$/i.test(text(u.isresigned)) ? 'Resigned' : /^yes$/i.test(text(u.isretired)) ? 'Retired' : '', photo: /^https?:\/\//i.test(text(u.photo)) ? u.photo : '', bank: x.bank.has(key(u.email)), structure: (assigned.get(key(u.email)) || []).some(R.live) })) };
  }));
  router.get('/people/one', run(async (req, a) => { const u = await User.findOne({ _id: oid(req.query.id), colid: a.colid, ...STAFF }).select(HIDDEN).lean(); if (!u) throw fail('Employee not found', 404); return full(u, await extras(a)); }));
  router.post('/people/export', run(async (req, a) => {
    const ids = list(req.body.ids), [users, x] = await Promise.all([User.find({ colid: a.colid, _id: { $in: ids }, ...STAFF }).select(HIDDEN).sort({ name: 1 }).lean(), extras(a)]), field = Object.fromEntries(E.FIELDS.map(f => [f.header, f]));
    const show = (f, v) => (f.type === 'date' && v ? v.split('-').reverse().join('-') : v); await record(a, 'Employee list exported', plural(users.length)); return { headers: E.HEADERS, rows: users.map(u => { const v = full(u, x); return Object.fromEntries(E.HEADERS.map(h => [h, show(field[h], v[field[h].key]) || ''])); }) };
  }));

  /* ---------- checks shared by the form and the upload ---------- */
  async function saved(a, emails) {
    const [users, banks, tax, mails] = await Promise.all([User.find({ colid: a.colid }).select('name email regno role pan aadhar').lean(), StaffBank.find({ colid: a.colid, status: /^active$/i }).select('owneruser ownername accountnumber').lean(), Person.find({ colid: a.colid, uan: { $nin: ['', null] } }).select('empid employee uan').lean(), User.find({ email: { $in: emails.filter(Boolean) } }).collation({ locale: 'en', strength: 2 }).select('_id name email role colid').lean()]);
    const by = f => { const m = new Map(); for (const u of users) { const k = key(E.tidy(u[f])).replace(f === 'regno' ? /$^/ : /[\s-]/g, ''); if (k) m.set(k, [...(m.get(k) || []), u]); } return m; }; return { regno: by('regno'), pan: by('pan'), aadhar: by('aadhar'), mail: map(mails, u => key(u.email)), banks, tax };
  }
  function clashes(v, id, s, sameAccount) {
    const e = {}, other = (f, label) => { const o = v[f] && (s[f].get(key(v[f])) || []).find(u => String(u._id) !== id); if (o) e[f] = `${o.name || o.email} already has this ${label}`; }; other('regno', 'employee ID'); other('pan', 'PAN'); other('aadhar', 'Aadhaar number');
    const u = v.uan && s.tax.find(p => p.uan === v.uan && p.empid !== key(v.email)); if (u) e.uan = `${u.employee || u.empid} already has this UAN`; const b = !sameAccount && v.bankaccountno && s.banks.find(x => text(x.accountnumber) === v.bankaccountno && key(x.owneruser) !== key(v.email)); if (b) e.bankaccountno = `${b.ownername || b.owneruser} already has this account number`; return e;
  }
  const locked = (u, a) => rules.privileged(u.role) && !rules.privileged(a.role) && key(u.email) !== key(a.email);
  // The bank account is also kept where NEFT files read it, and UAN, PF number and PF choices where the PF and TDS working reads them.
  async function keepLinks(a, u, v, bank, partial, same) {
    if (bank) await saveBank(a, u, bank, same); const empid = key(u.email), old = await Person.findOne({ colid: a.colid, empid }).select('pan dob').lean(), set = {};
    if (v.uan || !partial) set.uan = v.uan; if (v.pfno || !partial) set.pfnumber = v.pfno.slice(0, 40); if (v.iseligibleforpf || !partial) set.pf = v.iseligibleforpf || 'Auto'; if (v.isepsapplicable || !partial) set.eps = v.isepsapplicable === 'No' ? 'No' : 'Auto';
    if (old?.pan && v.pan) set.pan = v.pan; if (old?.dob && v.dob) set.dob = v.dob;
    if (Object.keys(set).length && (old || v.uan || v.pfno || v.iseligibleforpf || v.isepsapplicable)) await Person.updateOne({ colid: a.colid, empid }, { $set: { ...set, user: a.email } }, { upsert: true });
  }
  const who = (u, v) => ({ email: text(u.email), employee: v.name || text(u.name), role: text(u.role), department: v.department || text(u.department) });
  async function create(a, v, role, password) { try { return await User.create({ programcode: 'NA', admissionyear: 'NA', semester: 'NA', section: 'NA', status: 1, colid: a.colid, user: a.email, addedby: a.email, ...E.toUser(v), email: v.email, role, password }); } catch (e) { if (e.code === 11000) throw fail('This email is already registered', 409, { errors: { email: 'This email is already registered' } }); throw e; } }

  router.post('/people/save', run(async (req, a) => {
    const l = await lists(a), r = E.clean(req.body.values, { today: R.today(), known: l.known }), v = r.value, id = req.body.id ? oid(req.body.id) : '', s = await saved(a, [v.email]), mine = s.mail.get(v.email); let u = null;
    if (id) { u = await User.findOne({ _id: id, colid: a.colid, ...STAFF }).select('name email role department').lean(); if (!u) throw fail('Employee not found', 404); if (locked(u, a)) throw fail('Only a user with full access can change this account', 403); if (key(u.email) !== v.email) r.errors.email = 'The email is the login, so it cannot be changed here'; }
    else if (mine && !r.errors.email) r.errors.email = Number(mine.colid) === Number(a.colid) ? `Already registered to ${mine.name} (${mine.role})` : 'This email is registered in another institution';
    r.errors = { ...clashes(v, id, s, req.body.confirmsame === true), ...r.errors };
    if (id) { checked(r); await User.updateOne({ _id: id, colid: a.colid }, { $set: E.toUser(v) }, { runValidators: true }); await keepLinks(a, who(u, v), v, r.bank, false, req.body.confirmsame === true); await record(a, 'Employee changed', v.name); return { id, message: `${v.name} saved` }; }
    const role = l.roles.find(x => key(x) === key(req.body.role)); if (!role) r.errors.role = 'Choose the role'; const own = text(req.body.password); if (own && rules.passwordError(own)) r.errors.password = rules.passwordError(own); checked(r);
    const password = own || rules.newPassword(), made = await create(a, v, role, password); await keepLinks(a, who(made, v), v, r.bank, false, req.body.confirmsame === true); await record(a, 'Employee added', v.name); return { id: String(made._id), message: `${v.name} added`, ...(own ? {} : { login: { email: v.email, password } }) };
  }));
  router.post('/people/applicable', run(async (req, a) => {
    const value = setting(req.body.value); if (!value) throw fail('Choose Yes or No'); let ids;
    // Everyone who already has a salary structure and is not marked yet.
    if (req.body.structured === true) { const assigned = await assignments(a); ids = (await User.find({ colid: a.colid, ...STAFF }).select('email payrollapplicable status excluded').lean()).filter(u => isBlank(u.payrollapplicable) && Number(u.status) !== 0 && !/^yes$/i.test(text(u.excluded)) && (assigned.get(key(u.email)) || []).some(R.live)).map(u => u._id); if (!ids.length) throw fail('Every employee with a salary structure is already marked'); } else ids = list(req.body.ids);
    const r = await User.updateMany({ colid: a.colid, _id: { $in: ids }, ...STAFF }, { $set: { payrollapplicable: value } }); if (!r.matchedCount) throw fail('Employee not found', 404); await record(a, `Applicable for payroll: ${value}`, plural(r.matchedCount)); return { message: `${plural(r.matchedCount)} marked ${value === 'Yes' ? 'applicable' : 'not applicable'} for payroll` };
  }));

  /* ---------- Excel upload: the same email updates the employee, a new email adds one ---------- */
  async function checkPeople(raw, a, body) {
    const l = await lists(a), rows = rowsOf(raw), emails = rows.map(r => key(r.email)), s = await saved(a, emails), seen = new Map(), role = l.roles.find(x => key(x) === key(body.role)), fallback = setting(body.applicable), own = text(body.password); if (own && rules.passwordError(own)) throw fail(rules.passwordError(own));
    return Object.assign(rows.map((row, i) => {
      const u = s.mail.get(emails[i]), here = u && Number(u.colid) === Number(a.colid), r = E.clean(row, { today: R.today(), known: l.known, partial: !!here }), v = r.value, e = { ...(here || !u ? clashes(v, here ? String(u._id) : '', s) : {}), ...r.errors };
      if (u && !here) e.email = 'This email is registered in another institution'; else if (here && /^student$/i.test(u.role)) e.email = `This email belongs to the student ${u.name}`; else if (here && locked(u, a)) e.email = 'Only a user with full access can change this account'; if (!u && !role) e.role = 'Choose the role for new employees';
      for (const [k, label] of [['email', 'email'], ['regno', 'employee ID'], ['pan', 'PAN'], ['aadhar', 'Aadhaar number'], ['uan', 'UAN'], ['bankaccountno', 'account number']]) if (v[k] && !e[k]) { const t = `${k}|${key(v[k])}`; if (seen.has(t)) e[k] = `Same ${label} as row ${seen.get(t)}`; else seen.set(t, row.rowNumber); }
      if (!v.payrollapplicable && !here) v.payrollapplicable = fallback;
      return { rowNumber: row.rowNumber, name: v.name || u?.name || '', email: v.email, regno: v.regno, phone: v.phone, department: v.department, designation: v.designation, payrollapplicable: v.payrollapplicable || (here ? 'As saved' : 'Not decided'), action: here ? 'Update' : 'Add', error: Object.values(e).join('. '), warning: r.warnings.join('. '), u: here ? u : null, value: { v, bank: r.bank } };
    }), { role, own });
  }
  async function savePeople(rows, a) {
    const out = []; let added = 0, changed = 0;
    for (const { u, value, ...r } of rows) {
      const line = { rowNumber: r.rowNumber, name: r.name, email: r.email, item: r.action }; if (r.error) { out.push({ ...line, status: 'Failed', error: r.error }); continue; } let person = u, password = '';
      try {
        if (u) await User.updateOne({ _id: u._id, colid: a.colid }, { $set: E.toUser(value.v, true) }, { runValidators: true }); else { password = rows.own || rules.newPassword(); person = await create(a, value.v, rows.role, password); }
      } catch (e) { if (!e.status && e.name !== 'ValidationError') console.error('Payroll employees', e); out.push({ ...line, status: 'Failed', error: e.status || e.name === 'ValidationError' ? e.message : 'Could not save this row' }); continue; }
      let note = ''; try { await keepLinks(a, who(person, value.v), value.v, value.bank, true); } catch (e) { if (!e.status) console.error('Payroll employees', e); note = `Saved, but the bank or PF details were not: ${e.status ? e.message : 'try again'}`; }
      if (u) changed++; else added++; out.push({ ...line, status: u ? 'Updated' : 'Saved', error: note, ...(password && !rows.own ? { password } : {}) });
    }
    if (added || changed) await record(a, 'Employees uploaded', `${added} added, ${changed} updated`); return out;
  }
  return { people: [checkPeople, savePeople] };
};
