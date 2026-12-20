const test = require('node:test'), assert = require('node:assert/strict');
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
const jwt = require('jsonwebtoken');
const router = require('../controllers/crm2docapprovalctlrds');
const User = require('../Models/user'), Program = require('../Models/mprograms'), { masterModels } = require('../Models/crm2ds');
const { Workflow, WorkflowAssignment: Assign, ApprovalRequest } = require('../Models/crm2docapprovalds');
const Menu = require('../Models/menuaccessds'), Excl = require('../Models/userPageExclusion'), extra = require('../services/additionalAccess');
const chain = v => ({ sort() { return this; }, select() { return this; }, limit() { return this; }, lean: async () => v, then: (f, r) => Promise.resolve(v).then(f, r) });
const saved = []; const stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });
const WF = '65a1b2c3d4e5f60718293a4b';
const handle = (method, path) => router.stack.find(l => l.route?.path === path && l.route.methods[method]).route.stack[0].handle;
const call = async (method, path, { params = {}, body = {} } = {}) => {
  const res = { code: 200, set() { return this; }, status(c) { this.code = c; return this; }, json(d) { this.data = d; return this; } };
  await handle(method, path)({ params, query: {}, body: { token: jwt.sign({ colid: 30, user: 'boss@x' }, process.env.JWT_SECRET), ...body }, get: () => '' }, res);
  return res;
};
function staff({ allowed = true, role = 'Admin' } = {}) {
  stub(User, 'findOne', () => chain({ _id: 'u1', colid: 30, role, email: 'boss@x', name: 'Boss' }));
  stub(Menu, 'exists', async q => allowed && q.path === '/crm2-lead-doc-approval'); stub(Excl, 'exists', async () => null); stub(extra, 'hasPage', async () => false);
}

test('without page access the API refuses with a clear message', async () => {
  staff({ allowed: false });
  const r = await call('get', '/workflows');
  assert.equal(r.code, 403); assert.match(r.data.message, /crm2-lead-doc-approval/);
});

test('options merge programs across years and list staff approvers, roles and document types', async () => {
  staff();
  stub(Program, 'find', () => chain([{ program: 'MBA', programcode: 'MBA', year: '2025-26' }, { program: 'MBA', programcode: 'mba', year: '2026-27' }, { program: 'MCA', programcode: 'MCA', year: '2026-27' }]));
  stub(User, 'find', () => chain([{ name: 'Ravi', email: 'Ravi@X', role: 'Counsellor' }, { name: 'Root', email: 'root@x', role: 'Sysadmin' }]));
  stub(masterModels.document, 'find', () => chain([{ name: 'Class 12 marksheet' }]));
  const r = await call('get', '/options');
  assert.deepEqual(r.data.years, ['2026-27', '2025-26']);
  assert.equal(r.data.programs.length, 2); assert.deepEqual(r.data.programs.find(p => p.program === 'MBA').years, ['2025-26', '2026-27']);
  assert.deepEqual(r.data.roles, ['Counsellor']); assert.equal(r.data.users[0].email, 'ravi@x'); assert.deepEqual(r.data.documenttypes, ['Class 12 marksheet']);
});

test('saving a workflow validates steps, checks user approvers and numbers the steps', async () => {
  staff(); let created;
  stub(User, 'find', () => chain([{ email: 'ravi@x', name: 'Ravi' }]));
  stub(Workflow, 'create', async row => { created = row; return { toObject: () => ({ ...row, _id: WF }) }; });
  stub(Assign, 'aggregate', async () => []); stub(ApprovalRequest, 'aggregate', async () => []);
  let r = await call('post', '/workflows/save', { body: { name: 'UG docs', steps: [] } });
  assert.equal(r.code, 400); assert.match(r.data.message, /at least one/);
  r = await call('post', '/workflows/save', { body: { name: 'UG docs', steps: [{ name: 'Check', approvertype: 'User', approver: 'nobody@x' }] } });
  assert.match(r.data.message, /not a staff user/);
  r = await call('post', '/workflows/save', { body: { name: 'UG docs', steps: [{ name: 'Check', approvertype: 'Role', approver: 'Student' }] } });
  assert.match(r.data.message, /cannot approve/);
  r = await call('post', '/workflows/save', { body: { name: '  UG  Docs ', documenttypes: ['Aadhaar', 'Aadhaar'], steps: [{ name: 'Counsellor check', approvertype: 'User', approver: 'RAVI@x', days: 1 }, { name: 'Admission office', approvertype: 'Role', approver: 'Admission', days: '' }] } });
  assert.equal(r.code, 200, JSON.stringify(r.data));
  assert.equal(created.colid, 30); assert.equal(created.namekey, 'ug docs'); assert.deepEqual(created.documenttypes, ['Aadhaar']);
  assert.deepEqual(created.steps.map(s => [s.order, s.approver, s.approvername, s.days]), [[1, 'ravi@x', 'Ravi', 1], [2, 'Admission', 'Admission', 2]]);
  assert.equal(r.data.data.stepcount, 2);
});

test('assigning to years x programs upserts each pair, reports moved ones, and a workflow in use cannot be deleted', async () => {
  staff(); let ops;
  stub(Workflow, 'exists', async () => true);
  stub(Assign, 'find', () => chain([{ workflowid: 'other', academicyear: '2026-27', programcode: 'MBA' }, { workflowid: WF, academicyear: '2026-27', programcode: 'MCA' }]));
  stub(Assign, 'bulkWrite', async o => { ops = o; });
  let r = await call('post', '/workflows/:id/assign', { params: { id: WF }, body: { academicyears: ['2026-27', '2025-26'], programs: [{ programcode: 'MBA', program: 'MBA' }, { programcode: 'MCA', program: 'MCA' }] } });
  assert.equal(r.code, 200, JSON.stringify(r.data));
  assert.equal(ops.length, 4); assert.equal(ops[0].updateOne.filter.colid, 30); assert.equal(ops[0].updateOne.upsert, true);
  assert.deepEqual([r.data.added, r.data.moved, r.data.unchanged], [2, 1, 1]);
  r = await call('post', '/workflows/:id/assign', { params: { id: WF }, body: { academicyears: [], programs: [{ programcode: 'MBA' }] } });
  assert.match(r.data.message, /academic year/);
  stub(Assign, 'countDocuments', async () => 3);
  r = await call('post', '/workflows/:id/delete', { params: { id: WF } });
  assert.equal(r.code, 409); assert.match(r.data.message, /3 programs/);
});

test('counselor document list shows only requests for leads assigned to them, with counts', async () => {
  stub(User, 'findOne', () => chain({ _id: 'u2', colid: 30, role: 'Counselor', email: 'riya@x', name: 'Riya' }));
  stub(Menu, 'exists', async q => q.path === '/crm2-counselor-dashboard-2'); stub(Excl, 'exists', async () => null); stub(extra, 'hasPage', async () => false);
  const { Lead } = require('../Models/crm2ds');
  let leadQ, reqQ;
  stub(Lead, 'distinct', async (f, q) => { leadQ = q; return ['L1']; });
  const past = new Date(Date.now() - 86400000);
  stub(ApprovalRequest, 'find', q => { reqQ = q; return chain([
    { _id: 'r1', leadid: 'L1', status: 'Pending', currentstep: 1, currentdue: past, steps: [{ name: 'Counselor check', status: 'Approved' }, { name: 'Registrar', approvername: 'Meera', status: 'Pending' }] },
    { _id: 'r2', leadid: 'L1', status: 'Sent back', currentstep: 0, steps: [{ name: 'Counselor check', status: 'Sent back', remarks: 'Blurred scan' }] },
    { _id: 'r3', leadid: 'L1', status: 'Approved', currentstep: 0, steps: [{ name: 'Counselor check', status: 'Approved' }] }]); });
  const r = await call('get', '/my-leads');
  assert.equal(r.code, 200, JSON.stringify(r.data));
  assert.ok(leadQ.counselloremail.test('RIYA@x') && !leadQ.counselloremail.test('priya@x'));
  assert.deepEqual(reqQ, { colid: 30, leadid: { $in: ['L1'] } });
  assert.deepEqual(r.data.counts, { total: 3, pending: 1, overdue: 1, approved: 1, sentback: 1, leads: 1 });
  assert.equal(r.data.data[0].stepname, 'Registrar'); assert.equal(r.data.data[0].approvername, 'Meera'); assert.equal(r.data.data[0].overdue, true);
  assert.equal(r.data.data[1].remarks, 'Blurred scan'); assert.equal(r.data.data[0].steps, undefined);
  saved.length = 0;
  stub(User, 'findOne', () => chain({ _id: 'u2', colid: 30, role: 'Counselor', email: 'riya@x' }));
  stub(Menu, 'exists', async () => false); stub(Excl, 'exists', async () => null); stub(extra, 'hasPage', async () => false);
  assert.equal((await call('get', '/my-leads')).code, 403);
});
