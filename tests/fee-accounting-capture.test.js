const test = require('node:test');
const assert = require('node:assert/strict');
const { installFeeAccountingCapture } = require('../services/feeAccountingCapture');
const methods = ['insertOne', 'insertMany', 'updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'bulkWrite', 'deleteOne', 'deleteMany', 'findOneAndDelete'];

function fixture(notify) {
  const calls = [];
  let wakes = 0;
  class Collection {
    constructor(name = 'ledgerstuds') { this.name = name; }
  }
  for (const method of methods) Collection.prototype[method] = function (...args) {
    calls.push({ method, receiver: this, args });
    if (this.syncError) throw this.syncError;
    if (this.error) return Promise.reject(this.error);
    return Promise.resolve(this.result);
  };
  const service = { requestSweep() { wakes++; return notify?.(); } };
  installFeeAccountingCapture(service, Collection);
  return { Collection, calls, service, wakes: () => wakes };
}

test('every ledger write preserves receiver, arguments, session and exact result', async () => {
  for (const method of methods) {
    const f = fixture(), collection = new f.Collection();
    const session = { inTransaction: () => true }, options = { session, ordered: false };
    const args = method === 'bulkWrite' ? [[{ updateOne: { filter: { _id: 1 }, update: { $inc: { paid: 1 } } } }], options] : [{ _id: 1 }, { $inc: { paid: 1 } }, options];
    collection.result = { acknowledged: true, marker: method };
    assert.equal(await collection[method](...args), collection.result);
    assert.equal(f.calls[0].receiver, collection);
    args.forEach((arg, index) => assert.equal(f.calls[0].args[index], arg));
    assert.equal(f.wakes(), 1, method);
  }
});

test('other collections are untouched, including promise identity and failures', async () => {
  const f = fixture(), collection = new f.Collection('other');
  collection.result = { ok: 1 };
  assert.equal(await collection.updateOne({}), collection.result);
  collection.error = Error('original');
  await assert.rejects(collection.deleteMany({}), error => error === collection.error);
  assert.equal(f.wakes(), 0);
});

test('partial bulk failures and synchronous failures preserve the original error and wake', async () => {
  const f = fixture(), collection = new f.Collection();
  const session = {}, options = { session, ordered: false };
  collection.error = Object.assign(Error('partial bulk failure'), { result: { insertedCount: 1, modifiedCount: 2 } });
  await assert.rejects(collection.bulkWrite([], options), error => error === collection.error);
  assert.equal(f.calls[0].args[1], options);
  assert.equal(f.wakes(), 1);
  collection.syncError = Error('synchronous failure');
  assert.throws(() => collection.insertOne({}), error => error === collection.syncError);
  assert.equal(f.wakes(), 2);
});

test('synchronous and asynchronous notification failures never replace write results or errors', async () => {
  for (const notify of [() => { throw Error('wake failure'); }, () => Promise.reject(Error('wake failure'))]) {
    const f = fixture(notify), collection = new f.Collection();
    collection.result = { ok: true };
    assert.equal(await collection.insertMany([]), collection.result);
    collection.error = Error('write failure');
    await assert.rejects(collection.bulkWrite([]), error => error === collection.error);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.wakes(), 2);
  }
});

test('pending sweep does not delay writes and installing twice does not duplicate hints', async () => {
  const f = fixture(() => new Promise(() => {})), collection = new f.Collection();
  const wrapper = f.Collection.prototype.updateOne;
  installFeeAccountingCapture(f.service, f.Collection);
  assert.equal(f.Collection.prototype.updateOne, wrapper);
  collection.result = { modifiedCount: 0 };
  assert.equal(await collection.updateOne({}), collection.result);
  assert.equal(f.wakes(), 1);
});

test('supports collectionName and validates required notifier before installation', async () => {
  const f = fixture(), collection = new f.Collection();
  delete collection.name;
  collection.collectionName = 'ledgerstuds';
  await collection.deleteOne({});
  assert.equal(f.wakes(), 1);
  assert.throws(() => installFeeAccountingCapture({}, class {}), /requestSweep/);
});
