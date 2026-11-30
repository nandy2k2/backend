const test = require('node:test'), assert = require('node:assert/strict');
const { requireAllRolePassword } = require('../services/allRoleLogin');
test('every All login requires the extra password, other roles do not', () => {
  for (const role of ['All', ' all ', 'Faculty', 'Student']) for (const password of [undefined, 'wrong', 'Pablo1803']) {
    let status = 200, data;
    const result = requireAllRolePassword({ get: () => password }, { status(value) { status = value; return this; }, json(value) { data = value; } }, { role, email: role, colid: 42 });
    const required = role.trim().toLowerCase() === 'all';
    assert.equal(result, !required || password === 'Pablo1803');
    if (!result) { assert.equal(status, password ? 403 : 428); assert.equal(data.code, 'ALL_ROLE_PASSWORD_REQUIRED'); assert.equal(data.token, undefined); }
  }
});
