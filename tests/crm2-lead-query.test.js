const test = require('node:test'), assert = require('node:assert/strict');
const jwt = require('jsonwebtoken'), User = require('../Models/user'), Query = require('../Models/crm2leadqueryds');
const Notification = require('../Models/userinboxnotification');
const { staff, portal, content, reportQuery } = require('../controllers/crm2leadqueryctlrds');
const id = '111111111111111111111111', leadid = '222222222222222222222222';
const body = { body: 'Please clarify the fees', requestid: 'message-1234567890', attachments: [] };
async function call(router, path, method, extra = {}) {
  const req = { query: {}, body: {}, params: { id }, get: () => 'Bearer token', ...extra };
  let status = 200, value, next = false;
  const res = { status(code) { status = code; return this; }, json(data) { value = data; } };
  await router.stack[0].handle(req, res, () => { next = true; });
  if (next) await router.stack.find(layer => layer.route?.path === path && layer.route.methods[method]).route.stack[0].handle(req, res);
  return { status, value, req };
}
const lead = { _id: leadid, colid: 42, name: 'Ann', email: 'ann@example.com', counsellorname: 'Counsellor', counselloremail: 'STAFF@example.com' };
test('report filters use inclusive India dates, legacy Open rows and cannot override counsellor scope', () => {
  const scope = { colid: 42, counselloremail: 'staff@example.com' };
  const query = reportQuery(scope, { from: '2026-11-01', to: '2026-11-30', status: 'Open' });
  assert.equal(query.colid, 42); assert.equal(query.counselloremail, 'staff@example.com');
  assert.equal(query.createdAt.$gte.toISOString(), '2026-10-31T18:30:00.000Z');
  assert.equal(query.createdAt.$lte.toISOString(), '2026-11-30T18:29:59.999Z');
  assert.ok(query.$or.some(row => row.status?.$exists === false));
  assert.throws(() => reportQuery(scope, { from: '2026-11-01', to: '2026-11-30', counsellor: 'other@example.com' }), /not available/);
  assert.throws(() => reportQuery(scope, { from: '2026-11-30', to: '2026-11-01' }));
});
test('lead query is assigned from authenticated profile, never posted identity', async t => {
  const save = t.mock.method(Query, 'findOneAndUpdate', async () => ({ _id: id, counselloremail: 'staff@example.com', leadname: 'Ann', subject: 'Exam fees' }));
  const notify = t.mock.method(Notification, 'updateOne', async () => ({}));
  const result = await call(portal, '/', 'post', { portalLead: lead, body: { ...body, subject: 'Exam fees', colid: 99, lead: id, counselloremail: 'other@example.com' } });
  assert.equal(result.status, 200);
  const [scope, update, options] = save.mock.calls[0].arguments;
  assert.equal(scope.colid, 42); assert.equal(scope.lead, leadid); assert.equal(options.upsert, true);
  assert.equal(update.$setOnInsert.counselloremail, 'staff@example.com');
  assert.equal(update.$setOnInsert.messages[0].sender, 'Lead');
  assert.equal(update.$setOnInsert.status, 'Open');
  assert.deepEqual(notify.mock.calls[0].arguments[0], { _id: id, colid: 42, recipient: 'staff@example.com' });
  assert.equal(notify.mock.calls[0].arguments[1].$setOnInsert.link, `/crm2-lead-messages?query=${id}`);
  assert.equal(notify.mock.calls[0].arguments[2].upsert, true);
});
test('missing counsellor blocks creation clearly and unauthenticated lead cannot list', async () => {
  assert.equal((await call(portal, '/', 'post', { portalLead: { ...lead, counselloremail: '' }, body: { ...body, subject: 'Fees' } })).status, 400);
  assert.equal((await call(portal, '/', 'get')).status, 401);
});
test('staff can only query their institution and assigned inbox', async t => {
  t.mock.method(jwt, 'verify', () => ({ colid: 42, user: 'staff@example.com' }));
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => ({ name: 'Staff', email: 'staff@example.com', role: 'Counsellor' }) }) }));
  const find = t.mock.method(Query, 'find', () => ({ select() { return this; }, sort() { return this; }, lean: async () => [] }));
  await call(staff, '/', 'get', { query: { colid: 99, counselloremail: 'other@example.com', unread: 'Yes' } });
  assert.deepEqual(find.mock.calls[0].arguments[0], { colid: 42, counselloremail: 'staff@example.com', unreadStaff: true });
});
test('reading and replying to another lead thread is denied', async t => {
  const find = t.mock.method(Query, 'findOne', () => ({ lean: async () => null }));
  assert.equal((await call(portal, '/:id', 'get', { portalLead: lead })).status, 404);
  assert.deepEqual(find.mock.calls[0].arguments[0], { colid: 42, lead: leadid, _id: id });
  t.mock.method(Query, 'findOneAndUpdate', async () => null); t.mock.method(Query, 'exists', async () => false);
  assert.equal((await call(portal, '/:id/replies', 'post', { portalLead: lead, body })).status, 404);
});
test('read update cannot clear a newer reply and does not change conversation date', async t => {
  const stamp = new Date();
  t.mock.method(Query, 'findOne', () => ({ lean: async () => ({ _id: id, updatedAt: stamp, messages: [] }) }));
  const update = t.mock.method(Query, 'updateOne', async () => ({}));
  await call(portal, '/:id', 'get', { portalLead: lead });
  assert.equal(update.mock.calls[0].arguments[0].updatedAt, stamp);
  assert.deepEqual(update.mock.calls[0].arguments[1], { $set: { unreadLead: false, 'messages.$[reply].readLead': true } });
  assert.equal(update.mock.calls[0].arguments[2].timestamps, false);
});
test('reply is atomic, duplicate-safe, and marks the other side unread', async t => {
  const update = t.mock.method(Query, 'findOneAndUpdate', async () => ({ _id: id }));
  await call(portal, '/:id/replies', 'post', { portalLead: lead, body });
  const [scope, changes] = update.mock.calls[0].arguments;
  assert.deepEqual(scope['messages.requestid'], { $ne: body.requestid });
  assert.equal(changes.$push.messages.email, lead.email);
  assert.equal(changes.$set.unreadStaff, true);
  assert.equal(changes.$set.status, 'Open');
});
test('staff can set status only within their assigned inbox; leads cannot change status', async t => {
  t.mock.method(jwt, 'verify', () => ({ colid: 42, user: 'staff@example.com' }));
  t.mock.method(User, 'findOne', () => ({ select: () => ({ lean: async () => ({ email: 'staff@example.com', role: 'Counsellor' }) }) }));
  const update = t.mock.method(Query, 'findOneAndUpdate', async () => ({ _id: id, status: 'Closed' }));
  assert.equal((await call(staff, '/:id/status', 'post', { body: { status: 'Closed' } })).status, 200);
  assert.deepEqual(update.mock.calls[0].arguments[0], { colid: 42, counselloremail: 'staff@example.com', _id: id });
  assert.deepEqual(update.mock.calls[0].arguments[1], { $set: { status: 'Closed' } });
  assert.equal((await call(staff, '/:id/status', 'post', { body: { status: 'Other' } })).status, 400);
  assert.equal(portal.stack.some(layer => layer.route?.path === '/:id/status'), false);
});
test('unread count totals reply messages for the authenticated lead across statuses', async t => {
  const aggregate = t.mock.method(Query, 'aggregate', async () => [{ count: 3 }]);
  const result = await call(portal, '/unread-count', 'get', { portalLead: lead, query: { colid: 99, lead: id } });
  assert.equal(result.value.count, 3);
  assert.deepEqual(aggregate.mock.calls[0].arguments[0][0].$match, { colid: 42, lead: leadid, unreadLead: true });
  assert.ok(Query.schema.path('messages').schema.path('readLead'));
});
test('unsafe or excessive attachments and empty messages are rejected', () => {
  assert.throws(() => content({ ...body, body: '' }), /Enter a message/);
  assert.throws(() => content({ ...body, attachments: [{ url: 'javascript:alert(1)' }] }), /HTTPS/);
  assert.throws(() => content({ ...body, attachments: Array(11).fill({ url: 'https://example.com/a' }) }), /10 attachments/);
  assert.equal(content({ ...body, attachments: [{ name: 'Offer.pdf', url: 'https://bucket.s3.amazonaws.com/file.pdf' }] }).attachments[0].name, 'Offer.pdf');
});
