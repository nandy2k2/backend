const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
function setup() {
  const routes = {}, queries = [], pipelines = [];
  const rows = Array.from({ length: 650 }, (_, i) => ({ _id: `r${i}`, regno: `R${i}`, exam: 'Archived exam', examcode: 'E1', fees: 'No', attendance: 'No', admitcardeligible: 'No' }));
  const router = { get(url, handler) { routes[url] = handler; } };
  const roll = {
    async aggregate(pipeline) { pipelines.push(pipeline); return [{ _id: pipeline[1].$group._id.exam ? { academicyear: '2026-27', examcode: 'E1', exam: 'Archived exam' } : { program: 'BCA', programcode: '012', course: 'Course', coursecode: 'C1' } }]; },
    find(query) { queries.push(query); return { sort() { return this; }, lean: async () => rows }; }
  };
  const institution = { findOne(query) { queries.push(query); return { sort() { return this; }, lean: async () => ({ institutionname: 'Institution' }) }; } };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../controllers/supervisorsheet2actlrds.js'), 'utf8'), {
    module, require(name) {
      if (name === 'express') return { Router: () => router };
      if (name === '../Models/conductexamrollds') return roll;
      if (name === '../Models/insdetails') return institution;
      throw new Error(`Unexpected master dependency ${name}`);
    }
  });
  async function call(url, query) { let status = 200, data; await routes[url]({ query }, { status(value) { status = value; return this; }, json(value) { data = value; } }); return { status, data }; }
  return { call, queries, pipelines };
}
const query = { colid: 42, academicyear: '2026-27', examcode: 'E1', program: 'BCA', programcode: '012', course: 'Course', coursecode: 'C1' };
test('all dropdown options come only from institution-scoped examroll without eligibility predicates', async () => {
  const app = setup(), response = await app.call('/options', query);
  assert.equal(response.status, 200); assert.equal(response.data.exams[0].examname, 'Archived exam'); assert.equal(response.data.courses[0].coursecode, 'C1');
  assert.deepEqual(Object.keys(app.pipelines[0][0].$match), ['colid']);
  const match = app.pipelines[1][0].$match; assert.equal(match.colid, 42); assert.equal(match.examcode, 'E1'); assert.equal(match.academicyear, '2026-27');
});
test('sheet includes every matching roll, including ineligible students, and does not require masters', async () => {
  const app = setup(), response = await app.call('/sheet', { ...query, fees: 'Yes', admitcardeligible: 'Yes' });
  assert.equal(response.status, 200); assert.equal(response.data.rows.length, 650);
  assert.equal(response.data.rows[0].admitcardeligible, 'No'); assert.equal(response.data.exam.examname, 'Archived exam');
  assert.equal(app.queries[0].fees, undefined); assert.equal(app.queries[0].admitcardeligible, undefined);
  assert.equal(app.queries[0].colid, 42); assert.equal(app.queries[0].coursecode, 'C1');
});
test('missing institution or required selection is rejected', async () => {
  const app = setup(); assert.equal((await app.call('/options', {})).status, 400);
  assert.equal((await app.call('/sheet', { colid: 42 })).status, 400); assert.equal(app.queries.length, 0);
});
