const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const plan = require('../services/feeAccountingPlan');
const copy = value => value == null ? value : JSON.parse(JSON.stringify(value));
const ledgerid = '111111111111111111111111';

function fixture() {
  let data = {
    ledgers: [{ _id: ledgerid, colid: 42, amount: 1000, paid: 0, concession: 0, balance: 1000, regno: 'R1', student: 'Student', feeitem: 'Tuition', academicyear: '2026', institution: 'College', programcode: 'P1', semester: '1', classdate: '2026-01-01' }],
    mappings: [{ _id: 'mapping', colid: 42, enabled: true, receivableAccount: 'Receivable', incomeAccount: 'Income', collectionAccount: 'Bank', concessionAccount: 'Concession', refundAccount: 'Refund' }],
    accounts: ['Receivable', 'Income', 'Bank', 'Concession', 'Refund'].map(account => ({ colid: 42, account, accountgroup: 'Group', acctype: 'Type' })),
    states: [], postings: [], journals: [], failures: []
  };
  let queue = Promise.resolve(), failure, conflict, sessions = 0, ended = 0, rollbacks = 0;
  const reads = [], writes = [], indexes = [];
  function matches(row, filter) {
    return Object.entries(filter).every(([key, value]) => {
      const actual = key.split('.').reduce((o, k) => o?.[k], row);
      if (value && typeof value === 'object') {
        if ('$in' in value) return value.$in.map(String).includes(String(actual));
        if ('$exists' in value) return (actual !== undefined) === value.$exists;
      }
      return String(actual) === String(value);
    });
  }
  function query(read) {
    let session;
    const q = {
      session(s) { session = s; return q; }, select() { return q; }, sort() { return q; }, lean() { return q; },
      then(resolve, reject) { return Promise.resolve().then(() => copy(read(session))).then(resolve, reject); },
      async *cursor() { for (const row of copy(read(session))) yield row; }
    };
    return q;
  }
  function write(key, options) {
    writes.push({ key, transactional: Boolean(options?.session) });
    if (options?.session && failure === key) throw Error(`${key} failed`);
  }
  function model(key) {
    return {
      createIndexes: async () => { indexes.push(key); },
      find: filter => query(() => { reads.push({ key, filter: copy(filter) }); return data[key].filter(row => matches(row, filter)); }),
      findOne: filter => query(() => { reads.push({ key, filter: copy(filter) }); return data[key].find(row => matches(row, filter)) || null; }),
      distinct: async (field, filter) => [...new Set(data[key].filter(row => matches(row, filter)).map(row => row[field]))],
      insertMany: async (rows, options) => { write(key, options); data[key].push(...copy(rows)); },
      create: async (rows, options) => { write(key, options); data[key].push(...copy(rows)); return rows; },
      updateMany: async (filter, update, options) => {
        write(key, options);
        for (const row of data[key].filter(item => matches(item, filter))) Object.assign(row, copy(update.$set));
      },
      updateOne: async (filter, update, options) => {
        write(key, options);
        let row = data[key].find(item => matches(item, filter));
        if (!row && options?.upsert) { row = { _id: `${key}-${data[key].length}`, ...copy(filter), ...copy(update.$setOnInsert || {}) }; data[key].push(row); }
        if (row) {
          Object.assign(row, copy(update.$set));
          for (const [field, amount] of Object.entries(update.$inc || {})) row[field] = (row[field] || 0) + amount;
        }
      }
    };
  }
  const deps = {
    mongoose: { connection: { readyState: 0 }, startSession: async () => {
      sessions++;
      const session = { endSession: async () => { ended++; }, withTransaction: async fn => {
        const previous = queue;
        let release;
        queue = new Promise(resolve => { release = resolve; });
        await previous;
        const before = copy(data);
        try {
          const result = await fn();
          if (conflict) { const error = conflict; conflict = null; throw error; }
          return result;
        } catch (error) { data = before; rollbacks++; throw error; }
        finally { release(); }
      } };
      return session;
    } },
    'node:crypto': require('node:crypto'),
    '../Models/feeaccountingds': { Mapping: model('mappings'), State: model('states'), Posting: model('postings'), Failure: model('failures') },
    '../Models/ledgerstud': model('ledgers'), '../Models/mjournal2': model('journals'), '../Models/accountds': model('accounts'), './feeAccountingPlan': plan
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../services/feeAccounting'), 'utf8'), {
    module, require: name => { assert.ok(name in deps, `Unexpected dependency ${name}`); return deps[name]; },
    console, setTimeout, setInterval
  });
  return { service: module.exports, data: () => data, reads, writes, indexes,
    fail: key => { failure = key; }, conflict: error => { conflict = error; },
    stats: () => ({ sessions, ended, rollbacks }), sync: () => module.exports.sync(42, ledgerid, 'staff@test') };
}
function balanced(rows) {
  assert.equal(rows.reduce((sum, row) => sum + plan.paise(row.debit) - plan.paise(row.credit), 0), 0);
}

test('repeat sync is idempotent and initializes indexes once without changing source', async () => {
  const f = fixture(), source = copy(f.data().ledgers);
  assert.equal(await f.sync(), 'posted');
  assert.equal(await f.sync(), 'unchanged');
  assert.equal(f.data().journals.length, 2);
  assert.equal(f.data().postings.length, 1);
  assert.equal(f.data().states[0].revision, 1);
  assert.deepEqual(f.data().ledgers, source);
  assert.deepEqual(f.indexes.sort(), ['failures', 'journals', 'mappings', 'postings', 'states']);
  assert.ok(f.writes.every(w => w.transactional));
  balanced(f.data().journals);
});

test('partial payment then reversal appends opposite lines and preserves original evidence', async () => {
  const f = fixture();
  await f.sync();
  const first = copy(f.data().journals);
  Object.assign(f.data().ledgers[0], { paid: 300, balance: 700, paiddate: '2026-02-01' });
  await f.sync();
  const payment = copy(f.data().journals.slice(2));
  assert.equal(payment.length, 2);
  assert.equal(payment.find(row => row.account === 'Bank').debit, 300);
  Object.assign(f.data().ledgers[0], { paid: 0, balance: 1000 });
  await f.sync();
  assert.deepEqual(f.data().journals.slice(0, 2), first);
  for (const line of payment) {
    const reversal = f.data().journals.slice(4).find(row => row.account === line.account);
    assert.equal(reversal.debit, line.credit);
    assert.equal(reversal.credit, line.debit);
  }
  assert.equal(f.data().states[0].revision, 3);
  assert.equal(await f.sync(), 'unchanged');
  f.data().postings.forEach(posting => balanced(posting.entries));
});

for (const stage of ['journals', 'postings', 'states', 'failures']) {
  test(`atomic rollback on ${stage} failure retains committed targets and allows recovery`, async () => {
    const f = fixture();
    await f.sync();
    const before = copy(f.data());
    Object.assign(f.data().ledgers[0], { paid: 200, balance: 800 });
    f.fail(stage);
    await assert.rejects(f.sync(), new RegExp(`${stage} failed`));
    assert.deepEqual(f.data().journals, before.journals);
    assert.deepEqual(f.data().postings, before.postings);
    assert.deepEqual(f.data().states[0].targets, before.states[0].targets);
    assert.equal(f.data().states[0].revision, 1);
    assert.deepEqual(f.data().states, before.states);
    assert.deepEqual(f.data().failures, before.failures);
    assert.equal(f.stats().rollbacks, 1);
    f.fail(null);
    await f.sync();
    assert.equal(f.data().states[0].revision, 2);
    assert.equal(f.data().states[0].state, 'Posted');
    assert.equal(f.stats().sessions, f.stats().ended);
  });
}

test('run records one failure attempt, and successful retry resolves it transactionally', async () => {
  const f = fixture();
  await f.sync();
  Object.assign(f.data().ledgers[0], { paid: 100, balance: 900 });
  f.fail('postings');
  const result = await f.service.run(42);
  assert.equal(result.failed, 1);
  assert.equal(f.data().failures[0].attempts, 1);
  assert.equal(f.data().states[0].state, 'Error');
  f.fail(null);
  await f.service.run(42);
  assert.equal(f.data().failures[0].state, 'Resolved');
  assert.equal(f.data().states[0].state, 'Posted');
});

test('object and array filters stay tenant scoped and unsupported fields are ignored', () => {
  const f = fixture();
  assert.equal(JSON.stringify(f.service.query(42, { programcode: ['P1'], colid: 99 })), JSON.stringify({ colid: 42, programcode: { $in: ['P1'] } }));
  assert.equal(JSON.stringify(f.service.query(42, [{ field: 'regno', value: 'R1' }])), JSON.stringify({ colid: 42, regno: 'R1' }));
});

test('legacy negative payment is cash, while a negative scholarship is a charge adjustment', async () => {
  const f = fixture();
  Object.assign(f.data().ledgers[0], { amount: -300, paid: undefined, balance: undefined, type: 'negative', status: 'paid', comments: `Payment for ledger entry ${'2'.repeat(24)}` });
  await f.sync();
  assert.equal(f.data().journals.find(row => row.account === 'Bank').debit, 300);
  assert.ok(f.data().journals.every(row => row.kind === 'Payment'));
  const scholarship = fixture();
  Object.assign(scholarship.data().ledgers[0], { amount: -300, balance: -300, type: 'negative', status: 'Added', comments: 'Scholarship' });
  await scholarship.sync();
  assert.ok(scholarship.data().journals.every(row => row.kind === 'Receivable'));
  assert.equal(scholarship.data().journals.find(row => row.account === 'Income').debit, 300);
});

test('retiring a legacy payment preserves previously recorded cash and zeros receivable', async () => {
  const f = fixture();
  Object.assign(f.data().ledgers[0], { amount: -300, paid: undefined, balance: undefined, type: 'negative', status: 'paid', comments: `Payment for ledger entry ${'2'.repeat(24)}` });
  await f.sync();
  Object.assign(f.data().ledgers[0], { balance: 0, feetransferretired: true, feetransferid: 'transfer' });
  await f.sync();
  const bankPaise = f.data().journals.filter(row => row.account === 'Bank').reduce((sum, row) => sum + plan.paise(row.debit) - plan.paise(row.credit), 0);
  assert.equal(bankPaise, 30000);
  const receivablePaise = f.data().journals.filter(row => row.account === 'Receivable').reduce((sum, row) => sum + plan.paise(row.debit) - plan.paise(row.credit), 0);
  assert.equal(receivablePaise, 0);
  assert.equal(await f.sync(), 'unchanged');
});

test('negative paid, refunded and concession amounts reject posting without partial writes', async () => {
  for (const field of ['paid', 'refundedamount', 'concession']) {
    const f = fixture();
    f.data().ledgers[0][field] = -1;
    // Keep the source equation valid so only the sign guard can reject it.
    if (field !== 'refundedamount') f.data().ledgers[0].balance = 1001;
    await assert.rejects(f.sync(), /Paid, refunded and concession amounts cannot be negative/);
    assert.deepEqual(f.data().journals, []);
    assert.deepEqual(f.data().postings, []);
    assert.deepEqual(f.data().states, []);
    assert.equal(f.stats().sessions, f.stats().ended);
  }
});

test('concurrent syncs serialize at transaction boundary without duplicate revisions', async () => {
  const f = fixture();
  const results = await Promise.all([f.sync(), f.sync(), f.sync()]);
  assert.deepEqual(results.sort(), ['posted', 'unchanged', 'unchanged']);
  assert.equal(f.data().journals.length, 2);
  assert.equal(f.data().postings.length, 1);
  assert.equal(f.stats().sessions, f.stats().ended);
});

for (const kind of ['duplicate', 'transient']) {
  test(`${kind} transaction conflict rolls back and retries against fresh state`, async () => {
    const f = fixture(), error = Error('conflict');
    if (kind === 'duplicate') error.code = 11000;
    else error.hasErrorLabel = label => label === 'TransientTransactionError';
    f.conflict(error);
    assert.equal(await f.sync(), 'posted');
    assert.equal(f.stats().sessions, 2);
    assert.equal(f.stats().rollbacks, 1);
    assert.equal(f.data().postings.length, 1);
    assert.equal(f.data().journals.length, 2);
    assert.equal(f.data().states[0].revision, 1);
    assert.ok(f.writes.every(w => w.transactional));
  });
}

test('run scopes every source read by colid and reverses deleted sources exactly once', async () => {
  const f = fixture();
  f.data().ledgers.push({ ...copy(f.data().ledgers[0]), _id: 'other', colid: 99 });
  await f.service.run(42);
  const original = copy(f.data().journals);
  f.data().ledgers = f.data().ledgers.filter(row => row.colid === 99);
  const result = await f.service.run(42, [{ field: 'programcode', value: 'P1' }]);
  assert.equal(result.processed, 1);
  assert.deepEqual(f.data().states[0].targets, []);
  assert.equal(f.data().states[0].revision, 2);
  assert.deepEqual(f.data().journals.slice(0, 2), original);
  balanced(f.data().journals);
  assert.equal(f.data().journals.length, 4);
  await f.service.run(42);
  assert.equal(f.data().journals.length, 4);
  assert.ok(f.reads.every(read => read.filter.colid === 42));
  assert.ok(f.data().journals.every(row => row.colid === 42));
});
