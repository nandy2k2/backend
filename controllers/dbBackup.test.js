const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const fs = require('node:fs/promises');
const path = require('node:path');
const JSZip = require('jszip');
const jwt = require('jsonwebtoken');
const router = require('./dbBackup');
const backup = require('../services/dbBackup');
const session = require('../services/linkedInstitutionSession');
const handler = router.stack.find(layer => layer.route?.path === '/download').route.stack[0].handle;
class Response extends PassThrough {
  constructor() { super(); this.headers = {}; this.statusCode = 200; }
  set(headers) { Object.assign(this.headers, headers); return this; }
  status(code) { this.statusCode = code; return this; }
  sendStatus(code) { this.statusCode = code; this.end(); return this; }
  removeHeader(key) { delete this.headers[key]; }
  json(data) { this.data = data; this.end(JSON.stringify(data)); return this; }
}
test('download produces four scoped SQL files, manifest and README and cleans temporary files', async () => {
  const original = backup.exportDataset; let directory, calls = [];
  backup.exportDataset = async (dataset, dir, colid) => {
    directory = dir; calls.push([dataset.table, colid]);
    const filename = dataset.table + '.sql'; await fs.writeFile(path.join(dir, filename), 'BEGIN; COMMIT;');
    return { filename, rows: 0, table: dataset.table };
  };
  try {
    const req = new EventEmitter(); req.actor = { colid: 30, email: 'admin@test' }; req.body = { colid: 999 };
    const res = new Response(), chunks = []; res.on('data', data => chunks.push(data));
    await handler(req, res);
    const zip = await JSZip.loadAsync(Buffer.concat(chunks));
    assert.deepEqual(Object.keys(zip.files).sort(), ['README.txt', 'examroll.sql', 'fee_configuration.sql', 'fees_ledger.sql', 'manifest.json', 'users.sql'].sort());
    const manifest = JSON.parse(await zip.file('manifest.json').async('string'));
    assert.equal(manifest.colid, 30); assert.equal(manifest.files.length, 4); assert.equal(manifest.consistentSnapshot, false);
    assert.ok(calls.every(([, colid]) => colid === 30)); assert.match(res.headers['Content-Disposition'], /db-backup-colid-30/); assert.equal(res.headers['Cache-Control'], 'no-store');
    await assert.rejects(fs.stat(directory));
  } finally { backup.exportDataset = original; }
});
test('export failure returns an error without a ZIP and removes temporary data', async () => {
  const original = backup.exportDataset; let directory;
  backup.exportDataset = async (_, dir) => { directory = dir; throw Error('Database unavailable'); };
  try {
    const req = new EventEmitter(); req.actor = { colid: 30 };
    const res = new Response(); res.resume(); await handler(req, res);
    assert.equal(res.statusCode, 500); assert.match(res.data.message, /could not be completed/); await assert.rejects(fs.stat(directory));
  } finally { backup.exportDataset = original; }
});
test('public-purpose and student sessions cannot download backups', async () => {
  const originals = [jwt.verify, session.actor]; let next = 0;
  try {
    jwt.verify = () => ({ purpose: 'public' }); let res = new Response(); res.resume(); await router.stack[0].handle({ get: () => '' }, res, () => next++); assert.equal(res.statusCode, 401);
    jwt.verify = () => ({}); session.actor = async () => ({ colid: 30, role: 'Student' }); res = new Response(); res.resume(); await router.stack[0].handle({ get: () => '' }, res, () => next++); assert.equal(res.statusCode, 403); assert.equal(next, 0);
  } finally { [jwt.verify, session.actor] = originals; }
});
test('staff require this page grant and user-specific exclusions are respected', async () => {
  const Menu = require('../Models/menuaccessds'), Exclusion = require('../Models/userPageExclusion'), Additional = require('../services/additionalAccess');
  const originals = [jwt.verify, session.actor, Menu.exists, Exclusion.exists, Additional.hasPage]; let next = 0;
  try {
    jwt.verify = () => ({}); session.actor = async () => ({ _id: 'staff', colid: 30, role: 'Faculty' });
    Additional.hasPage = async () => false; Menu.exists = async query => { assert.equal(query.colid, 30); assert.ok(['/settings-db-backup', '/menu-system/db-backup'].includes(query.path)); return false; };
    let res = new Response(); res.resume(); await router.stack[0].handle({ get: () => '' }, res, () => next++); assert.equal(res.statusCode, 403);
    Menu.exists = async () => true; Exclusion.exists = async () => true;
    res = new Response(); res.resume(); await router.stack[0].handle({ get: () => '' }, res, () => next++); assert.equal(res.statusCode, 403);
    Exclusion.exists = async () => false;
    res = new Response(); res.resume(); await router.stack[0].handle({ get: () => '' }, res, () => next++); assert.equal(next, 1);
  } finally { [jwt.verify, session.actor, Menu.exists, Exclusion.exists, Additional.hasPage] = originals; }
});
