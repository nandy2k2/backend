const test = require('node:test'), assert = require('node:assert/strict');
const { Workflow, WorkflowAssignment, ApprovalRequest } = require('../Models/crm2docapprovalds');
const approval = require('../services/crm2DocApproval');
const chain = v => ({ sort() { return this; }, select() { return this; }, limit() { return this; }, lean: async () => v, then: (f, r) => Promise.resolve(v).then(f, r) });
const saved = []; const stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });
const queued = [];
test.beforeEach(() => { queued.length = 0; stub(approval.alerts, 'queue', (event, row) => queued.push([event, row.currentstep, row.status])); });
const now = new Date('2026-12-20T10:00:00Z');
const W = { _id: 'w1', name: 'UG docs', status: 'Active', documenttypes: ['Class 12 marksheet'], steps: [
  { name: 'Counsellor check', approvertype: 'User', approver: 'Ravi@X', approvername: 'Ravi', days: 1, mandatory: true },
  { name: 'Optional review', approvertype: 'Role', approver: 'Admission', days: 2, mandatory: false },
  { name: 'Principal', approvertype: 'User', approver: 'meera@x', approvername: 'Meera', days: 3, mandatory: true }] };
const lead = { _id: 'L1', colid: 30, name: 'Asha', email: 'asha@x', phone: '98', programsinterested: [{ academicyear: '2026-27', programcode: 'MBA', program: 'MBA' }],
  documents: [{ documentname: 'Class 12 marksheet', url: 'https://s3/a.pdf' }, { documentname: 'Photo ID', url: 'https://s3/b.jpg' }] };

test('new documents get a request from the program workflow that covers their type; removed pending documents are withdrawn', async () => {
  let inserted, withdrawnQuery;
  stub(ApprovalRequest, 'find', () => chain([{ _id: 'r0', url: 'https://s3/old.pdf', status: 'Pending' }]));
  stub(ApprovalRequest, 'updateMany', async q => { withdrawnQuery = q; return { modifiedCount: 1 }; });
  stub(WorkflowAssignment, 'find', () => chain([{ workflowid: 'w1', academicyear: '2026-27', programcode: 'mba', program: 'MBA' }]));
  stub(Workflow, 'find', () => chain([W]));
  stub(ApprovalRequest, 'insertMany', async rows => { inserted = rows; return rows; });
  const r = await approval.syncLeadDocuments(lead, now);
  assert.deepEqual(r, { created: 1, withdrawn: 1 });
  assert.deepEqual(withdrawnQuery._id.$in, ['r0']);
  assert.equal(inserted.length, 1); // Photo ID is not covered by this workflow
  const row = inserted[0];
  assert.equal(row.url, 'https://s3/a.pdf'); assert.equal(row.colid, 30); assert.equal(row.programcode, 'MBA');
  assert.deepEqual(row.steps.map(s => s.status), ['Pending', 'Waiting', 'Waiting']);
  assert.equal(row.currentapprover, 'ravi@x'); assert.equal(row.currentdue.toISOString(), '2026-12-21T10:00:00.000Z');
  assert.deepEqual(queued, [['step', 0, 'Pending']]); // first approver is emailed
});

test('no assigned workflow means no request, and already known documents are not duplicated', async () => {
  stub(ApprovalRequest, 'find', () => chain([{ url: 'https://s3/a.pdf', status: 'Approved' }]));
  stub(WorkflowAssignment, 'find', () => chain([]));
  let called = false; stub(ApprovalRequest, 'insertMany', async () => { called = true; return []; });
  assert.deepEqual(await approval.syncLeadDocuments(lead, now), { created: 0, withdrawn: 0 });
  assert.equal(called, false);
});

function request(extra = {}) {
  const steps = W.steps.map((s, i) => ({ ...s, approver: s.approvertype === 'User' ? s.approver.toLowerCase() : s.approver, status: i === 0 ? 'Pending' : 'Waiting' }));
  return { _id: 'R1', colid: 30, status: 'Pending', currentstep: 0, steps, ...extra };
}
function store(row) {
  const state = { row };
  stub(ApprovalRequest, 'findOne', () => chain(state.row));
  stub(ApprovalRequest, 'findOneAndUpdate', (q, u) => { if (state.row.status !== q.status || state.row.currentstep !== q.currentstep) return chain(null); state.row = { ...state.row, ...u.$set }; return chain(state.row); });
  return state;
}

test('only the current approver can act; approve moves to the next step with a new due date', async () => {
  const s = store(request());
  await assert.rejects(approval.act('R1', { colid: 30, email: 'other@x', role: 'Admission' }, { action: 'approve' }, { now }), /waiting for Ravi/);
  const r = await approval.act('R1', { colid: 30, email: 'RAVI@x', name: 'Ravi', role: 'Counsellor' }, { action: 'approve', remarks: 'ok' }, { now });
  assert.equal(r.currentstep, 1); assert.equal(r.steps[0].status, 'Approved'); assert.equal(r.steps[0].actedby, 'ravi@x');
  assert.equal(r.steps[1].status, 'Pending'); assert.equal(r.currentapprovertype, 'Role'); assert.equal(r.currentapprover, 'admission');
  assert.equal(r.currentdue.toISOString(), '2026-12-22T10:00:00.000Z');
  // role step: anyone with the role
  await assert.rejects(approval.act('R1', { colid: 30, email: 'x@x', role: 'Admission' }, { action: 'skip' }, { now }), /admins can skip/);
  const skipped = await approval.act('R1', { colid: 30, email: 'boss@x', role: 'Admin' }, { action: 'skip' }, { admin: true, now });
  assert.equal(skipped.steps[1].status, 'Skipped'); assert.equal(skipped.currentapprover, 'meera@x');
  await assert.rejects(approval.act('R1', { colid: 30, email: 'boss@x', role: 'Admin' }, { action: 'skip' }, { admin: true, now }), /mandatory/);
  const done = await approval.act('R1', { colid: 30, email: 'meera@x', role: 'Principal' }, { action: 'approve' }, { now });
  assert.equal(done.status, 'Approved'); assert.equal(done.currentapprover, ''); assert.ok(done.completedat);
  await assert.rejects(approval.act('R1', { colid: 30, email: 'meera@x' }, { action: 'approve' }, { now }), /already approved/);
  assert.equal(s.row.status, 'Approved');
  assert.deepEqual(queued.map(q => q[0]), [...queued.slice(0, -1).map(() => 'step'), 'approved']); // next approvers, then the lead
});

test('send back needs remarks and ends the request; a stale action is refused', async () => {
  store(request());
  const ravi = { colid: 30, email: 'ravi@x', role: 'Counsellor' };
  await assert.rejects(approval.act('R1', ravi, { action: 'sendback', remarks: '' }, { now }), /what the lead should fix/);
  const r = await approval.act('R1', ravi, { action: 'sendback', remarks: 'Blurred scan, upload again' }, { now });
  assert.equal(r.status, 'Sent back'); assert.equal(r.steps[0].remarks, 'Blurred scan, upload again');
  assert.deepEqual(queued.at(-1)[0], 'sentback');
  store(request());
  stub(ApprovalRequest, 'findOneAndUpdate', () => chain(null));
  await assert.rejects(approval.act('R1', ravi, { action: 'approve' }, { now }), /Someone else acted/);
});
