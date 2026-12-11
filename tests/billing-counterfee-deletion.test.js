const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function load(file, model) {
  const exports = {};
  vm.runInNewContext(fs.readFileSync(require.resolve(file), 'utf8'), {
    exports, require: () => model
  });
  return exports;
}
async function call(handler, body = {}, query = {}) {
  let status = 200, data;
  await handler({ body, query, headers: {} }, {
    status(value) { status = value; return this; },
    json(value) { data = value; }
  });
  return { status, data };
}
test('billing deletion needs no password and retains tenant/selection validation', async () => {
  const queries = [];
  const controller = load('../controllers/billingmodulectlrds', {
    deleteMany: async query => { queries.push(query); return { deletedCount: 1 }; }
  });
  for (const password of [undefined, 'wrong']) {
    const result = await call(controller.deleteInvoices, { colid: 42, ids: ['invoice1'], password });
    assert.equal(result.status, 200);
    assert.equal(result.data.success, true);
    assert.equal(queries.at(-1).colid, 42);
    assert.deepEqual(Array.from(queries.at(-1)._id.$in), ['invoice1']);
  }
  assert.equal((await call(controller.deleteInvoices, { ids: ['invoice1'] })).status, 400);
  assert.equal((await call(controller.deleteInvoices, { colid: 42, ids: [] })).status, 400);
  assert.equal(queries.length, 2);
  for (const handler of [controller.saveInvoice, controller.savePayDetails, controller.saveSubscription]) {
    assert.equal((await call(handler, { colid: 42 })).status, 403);
    assert.equal((await call(handler, { colid: 42, password: 'wrong' })).status, 403);
  }
});
test('counterfee deletion needs no password and retains tenant/cancellation/not-found guards', async () => {
  const queries = [];
  const controller = load('../controllers/counterfeeeditctlrds', {
    findOneAndDelete: async query => { queries.push(query); return query._id === 'missing' ? null : { _id: query._id }; }
  });
  for (const password of [undefined, 'wrong']) {
    assert.equal((await call(controller.remove, { colid: 42, id: 'receipt1', password })).status, 200);
    assert.equal(queries.at(-1).colid, 42);
    assert.equal(queries.at(-1).cancelled.$ne, true);
  }
  assert.equal((await call(controller.remove, { colid: 42 })).status, 400);
  assert.equal((await call(controller.remove, { id: 'receipt1' })).status, 400);
  assert.equal(queries.length, 2);
  assert.equal((await call(controller.remove, { colid: 42, id: 'missing' })).status, 404);
  for (const handler of [controller.options, controller.list, controller.create, controller.update].filter(Boolean)) {
    assert.equal((await call(handler, { colid: 42 })).status, 403);
  }
});
