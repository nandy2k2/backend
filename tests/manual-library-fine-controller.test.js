const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
function setup() {
  const routes = {}, student = { _id: 's', colid: 30, name: 'Student', regno: 'R1', academicyear: '2026-27' };
  let row, inserts = 0;
  const query = value => ({ select() { return this; }, lean: async () => value });
  const Ledger = { collection: { createIndex: async (_keys, options) => assert.equal(options.unique, true) }, findOneAndUpdate: (scope, update) => { assert.equal(scope.colid, 30); if (!row) { row = { ...update.$setOnInsert, _id: 'ledger' }; inserts++; } return query(row); } };
  const mocks = { express: { Router: () => ({ use() {}, get(path, fn) { routes[`GET ${path}`] = fn; }, post(path, fn) { routes[`POST ${path}`] = fn; } }) }, jsonwebtoken: {}, mongoose: { isValidObjectId: () => true }, '../Models/user': { findOne: scope => { assert.equal(scope.colid, 30); assert.equal(scope.role.source, '^Student$'); return query(student); } }, '../Models/ledgerstud': Ledger, '../services/manualLibraryFine': require('../services/manualLibraryFine') };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/manualLibraryFine'), 'utf8'), { require: key => mocks[key], process, module: { exports: {} } });
  const save = async (extra = {}) => { let status = 200, data; await routes['POST /save']({ actor: { _id: 'admin', colid: 30, name: 'Admin', email: 'admin@example.com' }, body: { studentid: 's', regno: 'R1', amount: '50', requestkey: '12345678-1234-1234-1234-123456789012', ...extra } }, { status(code) { status = code; return this; }, json(value) { data = value; } }); return { status, data }; };
  return { save, inserted: () => inserts, row: () => row };
}
test('same request creates exactly one ledger fine and derives all ledger fields on server', async () => {
  const f = setup(); assert.equal((await f.save({ feecategory: 'Wrong', balance: -100, duedate: '2099-01-01' })).status, 200); assert.equal((await f.save()).status, 200); assert.equal(f.inserted(), 1); assert.equal(f.row().balance, 50); assert.equal(f.row().feecategory, 'Library fine'); assert.equal(f.row().feeitem, 'Library fine');
});
test('same request cannot silently change the amount on retry', async () => { const f = setup(); await f.save(); const response = await f.save({ amount: 99 }); assert.equal(response.status, 400); assert.match(response.data.message, /already used/); assert.equal(f.row().amount, 50); });
