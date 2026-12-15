const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm'), fs = require('node:fs');
process.env.JWT_SECRET = 'visitor-tests-only';
const v = require('../services/visitorPublic');
const F = 'a'.repeat(24), H = 'b'.repeat(24), R = 'c'.repeat(24), KEY = 'd'.repeat(64);
const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const form = { _id: F, colid: 42, title: 'Visit us', hosts: [H], publickey: KEY, gate: 'Main gate', active: 'Yes' };
const host = { _id: H, name: 'Host', email: 'host@test', department: 'Office' };
function session(key = KEY) { const c = v.challenge(key), answer = String(c.question.match(/\d+/g).reduce((s, n) => s + Number(n), 0)); return v.authorize(key, c.token, answer); }
test('security check sessions are purpose/form bound; receipt is stable and opaque', () => {
  const c = v.challenge(KEY); assert.throws(() => v.authorize(KEY, c.token, '99'), /Incorrect/);
  assert.throws(() => v.authorize('other', c.token, '1'), /Incorrect/);
  const s = session(); assert.equal(v.formSession(s, KEY).formkey, KEY);
  assert.throws(() => v.formSession(s, 'other'), /Invalid/);
  assert.throws(() => v.formSession(c.token, KEY), /expired/);
  assert.match(v.receiptToken(F, 'one'), /^[a-f0-9]{64}$/);
  assert.equal(v.receiptToken(F, 'one'), v.receiptToken(F, 'one'));
  assert.notEqual(v.receiptToken(F, 'one'), v.receiptToken(F, 'two'));
});
test('public payload takes tenant, host and statuses from server; photo proof cannot be forged or reused across forms', () => {
  const s = v.formSession(session(), KEY), photo = 'https://bucket.test/photo.jpg';
  const b = { visitorname: 'Visitor', visitorphone: '9008168822', purpose: 'Meeting', visitdate: today(), colid: 99, approvedby: 'Fake', approvalstatus: 'Approved', whomtomeetemail: 'other', photo };
  assert.throws(() => v.publicPayload(b, form, host, s), /expired/);
  b.photoproof = v.photoProof(photo, 42, s);
  const p = v.publicPayload(b, form, host, s);
  assert.equal(p.colid, 42); assert.equal(p.approvalstatus, 'Pending'); assert.equal(p.whomtomeetemail, host.email); assert.equal(p.photo, photo); assert.equal(p.approvedby, undefined);
  assert.throws(() => v.publicPayload({ ...b, photo: 'https://evil.test/x' }, form, host, s), /again/);
  assert.throws(() => v.publicPayload(b, { ...form, colid: 99 }, host, s), /again/);
  assert.throws(() => v.publicPayload({ ...b, visitdate: '2026-02-30' }, form, host, s), /valid visit date/);
});
test('public verification excludes contact, ID, raw token and internal model details', () => {
  const p = v.publicRecord({ visitorname: 'Visitor', photo: 'https://photo', approvalstatus: 'Approved', visitorphone: 'secret', visitoremail: 'secret', visitoridno: 'secret', colid: 42, publictokenhash: 'secret' });
  assert.equal(p.approvalstatus, 'Approved'); assert.equal(p.photo, 'https://photo');
  for (const k of ['visitorphone', 'visitoremail', 'visitoridno', 'colid', 'publictokenhash']) assert.equal(p[k], undefined);
});
function fixture() {
  const routes = {}, visits = [], calls = [], state = { active: true, hosts: [H] };
  const chain = value => ({ select() { return this; }, sort() { return this; }, limit() { return this; }, lean: async () => value, then: (resolve, reject) => Promise.resolve(value).then(resolve, reject) });
  const Visitor = { init: async () => {}, findOne: q => { calls.push(['find', q]); return chain(visits.find(r => Object.entries(q).every(([k, val]) => String(r[k]) === String(val))) || null); }, create: async d => { const r = { _id: R, ...d }; visits.push(r); return r; } };
  const deps = {
    express: { Router: () => ({ get: (p, h) => { routes['GET ' + p] = h; }, post: (p, h) => { routes['POST ' + p] = h; } }) }, crypto: require('crypto'),
    multer: Object.assign(() => ({ single: () => (req, res, cb) => { req.file = req.testfile; cb(); } }), { memoryStorage: () => ({}) }),
    '../Models/visitorpublicformds': { findOne: q => chain(state.active && q.publickey === KEY ? { ...form, hosts: state.hosts } : null), find: q => { calls.push(['forms', q]); return chain([form]); } },
    '../Models/visitormanagementds': Visitor,
    '../Models/user': { find: q => chain([{ _id: H, name: 'Host', department: 'Office' }]), findOne: q => { calls.push(['host', q]); return chain(q.colid === 42 && q._id === H ? host : null); } },
    '../Models/insdetails': { findOne: q => chain({ institutionname: 'Institution', address: 'Campus', secret: 'hidden' }) },
    '../Models/awsconfig': { findOne: q => { calls.push(['aws', q]); return chain({ bucket: 'test-bucket', region: 'test-region', username: 'key', password: 'secret' }); } },
    'aws-sdk': { S3: class { putObject(params) { calls.push(['put', params]); return { promise: async () => {} }; } } },
    '../services/visitorPublic': { ...v, limit: () => {}, actor: async (req, paths) => { if (req.get('authorization') !== 'Bearer staff') throw Object.assign(Error('Please log in again'), { status: 401 }); return { colid: 42, email: 'host@test', name: 'Host' }; }, notify: async r => calls.push(['notify', r.whomtomeetemail]) }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/visitorpublicctlrds'), 'utf8'), { require: n => { assert.ok(deps[n], n); return deps[n]; }, module: { exports: {} }, Buffer, console });
  return { calls, visits, state, async call(route, body = {}, headers = {}, params = {}, file) {
    const req = { body, params: { key: KEY, ...params }, query: {}, ip: 'test', get: k => headers[k.toLowerCase()], testfile: file };
    const res = { code: 200, set() {}, status(n) { this.code = n; return this; }, json(body) { this.body = body; } };
    await routes[route](req, res); return res;
  } };
}
test('public registration creates one Pending host-routed visitor, retries return the same receipt, status reflects actual approval', async () => {
  const f = fixture(), headers = { 'x-visitor-session': session() };
  const b = { hostid: H, visitdate: today(), visitorname: 'Visitor', visitorphone: '9008168822', purpose: 'Interview', approvalstatus: 'Approved', colid: 99 };
  const r = await f.call('POST /public/:key/submit', b, headers); assert.equal(r.code, 200); assert.equal(r.body.row.approvalstatus, 'Pending');
  assert.equal(f.visits[0].colid, 42); assert.equal(f.calls.filter(c => c[0] === 'notify').length, 1);
  const retry = await f.call('POST /public/:key/submit', b, headers); assert.equal(retry.body.token, r.body.token); assert.equal(f.visits.length, 1);
  f.visits[0].approvalstatus = 'Approved'; f.visits[0].approvedby = 'Host';
  const status = await f.call('GET /status/:token', {}, {}, { token: r.body.token }); assert.equal(status.body.row.approvalstatus, 'Approved'); assert.equal(status.body.row.approvedby, 'Host');
  assert.equal(status.body.row.visitorphone, undefined);
  assert.equal((await f.call('GET /status/:token', {}, {}, { token: 'f'.repeat(64) })).code, 404);
});
test('inactive forms, missing sessions and forged/unlisted hosts cannot create visitors; admin endpoints need login', async () => {
  const f = fixture(), headers = { 'x-visitor-session': session() }, b = { hostid: H, visitdate: today(), visitorname: 'Visitor', visitorphone: '9008168822', purpose: 'Visit' };
  assert.equal((await f.call('POST /public/:key/submit', b)).code, 401);
  assert.equal((await f.call('POST /public/:key/submit', { ...b, hostid: { $ne: null } }, headers)).code, 400);
  f.state.hosts = []; assert.equal((await f.call('POST /public/:key/submit', b, headers)).code, 400);
  f.state.active = false; assert.equal((await f.call('GET /public/:key')).code, 404); assert.equal((await f.call('POST /public/:key/submit', b, headers)).code, 404);
  assert.equal(f.visits.length, 0);
  assert.equal((await f.call('GET /forms')).code, 401);
  const admin = await f.call('GET /forms', {}, { authorization: 'Bearer staff' }); assert.equal(admin.code, 200); assert.equal(f.calls.find(c => c[0] === 'forms')[1].colid, 42);
});
test('photo upload validates bytes, writes only to form-colid AWS and returns a bound upload proof', async () => {
  const f = fixture(), headers = { 'x-visitor-session': session() };
  const bad = await f.call('POST /public/:key/photo', {}, headers, {}, { mimetype: 'image/jpeg', buffer: Buffer.from('not an image') }); assert.equal(bad.code, 400); assert.ok(!f.calls.some(c => c[0] === 'put'));
  const good = await f.call('POST /public/:key/photo', {}, headers, {}, { mimetype: 'image/png', buffer: Buffer.from([137,80,78,71,13,10,26,10,0]) });
  assert.equal(good.code, 200); assert.match(good.body.url, /42\/visitor-photos\/.*\.png$/);
  assert.equal(f.calls.find(c => c[0] === 'aws')[1].colid, 42); assert.equal(f.calls.find(c => c[0] === 'put')[1].ContentType, 'image/png');
  assert.equal(v.verify(good.body.proof, 'visitor-photo').colid, 42);
  assert.equal((await f.call('POST /photo')).code, 401);
});
test('public visitor approval uses authenticated target host and blocks tenant or user impersonation', async () => {
  let current = { colid: 42, email: 'other@test', name: 'Other' }, saved = 0;
  const row = { ...host, _id: R, colid: 42, publicformid: F, whomtomeetemail: 'host@test', approvalstatus: 'Pending', save: async () => saved++ };
  const deps = { '../Models/visitormanagementds': { findOne: async () => row }, '../Models/user': {}, '../Models/insdetails': {}, '../services/visitorPublic': { actor: async () => current } };
  const mod = { exports: {} }; vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/visitormanagementctlrds'), 'utf8'), { require: n => deps[n], module: mod, exports: mod.exports, Date });
  const act = async () => { const res = { code: 200, status(n) { this.code = n; return this; }, json(b) { this.body = b; } }; await mod.exports.action({ body: { id: R, colid: 42, name: 'Forged', user: 'forged', action: 'approve' } }, res); return res; };
  assert.equal((await act()).code, 403); assert.equal(saved, 0);
  current = { colid: 99, email: 'host@test', name: 'Host' }; assert.equal((await act()).code, 403);
  current = { colid: 42, email: 'host@test', name: 'Real Host' }; assert.equal((await act()).code, 200); assert.equal(saved, 1); assert.equal(row.approvedby, 'Real Host'); assert.equal(row.approvedbyemail, 'host@test'); assert.equal(row.approvalstatus, 'Approved');
});
test('legacy edit updates photo/details without overwriting any public host approval, even if it changed concurrently', async () => {
  let changes;
  const existing = { _id: R, publicformid: F, colid: 42, whomtomeetemail: 'host@test', approvalstatus: 'Pending' };
  const deps = { '../Models/visitormanagementds': { findOne: () => ({ lean: async () => existing }), findOneAndUpdate: async (q, data) => { changes = data; return data; } }, '../Models/user': {}, '../Models/insdetails': {}, '../services/visitorPublic': { actor: async () => ({ colid: 42, email: 'admin@test' }) } };
  const mod = { exports: {} }; vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/visitormanagementctlrds'), 'utf8'), { require: n => deps[n], module: mod, exports: mod.exports, Date });
  const res = { code: 200, status(n) { this.code = n; return this; }, json(b) { this.body = b; } };
  await mod.exports.save({ body: { id: R, colid: 42, visitorname: 'Updated', visitorphone: '9008168822', photo: 'https://aws/photo.jpg', approvalstatus: 'Approved', whomtomeetemail: 'evil@test' } }, res);
  assert.equal(res.code, 200); assert.equal(changes.photo, 'https://aws/photo.jpg'); assert.equal(changes.visitorname, 'Updated');
  for (const field of ['approvalstatus', 'approvedby', 'approvedbyemail', 'approvedat', 'passstatus', 'whomtomeetemail', 'intime', 'outtime']) assert.equal(Object.hasOwn(changes, field), false);
});
