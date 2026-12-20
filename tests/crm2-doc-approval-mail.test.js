const test = require('node:test'), assert = require('node:assert/strict');
const { Workflow, ApprovalRequest } = require('../Models/crm2docapprovalds');
const mail = require('../services/crm2DocApprovalMail');
const chain = v => ({ select() { return this; }, lean: async () => v, then: (f, r) => Promise.resolve(v).then(f, r) });
const saved = []; const stub = (o, k, f) => { saved.push([o, k, o[k]]); o[k] = f; };
let logged, sent;
test.beforeEach(() => {
  logged = []; sent = [];
  stub(ApprovalRequest, 'updateOne', async (q, u) => { logged.push(u.$push.emaillog.$each[0]); return {}; });
  stub(mail.deps, 'config', async () => ({ username: 'admissions@college.edu', password: 'x', smtp: 'smtp.college.edu' }));
  stub(mail.deps, 'send', async (config, m) => { sent.push(m); return {}; });
  stub(Workflow, 'findOne', () => chain({ notifyapprovers: true, notifylead: true, appurl: 'https://erp.college.edu' }));
  delete process.env.FRONTEND_URL;
});
test.afterEach(() => { while (saved.length) { const [o, k, f] = saved.pop(); o[k] = f; } });
const steps = [
  { name: 'Counsellor check', approvertype: 'User', approver: 'ravi@x.com', status: 'Approved', actedbyname: 'Ravi' },
  { name: 'Admission office', approvertype: 'Role', approver: 'Admission', status: 'Pending', dueat: new Date('2026-12-22T10:00:00Z') }];
const req = (extra = {}) => ({ _id: 'R1', colid: 30, workflowid: 'w1', leadname: 'Asha <b>Rao</b>', leademail: 'asha@x.com', documentname: 'Class 12 marksheet', program: 'MBA', academicyear: '2026-27', steps, currentstep: 1, status: 'Pending', ...extra });

test('a step alert goes to every user with the role, one email each, with a link to the review on the site', async () => {
  stub(mail.deps, 'roleEmails', async (colid, role) => { assert.equal(colid, 30); assert.equal(role, 'Admission'); return ['A@x.com', 'b@x.com', 'a@x.com', 'not-an-email']; });
  const r = await mail.notify('step', req());
  assert.equal(r.status, 'Sent'); assert.deepEqual(r.to, ['a@x.com', 'b@x.com']);
  assert.deepEqual(sent.map(m => m.to), ['a@x.com', 'b@x.com']);
  assert.match(sent[0].subject, /Approval needed: Class 12 marksheet/);
  assert.match(sent[0].html, /https:\/\/erp\.college\.edu\/crm2-doc-approvals\?request=R1/);
  assert.match(sent[0].html, /after Ravi approved the previous step/);
  assert.doesNotMatch(sent[0].html, /<b>Rao<\/b>/); // lead name is escaped
  assert.equal(logged[0].status, 'Sent');
});

test('FRONTEND_URL wins over the saved site address', async () => {
  process.env.FRONTEND_URL = 'https://portal.college.edu/';
  stub(mail.deps, 'roleEmails', async () => ['a@x.com']);
  await mail.notify('step', req());
  assert.match(sent[0].html, /https:\/\/portal\.college\.edu\/crm2-doc-approvals/);
  delete process.env.FRONTEND_URL;
});

test('the lead gets the remarks when a document is sent back, and a note when approved', async () => {
  const back = req({ status: 'Sent back', steps: [{ ...steps[0], status: 'Sent back', remarks: 'Blurred scan' }, { ...steps[1], status: 'Waiting' }] });
  assert.equal((await mail.notify('sentback', back)).status, 'Sent');
  assert.equal(sent[0].to, 'asha@x.com'); assert.match(sent[0].html, /What to fix: Blurred scan/); assert.match(sent[0].html, /\/lead-login/);
  await mail.notify('approved', req({ status: 'Approved' }));
  assert.match(sent[1].subject, /has been approved/);
});

test('alerts are skipped and logged when switched off, without email setup, or with no address; send errors never throw', async () => {
  stub(Workflow, 'findOne', () => chain({ notifylead: false }));
  let r = await mail.notify('approved', req());
  assert.equal(r.status, 'Skipped'); assert.match(r.error, /Lead alerts are off/);
  stub(Workflow, 'findOne', () => chain({}));
  stub(mail.deps, 'config', async () => null);
  r = await mail.notify('sentback', req());
  assert.equal(r.status, 'Skipped'); assert.match(r.error, /No active email configuration/);
  r = await mail.notify('approved', req({ leademail: '' }));
  assert.match(r.error, /no email/);
  stub(mail.deps, 'config', async () => ({ username: 'u', password: 'p' }));
  stub(mail.deps, 'send', async () => { throw new Error('Invalid login'); });
  r = await mail.notify('approved', req());
  assert.equal(r.status, 'Failed'); assert.equal(r.error, 'Invalid login');
  assert.equal(logged.length, 4);
  assert.equal(sent.length, 0);
});

const sortable = v => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => v });
const overdue = (id, extra = {}) => ({ _id: id, colid: 30, workflowid: 'w1', leadname: `Lead ${id}`, documentname: `Doc ${id}`, program: 'MBA', academicyear: '2026-27', status: 'Pending', currentstep: 0,
  currentdue: new Date('2026-12-18T10:00:00Z'), steps: [{ name: 'Check', approvertype: 'User', approver: 'ravi@x.com', status: 'Pending' }], ...extra });

test('daily reminders: one digest email per approver, each document claimed once per day, role steps reach the role', async () => {
  const now = new Date('2026-12-20T04:00:00Z'); // 09:30 IST
  let query; const claims = [];
  stub(ApprovalRequest, 'find', q => { query = q; return sortable([overdue('R1'), overdue('R2'), overdue('R3', { steps: [{ name: 'Office', approvertype: 'Role', approver: 'Admission', status: 'Pending' }] }), overdue('R4', { workflowid: 'w2' })]); });
  stub(Workflow, 'find', () => sortable([{ _id: 'w1', appurl: 'https://erp.college.edu' }, { _id: 'w2', remindoverdue: false }]));
  stub(ApprovalRequest, 'findOneAndUpdate', (q, u) => { claims.push([q, u]); return sortable(q._id === 'R2' ? null : { _id: q._id }); }); // R2 already claimed by another server
  stub(mail.deps, 'roleEmails', async () => ['ravi@x.com', 'office@x.com']);
  const r = await mail.sendReminders({ now });
  assert.equal(query.remindedon.$ne, '2026-12-20'); assert.equal(query.status, 'Pending'); assert.ok(query.currentdue.$lt);
  assert.deepEqual(claims.map(([q]) => q._id), ['R1', 'R2', 'R3']); // R4's workflow has reminders off
  assert.deepEqual(claims[0][1], { $set: { remindedon: '2026-12-20' }, $inc: { remindercount: 1 } });
  assert.deepEqual(r, { documents: 2, emails: 2, failed: 0, skipped: 0 });
  const ravi = sent.find(m => m.to === 'ravi@x.com'), office = sent.find(m => m.to === 'office@x.com');
  assert.match(ravi.subject, /2 documents are overdue/); assert.match(ravi.html, /Doc R1/); assert.match(ravi.html, /Doc R3/); assert.doesNotMatch(ravi.html, /Doc R2/);
  assert.match(ravi.html, /1 day overdue/); assert.match(ravi.html, /crm2-doc-approvals\?request=R1/);
  assert.match(office.subject, /1 document is overdue/);
  assert.deepEqual(logged.map(l => [l.event, l.status]), [['reminder', 'Sent'], ['reminder', 'Sent']]);
});

test('reminders without an email configuration are logged as skipped, and nothing overdue sends nothing', async () => {
  stub(ApprovalRequest, 'find', () => sortable([overdue('R1')]));
  stub(Workflow, 'find', () => sortable([]));
  stub(ApprovalRequest, 'findOneAndUpdate', q => sortable({ _id: q._id }));
  stub(mail.deps, 'config', async () => null);
  const r = await mail.sendReminders({ colid: 30, now: new Date('2026-12-20T04:00:00Z') });
  assert.equal(r.emails, 0); assert.equal(sent.length, 0);
  assert.equal(logged[0].status, 'Skipped'); assert.match(logged[0].error, /No active email configuration/);
  stub(ApprovalRequest, 'find', () => sortable([]));
  assert.deepEqual(await mail.sendReminders({ colid: 30 }), { documents: 0, emails: 0, failed: 0, skipped: 0 });
});
