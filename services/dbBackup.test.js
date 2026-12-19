const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EJSON, ObjectId, Decimal128 } = require('bson');
const backup = require('./dbBackup');
test('SQL preserves Unicode, quotes, controls, dates, BSON, custom fields and authentication data', () => {
  const document = { _id: new ObjectId(), colid: 30, name: "O'Brien ಕನ್ನಡ বাংলা हिंदी ગુજરાતી\n", password: "quote'\\\0", custom: { nested: [1, null, 'x'] }, date: new Date('2026-01-02T03:04:05Z'), value: Decimal128.fromString('1234.56') };
  const sql = 'CREATE TABLE users(mongo_id TEXT PRIMARY KEY,colid INTEGER,document_ejson TEXT);\n' + backup.insert('users', document, 30);
  const encoded = execFileSync('sqlite3', [':memory:'], { input: sql + 'SELECT document_ejson FROM users;', encoding: 'utf8' }).trim();
  assert.equal(encoded, EJSON.stringify(document, { relaxed: false }));
  assert.equal(EJSON.parse(encoded).password, document.password);
  assert.throws(() => backup.insert('users;DROP TABLE x', document, 30));
  assert.throws(() => backup.insert('users', { ...document, colid: 31 }, 30));
});
test('export reads every scoped raw document, emits valid empty SQL and closes cursors', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'db-backup-test-'));
  try {
    for (const count of [0, 601]) {
      let closed = false;
      const dataset = { table: 'examroll', title: 'Examroll', model: () => ({ collection: { name: 'conductexamrollds', find(query) {
        assert.deepEqual(query, { colid: 30 });
        return { sort() { return this; }, batchSize() { return this; }, async *[Symbol.asyncIterator]() { for (let i = 0; i < count; i++) yield { _id: String(i), colid: 30, extraField: 'raw' }; }, async close() { closed = true; } };
      } } }) };
      const result = await backup.exportDataset(dataset, directory, 30, new AbortController().signal);
      assert.equal(result.rows, count); assert.equal(closed, true); assert.match(result.sha256, /^[a-f0-9]{64}$/);
      const sql = await fs.readFile(path.join(directory, result.filename), 'utf8');
      assert.equal(Number(execFileSync('sqlite3', [':memory:'], { input: sql + 'SELECT COUNT(*) FROM examroll;', encoding: 'utf8' }).trim()), count);
    }
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
});
