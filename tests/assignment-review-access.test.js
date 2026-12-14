const { test, afterEach } = require('node:test'), assert = require('node:assert/strict'), jwt = require('jsonwebtoken');
const access = require('../utils/assignmentReviewAccess'), User = require('../Models/user'), linked = require('../services/linkedInstitutionSession');
const Exclusion = require('../Models/userPageExclusion'), Menu = require('../Models/menuaccessds'), additional = require('../services/additionalAccess');
const original = [User.findOne, linked.actor, Exclusion.exists, Menu.exists, additional.hasPage, process.env.JWT_SECRET];
afterEach(() => { [User.findOne, linked.actor, Exclusion.exists, Menu.exists, additional.hasPage, process.env.JWT_SECRET] = original; });
function setup(role = 'Faculty') {
  process.env.JWT_SECRET = 'test-secret'; linked.actor = async () => ({ _id: 'faculty', colid: 30 });
  User.findOne = q => { assert.equal(q.colid, 30); return { select() { return this; }, lean: async () => ({ _id: 'faculty', email: 'faculty@test', role, status: 1 }) }; };
  Exclusion.exists = async () => false; Menu.exists = async () => false; additional.hasPage = async () => false;
  const token = jwt.sign({ user: 'faculty@test' }, process.env.JWT_SECRET);
  return { body: { colid: 30 }, get: () => 'Bearer ' + token };
}
test('plagiarism authorization derives scope from login and rejects another requested institution', async () => {
  const req = setup(), actor = await access.actor(req); assert.equal(actor.colid, 30);
  await assert.rejects(() => access.actor({ ...req, body: { colid: 99 } }), /scope does not match/);
});
test('student and missing/invalid tokens cannot use the comparison corpus', async () => {
  const req = setup('Student'); await assert.rejects(() => access.actor(req), /Faculty or administrator/);
  await assert.rejects(() => access.actor({ body: {}, get: () => '' }), /Log in again/);
});
test('assignment owner or explicitly authorized admin only; exclusions remain effective', async () => {
  setup(); const actor = { _id: 'f', colid: 30, email: 'faculty@test', role: 'Faculty' };
  await access.authorize(actor, { facultyemail: 'FACULTY@test' });
  await assert.rejects(() => access.authorize(actor, { facultyemail: 'other@test' }), /assignment faculty/);
  Menu.exists = async q => q.path === '/neplmsadminresources'; await access.authorize(actor, { facultyemail: 'other@test' });
  Exclusion.exists = async () => true; await assert.rejects(() => access.authorize(actor, { facultyemail: 'faculty@test' }), /assignment faculty/);
});
