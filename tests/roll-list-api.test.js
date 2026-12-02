const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
function setup(courses = []) {
  const routes = {}, writes = [], courseQueries = [], generated = [];
  const router = { get: (url, fn) => { routes[`GET ${url}`] = fn; }, post: (url, fn) => { routes[`POST ${url}`] = fn; } };
  const models = {
    '../Models/rollliststudentds': { bulkWrite: async operations => writes.push(operations), find: () => ({ lean: async () => [{ regno: 'R1' }] }) },
    '../Models/rolllistexamcourseds': { bulkWrite: async operations => writes.push(operations), find: query => { courseQueries.push(query); return { sort: () => ({ lean: async () => courses }) }; } },
    '../Models/conductexamds': { findOne: filter => { assert.equal(filter.colid, 42); return { lean: async () => ({ examname: 'Final' }) }; } },
    '../Models/insdetails': { findOne: () => ({ sort: () => ({ lean: async () => ({}) }) }) },
    '../services/rollListCourses': require('../services/rollListCourses'),
    '../services/rollListWorkbook': { buildWorkbook: async data => { generated.push(data); return { xlsx: { writeBuffer: async () => Buffer.from('test') } }; } }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../controllers/rolllistctlrds.js'), 'utf8'), { require: name => name === 'express' ? { Router: () => router } : models[name] || {}, module: { exports: {} }, Buffer });
  return { routes, writes, courseQueries, generated };
}
const response = () => ({ code: 200, status(code) { this.code = code; return this; }, json(data) { this.data = data; }, setHeader() {}, send(data) { this.data = data; } });
test('upload validates rows, preserves every source field and scopes idempotent upserts', async () => {
  const { routes, writes } = setup(), res = response();
  const valid = { regno: 'R1', student: 'Student', branch: 'ME', semesteryear: 'VII / IV', status: 'Main', receiptdate: '16-11-2026, 23-11-2026', feeasgiven: '3700 + 1800 = 5500' };
  await routes['POST /upload']({ body: { colid: 42, academicyear: '2026-27', examcode: 'EX1', rows: [valid, { student: 'Invalid' }, valid] } }, res);
  assert.equal(res.data.saved, 1); assert.equal(res.data.errors.length, 2);
  const operation = writes[0][0].updateOne;
  assert.equal(operation.filter.colid, 42); assert.equal(operation.filter.examcode, 'EX1'); assert.equal(operation.upsert, true);
  assert.equal(operation.update.$set.receiptdate, valid.receiptdate); assert.equal(operation.update.$set.feeasgiven, valid.feeasgiven);
});
test('missing institution prevents upload without writes', async () => {
  const { routes, writes } = setup(), res = response();
  await routes['POST /upload']({ body: { academicyear: '2026-27', examcode: 'EX1', rows: [] } }, res);
  assert.equal(res.code, 400); assert.equal(writes.length, 0);
});
test('exam course bulk upload normalizes semester and skips invalid component rows', async () => {
  const { routes, writes } = setup(), res = response();
  await routes['POST /courses/save']({ body: { colid: 42, academicyear: '2026-27', examcode: 'EX1', rows: [{ branch: 'ME', semester: 'VII', course: 'Mechanics', coursecode: 'M1', theory: 'yes', iat: 'Yes' }, { branch: 'ME', semester: '7', course: 'Invalid', coursecode: 'M2', practical: 'Sometimes' }] } }, res);
  assert.equal(res.data.saved, 1); assert.equal(res.data.errors.length, 1);
  assert.equal(writes[0][0].updateOne.filter.semester, '7'); assert.equal(writes[0][0].updateOne.filter.colid, 42);
  assert.equal(writes[0][0].updateOne.update.$set.iat, 'Yes');
});
test('download uses only configured subjects and normalized semester, never browser subjects', async () => {
  const { routes, courseQueries, generated } = setup([{ course: 'Mechanics', coursecode: 'M1', theory: 'Yes', practical: 'Yes', iat: 'Yes' }]), res = response();
  await routes['POST /download']({ body: { colid: 42, academicyear: '2026-27', examcode: 'EX1', branch: 'ME', semesteryear: 'VII / IV', status: 'Main', subjects: [{ coursecode: 'FORGED' }] } }, res);
  assert.equal(res.code, 200);
  assert.equal(courseQueries[0].colid, 42); assert.equal(courseQueries[0].semester, '7'); assert.equal(courseQueries[0].branch, 'ME'); assert.equal(courseQueries[0].examcode, 'EX1');
  assert.deepEqual(generated[0].subjects.map(row => row.type), ['Th', 'Pr', 'IAT']);
  assert.ok(generated[0].subjects.every(row => row.coursecode === 'M1'));
});
test('empty Exam courselist blocks download without using the ME template subjects', async () => {
  const { routes, generated } = setup(), res = response();
  await routes['POST /download']({ body: { colid: 42, academicyear: '2026-27', examcode: 'EX1', branch: 'ME', semesteryear: '7', status: 'Main' } }, res);
  assert.equal(res.code, 400); assert.match(res.data.message, /No subjects configured/); assert.equal(generated.length, 0);
});
