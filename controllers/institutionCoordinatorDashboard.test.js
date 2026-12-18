const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./institutionCoordinatorDashboard');
const Assignment = require('../Models/conductexamcoordinatords');
const Course = require('../Models/regulationcoursemapds');
const Assessment = require('../Models/assessmentcomponentds');
const Syllabus = require('../Models/syllabusds');
test('dashboard ignores supplied faculty and colid; queries only the authenticated coordinator', async () => {
  const original = Assignment.find;
  Assignment.find = filter => {
    assert.equal(filter.colid, 30);
    assert.ok(filter.facultyemail.test('coordinator@test'));
    assert.equal(filter.facultyemail.test('other@test'), false);
    assert.ok(filter.status.test('Active'));
    return { sort() { return this; }, lean: async () => [] };
  };
  try {
    let body;
    const res = { json(value) { body = value; }, status() { return this; } };
    const handler = router.stack.find(layer => layer.route?.path === '/').route.stack[0].handle;
    await handler({ actor: { colid: 30, email: 'coordinator@test' }, query: { colid: 999, facultyemail: 'other@test' } }, res);
    assert.deepEqual(body, { data: [] });
  } finally { Assignment.find = original; }
});
for (const [kind, Model] of [['assessment', Assessment], ['syllabus', Syllabus]]) test(`${kind} add/edit locks academic scope and refuses cross-course edits`, async () => {
  const originals = [Assignment.findOne, Course.findOne, Model.findOne, Model.findOneAndUpdate, Model.exists, Model.create];
  const assignmentid = '507f1f77bcf86cd799439011', courseid = '507f1f77bcf86cd799439012', id = '507f1f77bcf86cd799439013';
  const context = { academicyear: '2026', regulation: 'R', programcode: 'P' };
  Assignment.findOne = () => ({ lean: async () => ({ ...context, program: 'BSc' }) });
  Course.findOne = filter => {
    assert.equal(filter.colid, 30); assert.equal(filter._id, courseid);
    return { lean: async () => ({ ...context, _id: courseid, semester: '1', course: 'Physics', coursecode: 'PHY', type: 'Major', subject: 'Physics', coursetype: 'Theory' }) };
  };
  Model.exists = async () => false;
  Model.create = async payload => { assert.equal(payload.colid, 30); assert.equal(payload.academicyear, '2026'); assert.equal(payload.coursecode, 'PHY'); return payload; };
  Model.findOne = filter => { assert.equal(filter.coursecode, 'PHY'); assert.equal(filter.semester, '1'); return { lean: async () => ({ _id: id }) }; };
  Model.findOneAndUpdate = async (filter, update) => {
    assert.equal(filter.colid, 30); assert.equal(filter._id, id);
    assert.equal(update.$set.regulation, 'R'); assert.equal(update.$set.programcode, 'P');
    assert.equal(update.$set.user, 'coordinator@test'); assert.equal(update.$set.coursecode, 'PHY');
    assert.equal(update.$set.unrelated, undefined);
    return update.$set;
  };
  try {
    const handler = router.stack.find(layer => layer.route?.path === `/${kind}`).route.stack[0].handle;
    const req = { actor: { colid: 30, email: 'coordinator@test' }, body: { assignmentid, courseid, colid: 999, academicyear: 'WRONG', programcode: 'WRONG', semester: '9', coursecode: 'WRONG', unrelated: 'overwrite', assessmentcomponent: 'Mid', scoretype: 'Internal', status: 'Active', marks: 50, passmarks: 20, weightage: .2, credits: 3, module: 'Optics', syllabus: 'Light', coveragepercentage: 25 } };
    let body, code;
    const res = { status(value) { code = value; return this; }, json(value) { body = value; } };
    await handler(req, res); assert.equal(body.success, true);
    req.body.id = id; await handler(req, res); assert.equal(body.success, true);
    Model.findOne = () => ({ lean: async () => null });
    await handler(req, res); assert.equal(code, 404);
    Assignment.findOne = () => ({ lean: async () => null });
    await handler(req, res); assert.equal(code, 403);
  } finally { [Assignment.findOne, Course.findOne, Model.findOne, Model.findOneAndUpdate, Model.exists, Model.create] = originals; }
});
test('course creation uses the assigned context, not supplied academic or tenant fields', async () => {
  const originals = [Assignment.findOne, Course.exists, Course.create];
  Assignment.findOne = filter => {
    assert.equal(filter.colid, 30); assert.ok(filter.facultyemail.test('coordinator@test'));
    return { lean: async () => ({ academicyear: '2026', regulation: 'R', program: 'BSc', programcode: 'P' }) };
  };
  Course.exists = async () => false;
  Course.create = async item => {
    assert.equal(item.colid, 30); assert.equal(item.programcode, 'P'); assert.equal(item.academicyear, '2026'); assert.equal(item.regulation, 'R'); assert.equal(item.user, 'coordinator@test'); assert.equal(item.credit, 4);
    return item;
  };
  try {
    let body, code;
    const res = { status(value) { code = value; return this; }, json(value) { body = value; } };
    const handler = router.stack.find(layer => layer.route?.path === '/courses').route.stack[0].handle;
    const req = { actor: { colid: 30, email: 'coordinator@test' }, body: { assignmentid: 'A', colid: 999, academicyear: 'wrong', regulation: 'wrong', programcode: 'wrong', semester: '1', course: 'Physics', coursecode: 'PHY', subject: 'Physics', type: 'Major', coursetype: 'Theory', deliverytype: 'Compulsory', credit: '4' } };
    await handler(req, res); assert.equal(code, 201); assert.equal(body.success, true);
    Course.exists = async () => true;
    await handler(req, res); assert.equal(code, 409);
    Assignment.findOne = () => ({ lean: async () => null });
    await handler(req, res); assert.equal(code, 403);
  } finally { [Assignment.findOne, Course.exists, Course.create] = originals; }
});
