const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const service = require('../services/studentUploadFormat1');
function setup(existing = null, awsFails = false) {
  const routes = {}, writes = [], queries = [], uploads = [];
  let validations = 0;
  class User {
    constructor(values) { Object.assign(this, values); this._id = 'new-student'; }
    set(values) { Object.assign(this, values); }
    async validate() { validations++; }
    async save() { writes.push({ ...this }); }
    static find(query) { queries.push(query); return { limit: async () => existing ? [existing] : [] }; }
    static async findOne(query) { queries.push(query); return existing; }
    static async exists(query) { queries.push(query); return false; }
    static async deleteMany(query) { queries.push(query); return { deletedCount: 1 }; }
    static async aggregate(pipeline) { queries.push(pipeline); return [{ _id: 'BCA' }]; }
  }
  if (existing) { Object.setPrototypeOf(existing, User.prototype); }
  const router = { get: (url, ...handlers) => { routes[`GET ${url}`] = handlers; }, post: (url, ...handlers) => { routes[`POST ${url}`] = handlers; }, use() {} };
  const multer = () => ({ single: () => () => {} }); multer.memoryStorage = () => ({});
  const AWS = { S3: function () { this.putObject = value => ({ promise: async () => { uploads.push(value); if (awsFails) throw new Error('AWS unavailable'); } }); this.deleteObject = () => ({ promise: async () => {} }); } };
  const config = { findOne(query) { queries.push(query); return { lean: async () => ({ username: 'key', password: 'secret', bucket: 'photos', region: 'ap-south-1' }) }; } };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../controllers/studentuploadformat1ctlrds.js'), 'utf8'), {
    module, exports: module.exports, Buffer, require: name => name === 'express' ? { Router: () => router } : name === 'multer' ? multer : name === 'aws-sdk' ? AWS : name === '../Models/user' ? User : name === '../Models/awsconfig' ? config : name === '../Models/insdetails' ? { findOne: () => ({ select: () => ({ lean: async () => ({ institutionname: 'Sample College' }) }) }) } : ['../Models/regulationmasterds', '../Models/semestermasterds'].includes(name) ? {} : name === '../services/studentUploadFormat1' ? service : require(name)
  });
  async function call(url, body, user, method = 'POST') { let status = 200, data; await routes[`${method} ${url}`].at(-1)({ body: method === 'POST' ? body : {}, query: method === 'GET' ? body : {}, user }, { status(value) { status = value; return this; }, json(value) { data = value; } }); return { status, data }; }
  return { call, writes, queries, uploads, validated: () => validations };
}
const context = { academicyear: '2026-27', program: 'BCA', programcode: '012', semester: '1', section: 'A' };
const body = { colid: 42, name: 'Student', regno: 'R1', contact: '9000000000', feecategory: 'GQ', aadhar: '001234567890', context, defaultPassword: 'Initial123!' };
test('new students save workbook fields, academic context and institution without requiring email in the sheet', async () => {
  const app = setup(), response = await app.call('/save', body);
  assert.equal(response.status, 200); assert.equal(app.writes.length, 1);
  assert.equal(app.writes[0].colid, 42); assert.equal(app.writes[0].role, 'Student'); assert.equal(app.writes[0].aadhar, '001234567890');
  assert.equal(app.writes[0].phone, '9000000000'); assert.equal(app.writes[0].feecategory, 'GQ'); assert.equal(app.writes[0].admissionyear, '2026-27');
  assert.equal(app.writes[0].email, 'R1@samplecollege'); assert.equal(app.writes[0].password, 'Initial123!');
});
test('existing students match colid and regno and retain email/password/photo when photo is blank', async () => {
  const app = setup({ _id: 's1', email: 'existing@example.com', password: 'keep', photo: 'https://example.com/old.jpg' });
  const response = await app.call('/save', { ...body, context: undefined, photo: '', email: 'attacker@example.com', role: 'All', password: 'overwrite' });
  assert.equal(response.data.action, 'Updated'); assert.equal(app.queries[0].colid, 42); assert.equal(app.queries[0].regno, 'R1'); assert.equal(app.queries[0].role, 'Student');
  assert.equal(app.writes[0].email, 'existing@example.com'); assert.equal(app.writes[0].password, 'keep'); assert.equal(app.writes[0].photo, 'https://example.com/old.jpg');
});
test('AWS success persists URL; AWS failure does not save the student', async () => {
  const embeddedPhoto = { base64: Buffer.from([255,216,255,0,1,2,3]).toString('base64') };
  const success = setup(); await success.call('/save', { ...body, embeddedPhoto }); assert.match(success.writes[0].photo, /^https:\/\/photos.s3.ap-south-1.amazonaws.com\/42\/student-photos\//); assert.equal(success.uploads.length, 1);
  const failure = setup(null, true); const response = await failure.call('/save', { ...body, embeddedPhoto }); assert.equal(response.status, 500); assert.equal(failure.writes.length, 0);
});
test('reimport replaces only the old generated placeholder email', async () => {
  const app = setup({ _id: 's1', email: 'old.42@student.invalid', password: 'keep' });
  await app.call('/save', body);
  assert.equal(app.writes[0].email, 'R1@samplecollege'); assert.equal(app.writes[0].password, 'keep');
});
test('invalid defaults and institution mismatch block writes; deletes are scoped', async () => {
  const app = setup(); assert.equal((await app.call('/save', { ...body, defaultPassword: '' })).status, 400);
  assert.equal((await app.call('/save', body, { colid: 99 })).status, 400); assert.equal(app.writes.length, 0);
  await app.call('/delete', { colid: 42, ids: ['s1'] }); const query = app.queries.at(-1); assert.equal(query.colid, 42); assert.equal(query.role, 'Student');
});
test('worksheet preview IDs are never treated as MongoDB student IDs', async () => {
  const app = setup();
  const response = await app.call('/save', { ...body, id: '1-2', rowNumber: 2, sheet: 'BCA 25-26' });
  assert.equal(response.status, 200); assert.equal(response.data.action, 'Created');
  assert.equal(app.queries[0].regno, 'R1'); assert.equal(app.queries[0]._id, undefined);
});
test('manual Add student refuses to overwrite an existing registration number', async () => {
  const app = setup({ _id: 's1', email: 'existing@example.com', name: 'Existing Student' });
  const response = await app.call('/save', { ...body, createOnly: true });
  assert.equal(response.status, 400); assert.match(response.data.message, /already exists/); assert.equal(app.writes.length, 0);
  const fresh = setup(); assert.equal((await fresh.call('/save', { ...body, createOnly: true })).data.action, 'Created');
});
test('filter dropdown values are institution scoped, searchable, and exclude their own filter', async () => {
  const app = setup();
  const response = await app.call('/filter-options', { colid: 42, field: 'program', search: 'BC', filters: JSON.stringify([{ field: 'program', value: 'Old' }, { field: 'semester', value: '1' }]) }, undefined, 'GET');
  assert.equal(response.status, 200); assert.equal(response.data.options[0], 'BCA');
  const match = app.queries[0][0].$match;
  assert.equal(match.colid, 42); assert.equal(match.role, 'Student'); assert.equal(match.program.$regex, 'BC');
  assert.equal(match.$and.length, 1); assert.equal(String(match.$and[0].semester), '/1/i');
  assert.equal((await app.call('/filter-options', { colid: 42, field: 'password' }, undefined, 'GET')).status, 400);
});
