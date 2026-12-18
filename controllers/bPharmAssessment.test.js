const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./bPharmAssessment');
const { template } = require('../services/bPharmAssessment');
const Course = require('../Models/regulationcoursemapds');
const Program = require('../Models/mprograms');
const Regulation = require('../Models/regulationmasterds');
const Model = require('../Models/bpharmassessmentds');
const actor = { colid: 30, email: 'admin@test' };
const course = { _id: '507f1f77bcf86cd799439011', academicyear: '2026-27', regulation: 'R26', program: 'Old name', programcode: 'BP', semester: '1', course: 'Pharmaceutics', coursecode: 'BP101T', coursetype: 'Theory' };
const chain = value => ({ limit() { return this; }, sort() { return this; }, lean: async () => value });
test('save derives academic names from masters and prevents tenant spoofing', async () => {
  const originals = [Course.find, Program.findOne, Regulation.exists, Model.create, Model.findOneAndUpdate];
  Course.find = filter => { assert.equal(filter.colid, 30); assert.equal(filter.coursecode, 'BP101T'); return chain([course]); };
  Program.findOne = filter => { assert.equal(filter.colid, 30); return chain({ program: 'B Pharm' }); };
  Regulation.exists = async filter => { assert.equal(filter.colid, 30); return true; };
  Model.create = async data => data;
  try {
    const input = { ...template(course), colid: 999, program: 'Forged', course: 'Forged', user: 'forged@test' };
    const saved = await router.testing.save(input, actor);
    assert.equal(saved.colid, 30); assert.equal(saved.program, 'B Pharm'); assert.equal(saved.course, 'Pharmaceutics'); assert.equal(saved.user, actor.email);
    Model.findOneAndUpdate = async filter => { assert.equal(filter.colid, 30); return null; };
    await assert.rejects(router.testing.save({ ...input, id: '507f1f77bcf86cd799439012' }, actor), /not found/);
    Course.find = () => chain([]);
    await assert.rejects(router.testing.save(input, actor), /No Regulation Course Map/);
  } finally { [Course.find, Program.findOne, Regulation.exists, Model.create, Model.findOneAndUpdate] = originals; }
});
test('bulk saves valid rows, reports invalid rows and caches repeated academic selections', async () => {
  const originals = [Course.find, Program.findOne, Regulation.exists, Model.create];
  let calls = 0, saves = 0;
  Course.find = () => { calls++; return chain([course]); }; Program.findOne = () => chain({ program: 'B Pharm' }); Regulation.exists = async () => true; Model.create = async () => { saves++; };
  try {
    const handler = router.stack.find(layer => layer.route?.path === '/bulk').route.stack[0].handle;
    let result;
    const sample = template(course);
    await handler({ actor, body: { colid: 999, rows: [sample, { ...sample, subcomponent: '' }, { ...sample, subcomponent: 'Final' }] } }, { status() { return this; }, json(value) { result = value; } });
    assert.equal(result.saved, 2); assert.equal(result.failed, 1); assert.equal(result.errors[0].row, 3); assert.equal(saves, 2); assert.equal(calls, 1);
  } finally { [Course.find, Program.findOne, Regulation.exists, Model.create] = originals; }
});
test('delete is colid scoped and covered by existing deletion protection', async () => {
  assert.equal(require('../middleware/protectedDeletion').protectedDeletionPath('/api/v2/b-pharm-assessment/delete'), true);
  const original = Model.deleteMany;
  Model.deleteMany = async filter => { assert.equal(filter.colid, 30); return { deletedCount: 1 }; };
  try {
    const handler = router.stack.find(layer => layer.route?.path === '/delete').route.stack[0].handle;
    let result;
    await handler({ actor, body: { colid: 999, ids: [course._id] } }, { json(value) { result = value; } });
    assert.equal(result.deleted, 1);
  } finally { Model.deleteMany = original; }
});
