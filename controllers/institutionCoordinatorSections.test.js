const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./institutionCoordinatorSections');
const { definitions, templateFor } = require('../services/institutionCoordinatorSections');
const { save, locked } = router.testing;
const User = require('../Models/user');
const Resource = require('../Models/neplmsresourceds');
const Assignment = require('../Models/conductexamcoordinatords');
const Course = require('../Models/regulationcoursemapds');
const courseid = '507f1f77bcf86cd799439011', id = '507f1f77bcf86cd799439012', assignmentid = '507f1f77bcf86cd799439013';
const actor = { colid: 30, email: 'coordinator@test', name: 'Coordinator' };
const academic = { colid: 30, academicyear: '2026', regulation: 'R', programcode: 'P' };
const course = { _id: courseid, course: 'Physics', coursecode: 'PHY', coursetype: 'Theory', semester: '1', type: 'Major', subject: 'Physics', program: 'BSc' };
const selection = { academic, course, assignment: { program: 'BSc' }, base: { ...academic, semester: '1', coursecode: 'PHY' } };
const chain = value => ({ select() { return this; }, lean: async () => value });
for (const [key, def] of Object.entries(definitions)) test(`${key} CRUD writes remain in selected course and edits preserve unrelated fields`, async () => {
  const Model = require(`../Models/${def.model}`);
  const originals = [Model.exists, Model.create, Model.findOne, Model.findOneAndUpdate, User.findOne, Resource.findOne];
  User.findOne = filter => { assert.equal(filter.colid, 30); return chain({ name: 'Faculty', email: 'faculty@example.com' }); };
  Resource.findOne = filter => { assert.equal(filter.coursecode, 'PHY'); return chain({ title: 'Lesson 1', facultyemail: 'faculty@test', coursegroup: '' }); };
  const existing = { _id: id, protectedHistory: 'unchanged' };
  Model.findOne = filter => { assert.equal(filter.coursecode, 'PHY'); return chain(existing); };
  Model.exists = async filter => { assert.equal(filter.colid, 30); assert.equal(filter.semester, '1'); assert.equal(filter.coursecode, 'PHY'); return false; };
  const verify = payload => {
    assert.equal(payload.colid, 30); assert.equal(payload.academicyear, '2026'); assert.equal(payload.coursecode, 'PHY'); assert.equal(payload.semester, '1');
    assert.equal(payload.programcode, 'P'); assert.equal(payload.user, actor.email);
    assert.equal(payload[def.typefield], 'Theory'); assert.equal(payload.protectedHistory, undefined);
  };
  Model.create = async payload => { verify(payload); return { _id: id, ...payload }; };
  Model.findOneAndUpdate = async (filter, update) => { verify(update.$set); return { ...existing, ...update.$set }; };
  try {
    const input = { ...templateFor(def, { lessons: [{ _id: id }] }), colid: 999, coursecode: 'OTHER', programcode: 'OTHER', semester: '9', user: 'other@test', protectedHistory: 'destroy' };
    const added = await save(def, input, selection, actor);
    assert.equal(added.coursecode, 'PHY');
    const updated = await save(def, { ...input, id }, selection, actor);
    assert.equal(updated.protectedHistory, 'unchanged');
    Model.findOne = () => chain(null);
    await assert.rejects(save(def, { ...input, id }, selection, actor), /not found/);
  } finally { [Model.exists, Model.create, Model.findOne, Model.findOneAndUpdate, User.findOne, Resource.findOne] = originals; }
});
test('lock refuses assignments and courses outside authenticated coordinator scope', async () => {
  const originals = [Assignment.findOne, Course.findOne];
  try {
    Assignment.findOne = filter => { assert.equal(filter.colid, 30); assert.ok(filter.facultyemail.test(actor.email)); return chain(null); };
    await assert.rejects(locked({ actor }, { assignmentid, courseid, colid: 999 }), /not assigned/);
    Assignment.findOne = () => chain(academic);
    Course.findOne = filter => { assert.equal(filter.colid, 30); assert.equal(filter.programcode, 'P'); return chain(null); };
    await assert.rejects(locked({ actor }, { assignmentid, courseid }), /Course not found/);
  } finally { [Assignment.findOne, Course.findOne] = originals; }
});
test('bulk skips invalid rows while saving valid rows with course context', async () => {
  const Model = require('../Models/neplmsresourceds');
  const originals = [Assignment.findOne, Course.findOne, Model.exists, Model.create];
  Assignment.findOne = () => chain(academic); Course.findOne = () => chain(course); Model.exists = async () => false;
  let saved = 0; Model.create = async payload => { assert.equal(payload.colid, 30); assert.equal(payload.coursecode, 'PHY'); saved++; return payload; };
  try {
    let data;
    const handler = router.stack.find(layer => layer.route?.path === '/:kind/bulk').route.stack[0].handle;
    const res = { status() { return this; }, json(value) { data = value; } };
    await handler({ actor, params: { kind: 'material' }, body: { assignmentid, courseid, rows: [{ title: 'Valid' }, { title: '' }, { title: 'Also valid' }] } }, res);
    assert.equal(saved, 2); assert.equal(data.saved, 2); assert.equal(data.failed, 1); assert.equal(data.errors[0].row, 3);
  } finally { [Assignment.findOne, Course.findOne, Model.exists, Model.create] = originals; }
});
test('deletion refuses foreign IDs and remains covered by password guard', async () => {
  assert.equal(require('../middleware/protectedDeletion').protectedDeletionPath('/api/v2/institution-coordinator-dashboard/sections/workload/delete'), true);
  const Model = require('../Models/workloadassignmentds');
  const originals = [Assignment.findOne, Course.findOne, Model.find, Model.deleteMany];
  Assignment.findOne = () => chain(academic); Course.findOne = () => chain(course); Model.find = () => chain([]);
  Model.deleteMany = async () => { throw Error('Must not delete'); };
  try {
    let code;
    const handler = router.stack.find(layer => layer.route?.path === '/:kind/delete').route.stack[0].handle;
    await handler({ actor, params: { kind: 'workload' }, body: { assignmentid, courseid, ids: [id] } }, { status(value) { code = value; return this; }, json() {} });
    assert.equal(code, 403);
  } finally { [Assignment.findOne, Course.findOne, Model.find, Model.deleteMany] = originals; }
});
