const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const { installDeleteAudit, deletionAuditContext, context, redact } = require('../services/deleteAudit');
const Log = require('../Models/deleteauditlogds');
const Record = require('../Models/deleteauditrecordds');
const same = (a, b) => String(a) === String(b);
function matches(row, query = {}) {
  return Object.entries(query).every(([key, value]) => key === '$or' ? value.some(part => matches(row, part)) : key === '$and' ? value.every(part => matches(row, part)) : value?.$in ? value.$in.some(item => same(row[key], item)) : same(row[key], value));
}
function database() {
  const data = new Map(), calls = [], db = { collection(name) { if (!data.has(name)) data.set(name, []); return new Collection(name); } };
  class Collection {
    constructor(name) { this.collectionName = name; this.s = { db }; }
    get rows() { return data.get(this.collectionName); }
    find(query, options) {
      calls.push({ type: 'find', name: this.collectionName, options });
      let rows = this.rows.filter(row => matches(row, query));
      if (options?.sort) for (const [key, direction] of Object.entries(options.sort).reverse()) rows.sort((a,b) => direction * String(a[key]).localeCompare(String(b[key])));
      return { limit(n) { rows = rows.slice(0, n); return this; }, async *[Symbol.asyncIterator]() { yield* rows; }, async close() {} };
    }
    async insertOne(row, options) { if (db.failAudit && this.collectionName === Log.collection.name) throw Error('Audit unavailable'); this.rows.push(row); calls.push({ type: 'insert', name: this.collectionName, options }); return { insertedId: row._id }; }
    async insertMany(rows) { this.rows.push(...rows); }
    async updateOne(query, update, options) { const row = this.rows.find(row => matches(row, query)); const changed = row && Object.entries(update.$set).some(([key, value]) => !same(row[key], value)); if (row) Object.assign(row, update.$set); calls.push({ type: 'update', name: this.collectionName, options }); return { matchedCount: row ? 1 : 0, modifiedCount: changed ? 1 : 0 }; }
    async updateMany(query, update) { let modifiedCount = 0; this.rows.filter(row => matches(row, query)).forEach(row => { if (Object.entries(update.$set).some(([key, value]) => !same(row[key], value))) modifiedCount++; Object.assign(row, update.$set); }); return { modifiedCount }; }
    async deleteMany(query) {
      if (db.failDelete) throw Error('Delete failed');
      const rows = this.rows.filter(row => !matches(row, query)), deletedCount = this.rows.length - rows.length;
      data.set(this.collectionName, rows); return { acknowledged: true, deletedCount };
    }
    async deleteOne(query) {
      if (db.failDelete) throw Error('Delete failed');
      const index = this.rows.findIndex(row => matches(row, query));
      if (index < 0) return { deletedCount: 0 };
      this.rows.splice(index, 1); return { deletedCount: 1 };
    }
    async findOneAndDelete(query, options = {}) {
      const candidates = [...this.rows.filter(row => matches(row, query))];
      if (options.sort) candidates.sort((a,b) => options.sort.name * a.name.localeCompare(b.name));
      const row = candidates[0];
      if (row) this.rows.splice(this.rows.indexOf(row), 1);
      return options.includeResultMetadata ? { value: row || null } : row || null;
    }
    async bulkWrite(ops) {
      // Simulate driver execution directly, not the separately wrapped methods.
      let deletedCount = 0;
      for (const op of ops) if (op.deleteOne || op.deleteMany) {
        let n = 0; const filter = (op.deleteOne || op.deleteMany).filter;
        data.set(this.collectionName, this.rows.filter(row => { if (matches(row, filter) && (!op.deleteOne || !n)) { n++; return false; } return true; })); deletedCount += n;
      }
      return { deletedCount };
    }
  }
  installDeleteAudit(Collection);
  return { db, calls, data, seed(name, rows) { data.set(name, rows); return db.collection(name); }, logs: () => data.get(Log.collection.name) || [], records: () => data.get(Record.collection.name) || [] };
}
const row = (id, colid = 42) => ({ _id: id, colid, name: `Student ${id}`, email: `${id}@test.local`, regno: `REG-${id}`, password: 'do-not-store', nested: { apiKey: 'secret', token: 'secret', name: 'Visible' } });

test('student ledger, User, examroll and raw collection deletes retain snapshots and exact actual counts', async () => {
  for (const collection of ['studentledgers', 'users', 'conductexamrolls', 'customrelatedrows']) {
    const f = database(), model = f.seed(collection, [row('a'), row('b'), row('other', 99)]);
    const result = await model.deleteMany({ colid: 42 });
    assert.equal(result.deletedCount, 2); assert.equal(f.logs().length, 1);
    assert.equal(f.logs()[0].deletedcount, 2); assert.equal(f.logs()[0].colid, 42);
    assert.equal(f.logs()[0].outcome, 'Completed'); assert.equal(f.records().length, 2);
    assert.equal(f.records()[0].snapshot.password, '[REDACTED]');
    assert.equal(f.records()[0].snapshot.nested.apiKey, '[REDACTED]');
    assert.equal(f.records()[0].snapshot.nested.token, '[REDACTED]');
    assert.equal(f.records()[0].snapshot.regno, 'REG-a');
    assert.equal(model.rows[0].colid, 99);
  }
});

test('bulk snapshots are streamed in batches without a 500-record cap', async () => {
  const f = database(), model = f.seed('users', Array.from({ length: 1234 }, (_, i) => row(String(i))));
  await model.deleteMany({ colid: 42 });
  assert.equal(f.logs()[0].deletedcount, 1234); assert.equal(f.records().length, 1234);
  assert.equal(f.logs()[0].recordids.length, 100); // Preview only; complete IDs remain in snapshot rows.
});

test('single and findOneAndDelete capture only one matching record and respect sort', async () => {
  for (const method of ['deleteOne', 'findOneAndDelete']) {
    const f = database(), model = f.seed('users', [row('b'), row('a')]);
    await model[method]({ colid: 42 }, method === 'findOneAndDelete' ? { sort: { name: 1 }, includeResultMetadata: true } : {});
    assert.equal(f.logs()[0].deletedcount, 1); assert.equal(f.records().length, 1);
    assert.equal(f.records()[0].recordid, method === 'findOneAndDelete' ? 'a' : 'b');
  }
});

test('bulkWrite handles single/many deletion overlap without duplicate snapshots; updates are unaffected', async () => {
  const f = database(), model = f.seed('examrolls', [row('a'), row('b'), row('c')]);
  await model.bulkWrite([{ updateOne: { filter: { _id: 'a' }, update: {} } }]);
  assert.equal(f.logs().length, 0);
  const result = await model.bulkWrite([{ deleteOne: { filter: { colid: 42 } } }, { deleteMany: { filter: { colid: 42 } } }]);
  assert.equal(result.deletedCount, 3); assert.equal(f.logs()[0].deletedcount, 3);
  assert.equal(new Set(f.records().map(r => r.recordid)).size, 3); assert.equal(f.records().length, 3);
});

test('auditing is fail-closed before deletion, and failed/no-op deletes never claim successful records', async () => {
  const f = database(), model = f.seed('users', [row('a')]);
  f.db.failAudit = true;
  await assert.rejects(model.deleteMany({ colid: 42 }), /Nothing was deleted/);
  assert.equal(model.rows.length, 1);
  f.db.failAudit = false; f.db.failDelete = true;
  await assert.rejects(model.deleteMany({ colid: 42 }), /Delete failed/);
  assert.equal(f.logs().at(-1).outcome, 'Failed'); assert.equal(f.logs().at(-1).deletedcount, 0);
  f.db.failDelete = false;
  await model.deleteMany({ colid: 99 });
  assert.equal(f.logs().at(-1).outcome, 'No records deleted'); assert.equal(f.logs().at(-1).colid, 99);
});

test('cross-colid snapshots are split and transaction session is forwarded to capture and finalization', async () => {
  const f = database(), model = f.seed('users', [row('a'), row('b', 99)]), session = { transaction: true };
  await model.deleteMany({}, { session });
  assert.deepEqual(f.logs().map(r => [r.colid, r.deletedcount]), [[42, 1], [99, 1]]);
  assert.equal(f.calls.find(c => c.type === 'find').options.session, session);
  assert.equal(f.calls.filter(c => c.type === 'insert').every(c => c.options.session === session), true);
});

test('verified actor wins over spoofed body/query, request IDs isolate parallel request contexts', async t => {
  const session = require('../services/linkedInstitutionSession');
  t.mock.method(session, 'actor', async identity => ({ name: identity.user, email: identity.user, role: 'All', colid: Number(identity.colid) }));
  process.env.JWT_SECRET = 'audit-test-secret';
  const f = database(), model = f.seed('users', [row('a'), row('b')]);
  const run = (email, id) => new Promise((resolve, reject) => {
    const token = jwt.sign({ user: email, colid: '42' }, process.env.JWT_SECRET);
    const req = { body: { user: 'spoofed', colid: 99 }, query: { user: 'spoofed' }, originalUrl: '/api/v2/users/delete?token=do-not-log', method: 'POST', ip: '127.0.0.1', get: name => name === 'authorization' ? `Bearer ${token}` : '' };
    deletionAuditContext(req, {}, () => model.deleteOne({ _id: id }).then(resolve, reject));
  });
  await Promise.all([run('first@test.local', 'a'), run('second@test.local', 'b')]);
  assert.deepEqual(f.logs().map(r => r.actoremail).sort(), ['first@test.local', 'second@test.local']);
  assert.equal(new Set(f.logs().map(r => r.requestid)).size, 2);
  assert.equal(f.logs().every(r => r.route === '/api/v2/users/delete' && r.identitysource === 'Authenticated token'), true);
});

test('unverified legacy actor is explicitly labelled and audit collections do not recurse', async () => {
  const f = database(), model = f.seed('users', [row('a')]);
  await context.run({ req: { method: 'POST', body: { user: 'fake' } }, requestid: 'legacy' }, () => model.deleteMany({ colid: 42 }));
  assert.equal(f.logs()[0].identitysource, 'Unauthenticated legacy request');
  assert.equal(f.logs()[0].actoremail, '');
  const logCollection = f.db.collection(Log.collection.name);
  await logCollection.deleteMany({ colid: 42 }); assert.equal(f.logs().length, 0);
});

test('snapshot redaction preserves BSON IDs/dates while removing nested credentials', () => {
  const id = new mongoose.Types.ObjectId(), date = new Date();
  const snapshot = redact({ _id: id, date, profile: [{ refreshToken: 'secret', name: 'Kept' }], password: 'secret' });
  assert.equal(snapshot._id, id); assert.equal(snapshot.date, date); assert.equal(snapshot.profile[0].refreshToken, '[REDACTED]');
});

test('explicit soft deletes are audited but ordinary edits and deactivation do not trigger deletion logs', async () => {
  const f = database(), model = f.seed('mentorprofiles', [row('a'), row('b')]);
  await model.updateOne({ _id: 'a' }, { $set: { name: 'Updated' } });
  await model.updateOne({ _id: 'a' }, { $set: { status: 'Inactive' } });
  assert.equal(f.logs().length, 0);
  await model.updateOne({ _id: 'a' }, { $set: { isDeleted: true } });
  assert.equal(f.logs()[0].operation, 'softDelete:updateOne'); assert.equal(f.logs()[0].deletedcount, 1);
  assert.equal(f.records()[0].snapshot.name, 'Updated'); assert.equal(f.records()[0].snapshot.isDeleted, undefined);
  await model.updateMany({ colid: 42 }, { $set: { status: 'Deleted' } });
  assert.equal(f.logs()[1].deletedcount, 2); assert.equal(model.rows.length, 2);
});
test('privileged password validation precedes deletion and successful deletions still create the full audit log', async t => {
  const { Password } = require('../Models/offerletter2ds');
  const salt = 'audit-integration', passwordhash = require('node:crypto').scryptSync('Institution123', salt, 64).toString('hex');
  t.mock.method(Password, 'findOne', () => ({ select() { return this; }, lean: async () => ({ salt, passwordhash }) }));
  const session = require('../services/linkedInstitutionSession');
  const { protectedDeletion } = require('../middleware/protectedDeletion');
  t.mock.method(session, 'actor', async identity => ({ name: 'Verified staff', email: identity.user, role: identity.user.split('@')[0], colid: 42 }));
  process.env.JWT_SECRET = 'audit-delete-password-test';
  const f = database(), model = f.seed('users', [row('all'), row('sysadmin'), row('faculty')]);
  const perform = (role, password, id) => new Promise((resolve, reject) => {
    const token = jwt.sign({ user: `${role}@integration.test`, colid: 42 }, process.env.JWT_SECRET);
    const req = { method: 'POST', originalUrl: '/api/v2/users/delete', body: { role: 'Faculty' }, get: name => name === 'authorization' ? `Bearer ${token}` : name === 'x-delete-password' ? password : undefined };
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json(data) { resolve({ status: this.statusCode, data }); } };
    deletionAuditContext(req, res, () => protectedDeletion(req, res, () => model.deleteOne({ _id: id, colid: 42 }).then(result => resolve({ status: 200, result }), reject)).catch(reject));
  });
  for (const [role, id] of [['All', 'all'], ['Sysadmin', 'sysadmin']]) {
    const before = f.logs().length;
    assert.equal((await perform(role, undefined, id)).status, 428);
    assert.equal((await perform(role, 'incorrect', id)).status, 403);
    assert.equal(f.logs().length, before); assert.ok(model.rows.some(row => row._id === id));
    assert.equal((await perform(role, 'Pablo1803', id)).result.deletedCount, 1);
    const event = f.logs().at(-1); assert.equal(event.actorrole, role); assert.equal(event.deletedcount, 1); assert.equal(event.outcome, 'Completed');
    assert.equal(f.records().at(-1).snapshot._id, id);
  }
  assert.equal((await perform('Faculty', undefined, 'faculty')).status, 428);
  assert.equal((await perform('Faculty', 'Institution123', 'faculty')).result.deletedCount, 1);
  assert.equal(f.logs().at(-1).actorrole, 'Faculty'); assert.equal(model.rows.length, 0);
});
