const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const plain = value => JSON.parse(JSON.stringify(value));

function journalFixture(protectedRow = true) {
  const hooks = [], calls = [], session = {};
  class Schema {
    index() {}
    pre(name, options, fn) { hooks.push({ name, options: typeof options === 'function' ? {} : options, fn: fn || options }); }
  }
  const model = { exists(filter) {
    const call = { filter: plain(filter) };
    calls.push(call);
    const result = Promise.resolve(protectedRow ? { _id: 'journal' } : null);
    result.session = value => { call.session = value; return result; };
    return result;
  } };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../Models/mjournal2'), 'utf8'), {
    module, require: name => { assert.equal(name, 'mongoose'); return { Schema, model: () => model }; }
  });
  return {
    calls, session, model,
    hook: (name, document = false) => hooks.find(h => h.name === name && Boolean(h.options.document) === document).fn,
    document: { _id: 'journal', isNew: false, feeAccounting: false, isModified: () => true, $session: () => session, constructor: model },
    query: { model, getFilter: () => ({ _id: 'journal', colid: 42 }), getOptions: () => ({ session }) }
  };
}

test('journal query mutation guards reject protected rows and propagate the session', async () => {
  for (const operation of ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete']) {
    const f = journalFixture();
    await assert.rejects(f.hook(operation).call(f.query), /immutable/);
    assert.deepEqual(f.calls[0].filter, { $and: [{ _id: 'journal', colid: 42 }, { feeAccounting: true }] });
    assert.equal(f.calls[0].session, f.session);
    const ordinary = journalFixture(false);
    await ordinary.hook(operation).call(ordinary.query);
  }
});

test('document save checks persisted marker even when the in-memory marker is cleared', async () => {
  const f = journalFixture();
  await assert.rejects(f.hook('save').call(f.document), /cannot be edited/);
  assert.deepEqual(f.calls[0].filter, { _id: 'journal', feeAccounting: true });
  assert.equal(f.calls[0].session, f.session);
  await f.hook('save').call({ ...f.document, isNew: true });
  await f.hook('save').call({ ...f.document, isModified: () => false });
  assert.equal(f.calls.length, 1);
  const ordinary = journalFixture(false);
  await ordinary.hook('save').call(ordinary.document);
});

test('document delete checks persisted protection with the document session', async () => {
  const f = journalFixture();
  await assert.rejects(f.hook('deleteOne', true).call(f.document), /cannot be deleted/);
  assert.deepEqual(f.calls[0].filter, { _id: 'journal', feeAccounting: true });
  assert.equal(f.calls[0].session, f.session);
  const ordinary = journalFixture(false);
  await ordinary.hook('deleteOne', true).call(ordinary.document);
});

test('async document guards await persisted exists queries rather than the local marker', async () => {
  for (const operation of ['save', 'deleteOne']) {
    const f = journalFixture();
    let resolve, settled = false;
    const pending = new Promise(done => { resolve = done; });
    f.model.exists = filter => {
      assert.deepEqual(plain(filter), { _id: 'journal', feeAccounting: true });
      return { session(value) { assert.equal(value, f.session); return pending; } };
    };
    const outcome = f.hook(operation, operation === 'deleteOne').call(f.document).then(
      () => { settled = true; return null; },
      error => { settled = true; return error; }
    );
    await Promise.resolve();
    assert.equal(settled, false);
    resolve({ _id: 'journal' });
    assert.match((await outcome).message, /cannot be edited|cannot be deleted/);
  }
});

test('bulkWrite guards every mutation form and permits inserts and ordinary rows', async () => {
  const invoke = (f, operations) => new Promise((resolve, reject) => {
    f.hook('bulkWrite').call(f.model, error => error ? reject(error) : resolve(), operations).catch(reject);
  });
  for (const operation of ['updateOne', 'updateMany', 'replaceOne', 'deleteOne', 'deleteMany']) {
    const operations = [{ insertOne: { document: { name: 'Manual' } } }, { [operation]: { filter: { _id: 'journal' } } }];
    const f = journalFixture();
    await assert.rejects(invoke(f, operations), /cannot be edited or deleted/);
    assert.deepEqual(f.calls[0].filter, { $and: [{ _id: 'journal' }, { feeAccounting: true }] });
    await invoke(journalFixture(false), operations);
  }
  const f = journalFixture();
  await invoke(f, [{ insertOne: { document: {} } }]);
  assert.equal(f.calls.length, 0);
});

function controllerFixture({ excluded = false, granted = true, role = 'Accounts', user = { status: 1 }, purpose } = {}) {
  const routes = new Map(), calls = [];
  const router = {};
  for (const method of ['get', 'post']) router[method] = (path, handler) => routes.set(`${method} ${path}`, handler);
  const actor = { _id: 'staff', colid: 42, authenticationcolid: 7, email: 'staff@test', role };
  const deps = {
    express: { Router: () => router }, mongoose: {},
    jsonwebtoken: { verify: token => { if (token !== 'valid') throw Error('Invalid token'); return { purpose }; } },
    '../Models/feeaccountingds': { Mapping: { find: filter => {
      calls.push(['mapping', plain(filter)]);
      return { sort() { return this; }, lean: async () => [] };
    } } },
    '../Models/ledgerstud': { distinct: async (field, filter) => { calls.push(['ledgerDistinct', { field, ...plain(filter) }]); return field === 'feeitem' ? ['Tuition'] : ['Academic']; } },
    '../Models/mjournal2': {},
    '../Models/accountds': { find: filter => { calls.push(['accounts', plain(filter)]); return { sort() { return this; }, lean: async () => [] }; } },
    '../Models/fees': { distinct: async (field, filter) => { calls.push(['feeDistinct', { field, ...plain(filter) }]); return field === 'feeeitem' ? ['Tuition', 'Library'] : ['Academic', 'Other']; } },
    '../Models/financecostcenterds': { find: filter => { calls.push(['costcenters', plain(filter)]); return { select() { return this; }, lean: async () => [] }; } },
    '../Models/insdetails': { findOne: filter => { calls.push(['institution', plain(filter)]); return { sort(order) { calls.push(['institutionSort', plain(order)]); return this; }, lean: async () => ({ institution: 'College' }) }; } },
    '../services/feeAccounting': { filterFields: ['feeitem', 'feecategory'] }, '../services/feeAccountingPlan': {},
    '../services/linkedInstitutionSession': { actor: async () => actor },
    '../Models/user': { findOne: filter => {
      calls.push(['user', plain(filter)]);
      return { select() { return this; }, lean: async () => user };
    } },
    '../Models/userPageExclusion': { exists: async filter => { calls.push(['excluded', plain(filter)]); return excluded; } },
    '../Models/menuaccessds': { exists: async () => granted },
    '../services/additionalAccess': { hasPage: async () => granted }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/feeAccounting'), 'utf8'), {
    module, process: { env: { JWT_SECRET: 'test-only' } },
    require: name => { assert.ok(name in deps, `Unexpected dependency ${name}`); return deps[name]; }
  });
  return { calls, async request({ token = 'Bearer valid', body = {}, query = {}, route = 'post /mappings/list' } = {}) {
    const res = { code: 200, headers: {}, set(key, value) { this.headers[key] = value; return this; }, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
    await routes.get(route)({ body, query, get: () => token }, res);
    return res;
  } };
}

test('controller rejects missing and invalid tokens before reading user or accounting data', async () => {
  for (const token of ['', 'Bearer invalid']) {
    const f = controllerFixture(), res = await f.request({ token });
    assert.equal(res.code, 401);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.deepEqual(f.calls, []);
  }
});

test('options merges fee masters and returns latest institution header with tenant-scoped reads', async () => {
  const f = controllerFixture();
  const res = await f.request({ route: 'get /options' });
  assert.equal(res.code, 200);
  assert.deepEqual(plain(res.body.values), { feeitem: ['Library', 'Tuition'], feecategory: ['Academic', 'Other'] });
  assert.equal(res.body.institution.institution, 'College');
  assert.deepEqual(f.calls.filter(([kind]) => kind === 'feeDistinct').map(([, filter]) => filter), [
    { field: 'feecategory', colid: 42 }, { field: 'feeeitem', colid: 42 }
  ]);
  for (const kind of ['ledgerDistinct', 'feeDistinct', 'accounts', 'costcenters', 'mapping', 'institution']) {
    const reads = f.calls.filter(([name]) => name === kind);
    assert.ok(reads.length, kind);
    assert.ok(reads.every(([, filter]) => filter.colid === 42), kind);
  }
  assert.deepEqual(f.calls.find(([kind]) => kind === 'institutionSort')[1], { _id: -1 });
});

test('controller rejects purpose tokens, students and disabled accounts', async () => {
  for (const options of [{ purpose: 'reset' }, { role: 'Student' }, { user: null }, { user: { status: 0 } }, { user: { isdisabled: 'Yes' } }]) {
    const f = controllerFixture(options);
    assert.equal((await f.request()).code, 401);
    assert.ok(!f.calls.some(([kind]) => kind === 'mapping'));
  }
});

test('page exclusion overrides role and additional grants; absent grants deny access', async () => {
  for (const options of [{ excluded: true }, { excluded: true, role: 'All' }, { granted: false }]) {
    const f = controllerFixture(options);
    assert.equal((await f.request()).code, 403);
    assert.ok(!f.calls.some(([kind]) => kind === 'mapping'));
    assert.deepEqual(f.calls.find(([kind]) => kind === 'excluded')[1], { colid: 42, userid: 'staff', role: options.role || 'Accounts', denied: '/fee-accounting-mapping' });
  }
});

test('body and query colid spoofing is denied, including for sysadmins', async () => {
  for (const role of ['Accounts', 'Sysadmin']) for (const input of [{ body: { colid: 99 } }, { query: { colid: 99 } }]) {
    const f = controllerFixture({ role });
    assert.equal((await f.request(input)).code, 403);
    assert.ok(!f.calls.some(([kind]) => kind === 'mapping'));
  }
});

test('authorized controller reads only active institution and verifies user in authentication institution', async () => {
  const f = controllerFixture();
  assert.equal((await f.request({ body: { colid: '42' } })).code, 200);
  assert.deepEqual(f.calls.find(([kind]) => kind === 'user')[1], { _id: 'staff', colid: 7 });
  assert.deepEqual(f.calls.find(([kind]) => kind === 'mapping')[1], { colid: 42 });
});
