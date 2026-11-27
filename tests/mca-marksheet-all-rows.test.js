const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function setup() {
  const queries = [];
  const rows = Array.from({ length: 1250 }, (_, index) => ({ _id: String(index), regno: `R${index}`, coursecode: `C${index}` }));
  const model = {
    find(query) {
      queries.push(query);
      return { select() { return this; }, sort() { return this; }, lean: async () => rows };
    },
    distinct: async () => [],
    findOne() { return { sort() { return this; }, lean: async () => ({}) }; }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../controllers/mcamarksheetctlrds.js'), 'utf8'), {
    module, exports: module.exports, require: name => name.startsWith('../Models/') ? model : name === './blockchainledgerctlrds' ? {} : {}
  });
  async function call(method, query) {
    let status = 200, data;
    await module.exports[method]({ query }, { status(value) { status = value; return this; }, json(value) { data = value; } });
    return { status, data };
  }
  return { call, queries };
}
test('marksheet rows return all matching rows beyond 500 with filters and institution scope', async () => {
  const app = setup(), result = await app.call('list', { colid: 42, programcode: '012' });
  assert.equal(result.status, 200); assert.equal(result.data.data.length, 1250);
  assert.equal(app.queries[0].colid, 42); assert.equal(String(app.queries[0].programcode), '/012/i');
});
test('print options include all students, courses and exams beyond former caps', async () => {
  const app = setup(), result = await app.call('options', { colid: 42, academicyear: '2026-27' });
  assert.equal(result.status, 200);
  for (const field of ['students', 'courses', 'exams']) assert.equal(result.data[field].length, 1250);
  assert.ok(app.queries.every(query => query.colid === 42));
});
test('marksheet row loading still requires an institution', async () => {
  const app = setup(), result = await app.call('list', {});
  assert.equal(result.status, 400); assert.equal(app.queries.length, 0);
});
