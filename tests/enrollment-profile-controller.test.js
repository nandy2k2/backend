const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const R = require('../services/enrollmentProfileRules');
function fixture({ failedDocument = false, sourceName = 'Before', final = true } = {}) {
  const student = { _id: 'student', colid: 30, role: 'Student', academicyear: '2026-27', programcode: 'P1', semester: '1', name: sourceName, customFields: { other: 'preserve' } };
  const track = (kind, approverid) => ({ kind, index: 0, status: 'Pending', levels: [{ level: 1, approverid, decision: 'Pending' }] });
  let state = { student, documents: [], request: { _id: 'request', colid: 30, ownerid: 'student', role: 'Student', academicyear: '2026-27', programcode: 'P1', semester: '1', status: 'Pending', revision: 0, changes: [{ field: 'name', label: 'Name', oldvalue: 'Before', newvalue: 'After' }], documents: [{ requirementid: 'required', assetid: 'asset', document: 'ID' }], tracks: [track('Documents', 'docs'), track('Profile', 'approver')], history: [] } };
  if (final) state.request.tracks[0].status = 'Approved';
  const query = value => ({ session() { return this; }, lean: async () => structuredClone(value) });
  const User = { schema: { paths: { name: { instance: 'String' } } }, findOne: () => query(state.student), updateOne: async (guard, update, options) => { assert(options.session); assert.equal(guard.colid, 30); assert.equal(guard.programcode, 'P1'); assert.equal(guard.name, 'Before'); Object.assign(state.student, update.$set); return { matchedCount: 1 }; } };
  const M = { Preferences: { findOne: () => query({ fields: [{ field: 'name', display: true, editable: true }] }) }, Request: { findOne: () => query(state.request), findOneAndUpdate: async (guard, update, options) => { assert(options.session); assert.equal(guard.revision, 0); Object.assign(state.request, update.$set); state.request.revision++; state.request.history.push(update.$push.history); return structuredClone(state.request); } }, ApprovedDocument: { updateOne: async (guard, update, options) => { assert(options.session); assert.equal(guard.colid, 30); if (failedDocument) throw Error('Storage write failed'); state.documents.push(update.$set); } } };
  const routes = {}, router = { use() {}, get(path, ...handlers) { routes[`GET ${path}`] = handlers.at(-1); }, post(path, ...handlers) { routes[`POST ${path}`] = handlers.at(-1); } };
  const session = { async withTransaction(fn) { const snapshot = structuredClone(state); try { await fn(); } catch (e) { state = snapshot; throw e; } }, async endSession() {} };
  const multer = () => ({}); multer.memoryStorage = () => ({});
  const mocks = { express: { Router: () => router }, jsonwebtoken: {}, mongoose: { startSession: async () => session, isValidObjectId: () => true }, multer, 'node:crypto': require('node:crypto'), '../Models/user': User, '../Models/usercustomfieldds': { find: () => query([]) }, '../Models/enrollmentProfileds': M, '../services/enrollmentProfileRules': R, '../Models/userPageExclusion': { exists: async () => false } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/enrollmentProfile'), 'utf8'), { require: name => { if (!(name in mocks)) throw Error(`Unexpected import: ${name}`); return mocks[name]; }, module: { exports: {} }, process, Buffer, console });
  async function review(body = {}) {
    let response, status = 200;
    await routes['POST /review']({ actor: { _id: 'approver', colid: 30, role: 'All', email: 'approver@example.com' }, body: { id: 'request', revision: 0, kind: 'Profile', action: 'Approve', comments: 'Checked', ...body } }, { status(value) { status = value; return this; }, json(value) { response = value; } });
    return { response, status };
  }
  return { review, state: () => state };
}
test('intermediate approval changes only staged request; live data remains untouched', async () => {
  const f = fixture({ final: false }); const result = await f.review(); assert.equal(result.status, 200); assert.equal(f.state().request.status, 'Pending'); assert.equal(f.state().student.name, 'Before'); assert.equal(f.state().documents.length, 0);
});
test('final approval narrowly updates profile and approved documents in the same transaction', async () => {
  const f = fixture(); const result = await f.review(); assert.equal(result.status, 200); assert.equal(f.state().request.status, 'Approved'); assert.equal(f.state().student.name, 'After'); assert.deepEqual(f.state().student.customFields, { other: 'preserve' }); assert.equal(f.state().documents.length, 1);
});
test('document failure rolls back live profile and approval decision together', async () => {
  const f = fixture({ failedDocument: true }); const result = await f.review(); assert.equal(result.status, 400); assert.match(result.response.message, /Storage write failed/); assert.equal(f.state().student.name, 'Before'); assert.equal(f.state().request.status, 'Pending'); assert.equal(f.state().request.revision, 0);
});
test('stale source values and stale review revisions cannot overwrite live profile', async () => {
  const f = fixture({ sourceName: 'Changed independently' }); assert.equal((await f.review()).status, 400); assert.equal(f.state().student.name, 'Changed independently'); assert.equal(f.state().documents.length, 0);
  const g = fixture(); assert.equal((await g.review({ revision: 99 })).status, 400); assert.equal(g.state().student.name, 'Before');
});
test('reject does not apply profile or document updates', async () => {
  const f = fixture(); assert.equal((await f.review({ action: 'Reject', comments: 'Incorrect details' })).status, 200); assert.equal(f.state().request.status, 'Rejected'); assert.equal(f.state().student.name, 'Before'); assert.equal(f.state().documents.length, 0);
});
