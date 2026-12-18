const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./institutionUserMapping');
const Institution = require('../Models/academicmasterinstitutionds');
const User = require('../Models/user');
const Mapping = require('../Models/institutionusermappingds');
const handler = router.stack.find(layer => layer.route?.path === '/save').route.stack[0].handle;
const ids = ['507f1f77bcf86cd799439011', '507f1f77bcf86cd799439012'];
const response = () => ({ status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } });
test('save derives names and email from colid-scoped masters and upserts by pair', async () => {
  const originals = [Institution.findOne, User.findOne, Mapping.findOneAndUpdate];
  const chain = data => ({ select() { return this; }, lean: async () => data });
  Institution.findOne = filter => { assert.equal(filter.colid, 30); return chain({ institution: 'College' }); };
  User.findOne = filter => { assert.equal(filter.colid, 30); return chain({ name: 'Alice', email: 'alice@test' }); };
  Mapping.findOneAndUpdate = async (filter, update, options) => {
    assert.deepEqual(filter, { colid: 30, institutionid: ids[0], userid: ids[1] });
    assert.equal(update.$set.useremail, 'alice@test'); assert.equal(options.upsert, true);
    return update.$set;
  };
  try {
    const res = response();
    await handler({ actor: { colid: 30, email: 'admin@test' }, body: { colid: 999, institutionid: ids[0], userid: ids[1], useremail: 'spoof@test' } }, res);
    assert.equal(res.body.success, true); assert.equal(res.body.data.colid, 30);
  } finally { [Institution.findOne, User.findOne, Mapping.findOneAndUpdate] = originals; }
});
