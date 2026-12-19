const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { EJSON } = require('bson');

const datasets = [
  { table: 'users', title: 'Users', model: () => require('../Models/user') },
  { table: 'fees_ledger', title: 'Student fees ledger', model: () => require('../Models/ledgerstud') },
  { table: 'fee_configuration', title: 'Fee configuration', model: () => require('../Models/fees') },
  { table: 'examroll', title: 'Examroll', model: () => require('../Models/conductexamrollds') }
];
const sqlText = value => `CAST(X'${Buffer.from(String(value), 'utf8').toString('hex')}' AS TEXT)`;
function insert(table, document, colid) {
  if (!datasets.some(item => item.table === table)) throw Error('Invalid backup table');
  if (Number(document.colid) !== colid) throw Error('Unexpected institution in backup data');
  return `INSERT INTO "${table}" (mongo_id, colid, document_ejson) VALUES (${sqlText(document._id)}, ${colid}, ${sqlText(EJSON.stringify(document, { relaxed: false }))});\n`;
}
async function exportDataset(dataset, directory, colid, signal) {
  if (signal?.aborted) throw Error('Backup cancelled');
  const filename = `${dataset.table}.sql`, location = path.join(directory, filename);
  const model = dataset.model();
  const cursor = model.collection.find({ colid }, { promoteValues: false }).sort({ _id: 1 }).batchSize(500);
  const cancel = () => { cursor.close().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  let count = 0;
  async function* statements() {
    try {
      yield `-- SQLite-compatible data export; MongoDB collection: ${model.collection.name}\n-- colid: ${colid}; all source fields preserved as canonical Extended JSON.\nBEGIN TRANSACTION;\nCREATE TABLE IF NOT EXISTS "${dataset.table}" (mongo_id TEXT PRIMARY KEY, colid INTEGER NOT NULL, document_ejson TEXT NOT NULL);\n`;
      for await (const document of cursor) {
        if (signal?.aborted) throw Error('Backup cancelled');
        yield insert(dataset.table, document, colid); count++;
      }
      yield 'COMMIT;\n';
    } finally { signal?.removeEventListener('abort', cancel); await cursor.close(); }
  }
  await pipeline(Readable.from(statements()), fs.createWriteStream(location, { mode: 0o600 }), { signal });
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(location)) hash.update(chunk);
  return { title: dataset.title, table: dataset.table, collection: model.collection.name, filename, rows: count, bytes: (await fsp.stat(location)).size, sha256: hash.digest('hex') };
}
const readme = `DB BACKUP - SQL DATA EXPORT

Contents: users.sql, fees_ledger.sql, fee_configuration.sql, examroll.sql,
and manifest.json (institution, export times, record counts, SHA-256 checksums).

Each SQL file is SQLite-compatible and creates one table with:
  mongo_id TEXT PRIMARY KEY, colid INTEGER, document_ejson TEXT.
Each source MongoDB document is preserved in document_ejson, using canonical
MongoDB Extended JSON, including nested/custom fields, ObjectIds, dates and
numeric BSON types. UTF-8 SQL literals are hex encoded so quotes, line breaks,
Unicode and control characters are preserved without SQL escaping ambiguity.

Example inspection in a NEW SQLite database:
  sqlite3 backup.sqlite < users.sql
  sqlite3 backup.sqlite 'SELECT mongo_id, colid, document_ejson FROM users LIMIT 1;'
Import the other files the same way. Existing rows are NOT overwritten.
An empty source collection still produces a valid SQL file and empty table.

This is a data export, NOT a native MongoDB database dump. It does not back up
indexes, application code, other collections, or the contents of AWS files;
stored document/file URLs are included. A MongoDB restore requires a separate
reviewed conversion using BSON EJSON.parse; there is no restore action here.
Collections are read sequentially from the logged-in institution, without any
eligibility, role, status or row-count filter. The export is not a single
point-in-time snapshot: concurrent changes may occur while it runs.

The users export includes stored passwords/authentication fields. Treat this
ZIP as confidential, store it securely and do not share it publicly.
`;
module.exports = { datasets, sqlText, insert, exportDataset, readme };
