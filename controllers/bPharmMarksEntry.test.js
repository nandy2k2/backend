const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./bPharmMarksEntry');
const Setup = require('../Models/bpharmassessmentds');
const Marks = require('../Models/bpharmassessmentmarksds');
const User = require('../Models/user');
const { tokenFor } = require('../services/bPharmMarksEntry');
const setupid = '507f1f77bcf86cd799439011', studentid = '507f1f77bcf86cd799439012', otherid = '507f1f77bcf86cd799439013';
const setup = { _id: setupid, coursemapid: setupid, academicyear: '2026', regulation: 'R', program: 'B Pharm', programcode: 'P', semester: '1', course: 'Course', coursecode: 'C', component: 'Internal', subcomponent: 'Mid', noofquestions: 2, subcomponenttotal: 10, weightage: 20, componenttotal: 100, componentweightage: 50 };
const actor = { colid: 30, email: 'faculty@test' };
const chain = data => ({ select() { return this; }, sort() { return this; }, lean: async () => data });
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
const response = () => ({ status(code) { this.code = code; return this; }, json(data) { this.data = data; } });
test('load returns every matching student, including duplicate and blank regnos, and preloads by student ID', async () => {
  const originals = [Setup.findOne, User.find, Marks.find];
  Setup.findOne = query => { assert.equal(query.colid, 30); return chain(setup); };
  User.find = query => { assert.equal(query.colid, 30); assert.equal(query.program, undefined); return chain([{ _id: studentid, name: 'One', regno: 'SAME' }, { _id: otherid, name: 'Two', regno: 'SAME' }, { _id: setupid, name: 'No regno' }]); };
  Marks.find = query => { assert.equal(query.colid, 30); assert.equal(query.setupid, setupid); return chain([{ studentid, marks: [3, null], revision: 2 }]); };
  try {
    const res = response(); await handler('/load')({ actor, body: { setupid, colid: 999 } }, res);
    assert.equal(res.data.rows.length, 3); assert.deepEqual(res.data.rows[0].marks, [3, null]); assert.deepEqual(res.data.rows[1].marks, [null, null]); assert.equal(res.data.rows[0].revision, 2); assert.equal(res.data.rows[1].revision, null);
  } finally { [Setup.findOne, User.find, Marks.find] = originals; }
});
test('save enforces student and tenant scope, maximum total and optimistic revisions', async () => {
  const originals = [Setup.findOne, User.find, Marks.find, Marks.init, Marks.create, Marks.updateOne];
  Setup.findOne = () => chain(setup); User.find = query => { assert.equal(query.colid, 30); return chain([{ _id: studentid, name: 'One', regno: 'R1' }]); }; Marks.init = async () => {};
  Marks.find = () => chain([]);
  Marks.create = async data => { assert.equal(data.colid, 30); assert.equal(data.programcode, 'P'); assert.equal(data.student, 'One'); assert.equal(data.user, actor.email); assert.deepEqual(data.marks, [4, null]); };
  try {
    const req = { actor, body: { setupid, setupToken: tokenFor(setup), colid: 999, programcode: 'OTHER', rows: [{ studentid, marks: [4, ''], revision: null }, { studentid: otherid, marks: [1, 1], revision: null }] } };
    let res = response(); await handler('/save')(req, res); assert.equal(res.data.saved, 1); assert.equal(res.data.errors.length, 1);
    req.body.rows = [{ studentid, marks: [9, 2], revision: null }]; res = response(); await handler('/save')(req, res); assert.equal(res.data.saved, 0); assert.match(res.data.errors[0].message, /exceed/);
    Marks.find = () => chain([{ _id: setupid, studentid, marks: [1, 2], revision: 1 }]);
    req.body.rows = [{ studentid, marks: [4, 2], revision: 0 }]; res = response(); await handler('/save')(req, res); assert.match(res.data.errors[0].message, /another user/);
    Marks.updateOne = async (filter, update) => { assert.equal(filter.colid, 30); assert.equal(filter.revision, 1); assert.deepEqual(update.$inc, { revision: 1 }); return { matchedCount: 1 }; };
    req.body.rows[0].revision = 1; res = response(); await handler('/save')(req, res); assert.equal(res.data.saved, 1); assert.equal(res.data.data[0].revision, 2);
    req.body.setupToken = 'stale'; res = response(); await handler('/save')(req, res); assert.equal(res.code, 409);
  } finally { [Setup.findOne, User.find, Marks.find, Marks.init, Marks.create, Marks.updateOne] = originals; }
});
