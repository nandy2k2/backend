const test = require('node:test'), assert = require('node:assert/strict');
const umd = require('../services/userManagementDashboard');

const types = { name: 'String', email: 'String', phone: 'String', role: 'String', status: 'Number', birthdate: 'Date', obtain: 'Number', department: 'String', regno: 'String', city: 'String', password: 'String' };
const admin = { email: 'admin@x.com', role: 'Admin', colid: 30 }, sys = { email: 's@x.com', role: 'Sysadmin', colid: 30 };
const staff = { _id: 'u1', email: 'ravi@x.com', name: 'Ravi', role: 'Faculty', status: 1, department: 'CS', graduationinstitution: 'Fergusson' };

test('search matches name, email and phone with spaces or dashes in the stored number', () => {
  const f = umd.searchFilter(30, '98765 43210');
  assert.equal(f.colid, 30);
  const phone = f.$or.find(c => c.phone).phone;
  assert.ok(phone.test('+91 98765-43210')); assert.ok(phone.test('9876543210'));
  assert.ok(umd.searchFilter(30, 'ravi').$or[0].name.test('Ravi Kumar'));
  assert.throws(() => umd.searchFilter(30, 'r'), /at least 2/);
  assert.ok(umd.searchFilter(30, 'a.b(c').$or[1].email.test('xa.b(cx')); // special characters are escaped
});

test('details never include the password, secrets or device tokens', () => {
  const out = umd.publicUser({ _id: { toString: () => 'u1' }, name: 'Ravi', password: 'p', authenticatorsecret: 's', expotoken: 't', colid: 30, graduationmarks: 70 });
  assert.deepEqual(Object.keys(out).sort(), ['_id', 'graduationmarks', 'name']);
});

test('edits are typed and validated; only known or existing fields', () => {
  const { set, extra } = umd.userChanges(staff, { name: ' Ravi K ', email: 'RAVI.K@x.com', birthdate: '1990-04-02', obtain: '72', city: 'Pune', graduationinstitution: 'SPPU', password: 'Newpass1!' }, types, admin, true);
  assert.equal(set.name, 'Ravi K'); assert.equal(set.email, 'ravi.k@x.com'); assert.ok(set.birthdate instanceof Date); assert.equal(set.obtain, 72); assert.equal(set.password, 'Newpass1!');
  assert.deepEqual(extra, { graduationinstitution: 'SPPU' });
  assert.throws(() => umd.userChanges(staff, { madeup: 'x' }, types, admin, true), /Unknown field/);
  assert.throws(() => umd.userChanges(staff, { colid: 1 }, types, admin, true), /cannot be changed/);
  assert.throws(() => umd.userChanges(staff, { lastlogin: '2026' }, types, admin, true), /cannot be changed/);
  assert.throws(() => umd.userChanges(staff, { email: 'bad' }, types, admin, true), /valid email/);
  assert.throws(() => umd.userChanges(staff, { password: '123' }, types, admin, true), /at least 6/);
  assert.throws(() => umd.userChanges(staff, { department: '' }, types, admin, true), /cannot be empty/);
  assert.throws(() => umd.userChanges(staff, { obtain: 'abc' }, types, admin, true), /number/);
});

test('role and status rules protect built-in roles and the editor themself', () => {
  assert.equal(umd.userChanges(staff, { role: 'HOD' }, types, admin, true).set.role, 'HOD');
  assert.throws(() => umd.userChanges(staff, { role: 'Sysadmin' }, types, admin, true), /Only All or Sysadmin/);
  assert.equal(umd.userChanges(staff, { role: 'Sysadmin' }, types, sys, true).set.role, 'Sysadmin');
  assert.throws(() => umd.userChanges(staff, { role: 'Student' }, types, sys, true), /student cannot be changed/);
  assert.throws(() => umd.userChanges(staff, { role: 'Ghost' }, types, admin, false), /role list/);
  assert.throws(() => umd.userChanges({ ...staff, role: 'Sysadmin' }, { city: 'Pune' }, types, admin, true), /Only All or Sysadmin/);
  const me = { ...staff, email: 'admin@x.com', role: 'Admin' };
  assert.throws(() => umd.userChanges(me, { status: 0 }, types, admin, true), /your own account/);
  assert.throws(() => umd.userChanges(me, { role: 'HOD' }, types, admin, true), /your own role/);
  assert.throws(() => umd.userChanges(staff, {}, types, admin, true), /Nothing to save/);
});
