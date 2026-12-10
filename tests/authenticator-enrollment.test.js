const test = require('node:test'), assert = require('node:assert/strict');
const jwt = require('jsonwebtoken'), User = require('../Models/user');
const auth = require('../controllers/authenticatorctlrds');
const secret = 'JBSWY3DPEHPK3PXP';
const user = { _id: '111111111111111111111111', colid: 42, email: 'staff@example.com', role: 'Faculty', authenticator: 'Yes', authenticatorsecret: secret, createdAt: new Date('2025-01-01') };
function response() { return { statusCode: 200, status(value) { this.statusCode = value; return this; }, json(value) { this.data = value; } }; }
test('generating a secret is not completed enrollment; only verified accounts are complete', () => {
  assert.equal(auth.statusForUser(user).setupComplete, false);
  assert.equal(auth.statusForUser({ ...user, authenticatorsetupdate: new Date() }).setupComplete, true);
  assert.equal(auth.statusForUser({ ...user, authenticatorsecret: 'invalid', authenticatorsetupdate: new Date() }).setupComplete, false);
  assert.equal(auth.statusForUser({ ...user, role: 'Student' }).applicable, false);
});
test('pending setup returns the existing QR secret, but verified secrets are never exposed', async t => {
  t.mock.method(jwt, 'verify', () => ({ user: user.email, colid: 42 }));
  let current = { ...user };
  t.mock.method(User, 'findOne', async () => current);
  const req = { body: { email: user.email, colid: 42 }, get: () => 'Bearer token' };
  let res = response(); await auth.setup(req, res);
  assert.equal(res.data.secret, secret); assert.match(res.data.otpauth, /^otpauth:/); assert.equal(res.data.twofa.setupComplete, false);
  current = { ...user, authenticatorsetupdate: new Date() };
  res = response(); await auth.setup(req, res);
  assert.equal(res.data.secret, ''); assert.equal(res.data.otpauth, ''); assert.equal(res.data.twofa.setupComplete, true);
});
test('setup is bound to login identity and concurrent secret creation reuses the winner', async t => {
  t.mock.method(jwt, 'verify', () => ({ user: user.email, colid: 42 }));
  let reads = 0;
  t.mock.method(User, 'findOne', async () => ++reads === 1 ? { ...user, authenticatorsecret: undefined } : { ...user });
  const write = t.mock.method(User, 'findOneAndUpdate', async () => null);
  const res = response(); await auth.setup({ body: { email: user.email, colid: 42 }, get: () => 'Bearer token' }, res);
  assert.equal(res.data.secret, secret); assert.equal(write.mock.calls[0].arguments[0].colid, 42);
  t.mock.method(jwt, 'verify', () => ({ user: 'other@example.com', colid: 99 }));
  const denied = response(); await auth.setup({ body: { email: user.email, colid: 42 }, get: () => 'Bearer token' }, denied);
  assert.equal(denied.statusCode, 403); assert.equal(denied.data.secret, undefined);
});
test('linked institution authenticator setup uses the parent account while validating target scope',async t=>{
 const Linked=require('../Models/linkedinstitutionds');
 t.mock.method(jwt,'verify',()=>({user:user.email,colid:99,parentcolid:42,linkedInstitutionId:'507f1f77bcf86cd799439011'}));
 t.mock.method(Linked,'exists',async()=>true);
 const lookup=t.mock.method(User,'findOne',async()=>({...user}));
 const res=response();await auth.setup({body:{email:user.email,colid:99},get:()=> 'Bearer linked'},res);
 assert.equal(res.statusCode,200);assert.equal(res.data.secret,secret);assert.equal(lookup.mock.calls[0].arguments[0].colid,42);
 const denied=response();await auth.setup({body:{email:user.email,colid:77},get:()=> 'Bearer linked'},denied);assert.equal(denied.statusCode,403);assert.equal(denied.data.secret,undefined);
});
