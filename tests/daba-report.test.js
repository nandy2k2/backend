const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
test('student name and photo resolve from User by colid and regno only', async () => {
  const routes = {}, queries = [];
  const findOne = value => ({ lean: async () => value });
  const modules = {
    express: { Router: () => ({ get: (url, handler) => { routes[url] = handler; } }) },
    '../Models/conductexamds': { findOne: () => findOne({ examname: 'Final' }) },
    '../Models/conductexamcourseds': { findOne: () => findOne({ course: 'Physics' }) },
    '../Models/insdetails': { findOne: () => findOne({ institutionname: 'College' }) },
    '../Models/conductexamrollds': { find: () => ({ select: () => ({ lean: async () => [{ regno: 'R1', student: 'Old name' }, { regno: 'R2', student: 'Fallback' }] }) }) },
    '../Models/user': { find: query => { queries.push(query); return { select: fields => { assert.equal(fields, 'regno name photo'); return { lean: async () => [{ regno: 'R1', name: 'Current name', photo: 'https://example.com/photo.jpg' }] }; } }; } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../controllers/dabareportctlrds.js'), 'utf8'), { require: name => modules[name], module: { exports: {} } });
  const res = { code: 200, status(code) { this.code = code; return this; }, json(value) { this.data = value; } };
  await routes['/sheet']({ query: { colid: 42, academicyear: '2026-27', examcode: 'EX1', program: 'Science', programcode: 'P1', course: 'Physics', coursecode: 'C1' } }, res);
  assert.equal(res.code, 200);
  assert.deepEqual(Object.keys(queries[0]).sort(), ['colid', 'regno']); assert.equal(queries[0].colid, 42);
  assert.equal(res.data.rows[0].student, 'Current name'); assert.equal(res.data.rows[0].photo, 'https://example.com/photo.jpg');
  assert.equal(res.data.rows[1].student, 'Fallback'); assert.equal(res.data.rows[1].photo, '');
});
