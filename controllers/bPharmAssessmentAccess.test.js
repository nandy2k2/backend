const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const sessions = require('../services/linkedInstitutionSession');
const Menu = require('../Models/menuaccessds');
const Exclusion = require('../Models/userPageExclusion');
const router = require('./bPharmAssessment');
test('marks entry uses its own page permission, not setup permission', async () => {
  const originals = [jwt.verify, sessions.actor, Menu.exists, Exclusion.exists];
  jwt.verify = () => ({ user: 'faculty@test', colid: 30 }); sessions.actor = async () => ({ _id: 'U', colid: 30, email: 'faculty@test', role: 'Faculty' }); Exclusion.exists = async () => false;
  const queried = [];
  Menu.exists = async query => { queried.push(query.path); return ['/b-pharm-assessment/marks-entry', '/b-pharm-assessment/processing'].includes(query.path); };
  try {
    const middleware = router.stack[0].handle;
    let proceeded = false, status;
    const res = { sendStatus(code) { status = code; }, status(code) { status = code; return this; }, json() {} };
    await middleware({ path: '/marks/options', get: () => 'Bearer token' }, res, () => { proceeded = true; });
    assert.equal(proceeded, true); assert.deepEqual(queried, ['/b-pharm-assessment/marks-entry']);
    proceeded = false;
    await middleware({ path: '/processing/load', get: () => 'Bearer token' }, res, () => { proceeded = true; });
    assert.equal(proceeded, true); assert.equal(queried.at(-1), '/b-pharm-assessment/processing');
    proceeded = false;
    await middleware({ path: '/options', get: () => 'Bearer token' }, res, () => { proceeded = true; });
    assert.equal(proceeded, false); assert.equal(status, 403);
  } finally { [jwt.verify, sessions.actor, Menu.exists, Exclusion.exists] = originals; }
});
