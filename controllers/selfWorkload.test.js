const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
const logic = require('../services/selfWorkload');
const oid = n => n.toString(16).padStart(24, '0'), facultyid = oid(1), approver1 = oid(2), approver2 = oid(3);
const clone = value => JSON.parse(JSON.stringify(value));
function matches(row, q) {
  return Object.entries(q).every(([f, v]) => f === '$or' ? v.some(q => matches(row, q)) : f === '$and' ? v.every(q => matches(row, q)) :
    v instanceof RegExp ? v.test(String(row[f] || '')) : v && typeof v === 'object' ? ('$in' in v ? v.$in.map(String).includes(String(row[f])) : '$ne' in v ? String(row[f]) !== String(v.$ne) : true) : String(row[f]) === String(v));
}
function harness({ enabled = true, fail = false } = {}) {
  const state = { actorid: facultyid, requests: [], workload: [], receipts: [], notifications: [], fail };
  const people = [
    { _id: facultyid, name: 'Faculty A', email: 'faculty@test', department: 'Computing', role: 'All', status: 1 },
    { _id: approver1, name: 'Department head', email: 'head@test', role: 'All', status: 1 },
    { _id: approver2, name: 'Principal', email: 'principal@test', role: 'All', status: 1 }
  ];
  const courses = [1, 2].map(n => ({ _id: oid(10 + n), colid: 30, academicyear: '2026-27', regulation: 'R1', program: 'BSc', programcode: 'BSC', type: 'Major', subject: 'Computing', semester: '1', course: 'Course ' + n, coursecode: 'C' + n, coursetype: 'Theory', status: 'Active' }));
  const flow = { _id: oid(20), colid: 30, name: 'Workload approval', active: enabled ? 'Yes' : 'No', revision: 0, levels: [{ userid: approver1, title: 'Department' }, { userid: approver2, title: 'Principal' }] };
  const chain = value => ({ select() { return this; }, session() { return this; }, sort() { return this; }, lean: async () => value, then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); } });
  class Request {
    constructor(data) {
      Object.defineProperty(this, '_rows', { value: [], writable: true, enumerable: false });
      Object.defineProperty(this, 'rows', { enumerable: true, get() { return this._rows; }, set(value) { this._rows = value.map((r, i) => ({ _id: r._id || oid(100 + i), ...r })); } });
      Object.assign(this, { _id: oid(50 + state.requests.length), rows: [], history: [], levels: [], attempt: 0, step: 0, revision: 0, status: 'Draft' }, clone(data));
    }
    toObject() { return clone(this); }
    async save() { const i = state.requests.findIndex(r => r._id === this._id); if (i < 0) state.requests.push(clone(this)); else state.requests[i] = clone(this); }
    static findOne(q) { const row = state.requests.find(r => matches(r, q)); return chain(row ? new Request(row) : null); }
    static find(q) { return chain(state.requests.filter(r => matches(r, q)).map(clone)); }
  }
  const models = {
    Workflow: { find(q) { return chain(matches(flow, q) ? [flow] : []); }, async updateOne() { return { modifiedCount: 1 }; } }, Request,
    Lock: { init: async () => {}, updateOne: async () => ({ modifiedCount: 1 }) },
    Publication: { init: async () => {}, exists(q) { return chain(state.receipts.find(r => matches(r, q))); }, async create(rows) { state.receipts.push(...clone(rows)); return rows; } }
  };
  const router = { routes: {}, get(p, f) { this.routes['GET ' + p] = f; }, post(p, f) { this.routes['POST ' + p] = f; } };
  const modules = {
    express: { Router: () => router }, jsonwebtoken: { verify: () => ({ user: 'actor@test' }) },
    mongoose: { isValidObjectId: v => /^[0-9a-f]{24}$/.test(v), startSession: async () => ({ async withTransaction(fn) { const before = clone(state); try { return await fn(); } catch (e) { Object.assign(state, before); throw e; } }, async endSession() {} }) },
    multer: Object.assign(() => ({ single: () => {} }), { memoryStorage: () => ({}) }),
    '../Models/selfworkloadds': models,
    '../Models/user': { findOne(q) { return chain(people.find(p => matches({ ...p, colid: 30 }, q))); }, find(q) { return chain(people.filter(p => matches({ ...p, colid: 30 }, q))); } },
    '../Models/regulationcoursemapds': { findOne(q) { return chain(courses.find(c => matches(c, q))); } },
    '../Models/syllabusds': { distinct: () => chain(['M1']) },
    '../Models/workloadassignmentds': {
      exists(q) { return chain(state.workload.find(r => matches(r, q))); },
      async create(rows) { if (state.fail && state.workload.length) throw Error('Workload storage failed'); const result = rows.map(r => ({ _id: oid(200 + state.workload.length), ...clone(r) })); state.workload.push(...result); return result; }
    },
    '../services/selfWorkload': logic,
    '../services/linkedInstitutionSession': { actor: async () => ({ _id: state.actorid, colid: 30 }) },
    '../Models/userPageExclusion': { exists: async () => false }, '../Models/menuaccessds': { exists: async () => false }, '../services/additionalAccess': { hasPage: async () => false },
    '../Models/userinboxnotification': { create: async d => state.notifications.push(d) }
  };
  const context = { require: name => { if (!modules[name]) throw Error('Unexpected dependency ' + name); return modules[name]; }, module: { exports: {} }, process: { env: { JWT_SECRET: 'test' } }, Date, Map, Set, console };
  vm.runInNewContext(fs.readFileSync(require.resolve('./selfWorkload'), 'utf8'), context);
  async function post(path, body, params = {}) {
    const res = { code: 200, set() {}, status(c) { this.code = c; return this; }, sendStatus(c) { this.code = c; return this; }, json(b) { this.body = clone(b); return this; } };
    await router.routes['POST ' + path]({ body, query: {}, params, get: () => 'Bearer test' }, res); return res;
  }
  const submission = { requestkey: 'unique-client-key', submit: true, colid: 99, facultyemail: 'forged@test', rows: courses.map(c => ({ coursemapid: c._id, modules: ['M1'], hoursperweek: 4 })) };
  return { state, people, courses, submission, post };
}
test('enabled workflow keeps pending requests outside active workload until final approval', async () => {
  const h = harness(); let r = await h.post('/save', h.submission); assert.equal(r.code, 200, r.body?.message);
  assert.equal(h.state.requests[0].status, 'Pending approval'); assert.equal(h.state.workload.length, 0); assert.equal(h.state.requests[0].colid, 30); assert.equal(h.state.requests[0].facultyemail, 'faculty@test');
  h.state.actorid = approver1; r = await h.post('/requests/:id/review', { revision: 1, decision: 'Approved', documents: [], text: 'Department checked' }, { id: h.state.requests[0]._id });
  assert.equal(r.code, 200, r.body?.message); assert.equal(h.state.workload.length, 0);
  h.state.actorid = approver2; r = await h.post('/requests/:id/review', { revision: 2, decision: 'Approved', documents: [], text: 'Approved' }, { id: h.state.requests[0]._id });
  assert.equal(r.code, 200, r.body?.message); assert.equal(h.state.requests[0].status, 'Approved'); assert.equal(h.state.workload.length, 2); assert.equal(h.state.receipts.length, 2);
  assert.ok(h.state.workload.every(w => w.status === 'Active' && w.facultyemail === 'faculty@test' && w.colid === 30));
  r = await h.post('/requests/:id/review', { revision: 2, decision: 'Approved' }, { id: h.state.requests[0]._id }); assert.equal(r.code, 409); assert.equal(h.state.workload.length, 2);
});
test('disabled workflow activates immediately, replay and another request cannot duplicate assignment', async () => {
  const h = harness({ enabled: false }); let r = await h.post('/save', h.submission); assert.equal(r.code, 200, r.body?.message); assert.equal(h.state.workload.length, 2); assert.equal(h.state.requests[0].approvalmode, 'Not required');
  r = await h.post('/save', h.submission); assert.equal(r.code, 200); assert.equal(h.state.workload.length, 2);
  r = await h.post('/save', { ...h.submission, requestkey: 'different-key' }); assert.equal(r.code, 400); assert.match(r.body.message, /already assigned/); assert.equal(h.state.workload.length, 2); assert.equal(h.state.requests.length, 1);
});
test('failure during final multi-course publication rolls back all active rows and approval', async () => {
  const h = harness({ fail: true }); await h.post('/save', h.submission); h.state.actorid = approver1;
  await h.post('/requests/:id/review', { revision: 1, decision: 'Approved', documents: [] }, { id: h.state.requests[0]._id }); h.state.actorid = approver2;
  const r = await h.post('/requests/:id/review', { revision: 2, decision: 'Approved', documents: [] }, { id: h.state.requests[0]._id });
  assert.equal(r.code, 400); assert.equal(h.state.requests[0].status, 'Pending approval'); assert.equal(h.state.requests[0].revision, 2); assert.equal(h.state.workload.length, 0); assert.equal(h.state.receipts.length, 0);
});
test('existing admin assignment is never overwritten during final approval', async () => {
  const h = harness(); await h.post('/save', h.submission); h.state.actorid = approver1;
  await h.post('/requests/:id/review', { revision: 1, decision: 'Approved', documents: [] }, { id: h.state.requests[0]._id });
  const admin = { ...h.courses[0], facultyemail: 'FACULTY@test', hoursperweek: 9, modules: ['Admin module'] }; h.state.workload.push(clone(admin)); h.state.actorid = approver2;
  const r = await h.post('/requests/:id/review', { revision: 2, decision: 'Approved', documents: [] }, { id: h.state.requests[0]._id });
  assert.equal(r.code, 400); assert.deepEqual(h.state.workload, [admin]); assert.equal(h.state.requests[0].status, 'Pending approval');
});
test('rejection publishes nothing; only current approver can act', async () => {
  const h = harness(); await h.post('/save', h.submission);
  let r = await h.post('/requests/:id/review', { revision: 1, decision: 'Approved', documents: [] }, { id: h.state.requests[0]._id }); assert.equal(r.code, 400);
  h.state.actorid = approver1; r = await h.post('/requests/:id/review', { revision: 1, decision: 'Rejected', text: 'Please correct hours', documents: [] }, { id: h.state.requests[0]._id });
  assert.equal(r.code, 200); assert.equal(h.state.requests[0].status, 'Rejected'); assert.equal(h.state.workload.length, 0); assert.equal(h.state.requests[0].history.at(-1).text, 'Please correct hours');
});
test('student and unauthorized faculty are blocked; drafts and invalid modules publish nothing', async () => {
  for (const role of ['Student', 'Faculty']) { const h = harness(); h.people[0].role = role; assert.equal((await h.post('/save', h.submission)).code, 403); assert.equal(h.state.workload.length, 0); }
  let h = harness({ enabled: false }); assert.equal((await h.post('/save', { ...h.submission, submit: false })).code, 200); assert.equal(h.state.requests[0].status, 'Draft'); assert.equal(h.state.workload.length, 0);
  h = harness(); const r = await h.post('/save', { ...h.submission, rows: [{ ...h.submission.rows[0], modules: ['Unknown module'] }] }); assert.equal(r.code, 400); assert.equal(h.state.requests.length, 0);
});
