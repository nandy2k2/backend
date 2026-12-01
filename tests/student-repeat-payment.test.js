const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('payment initiation reconciles success before rejecting already-paid selections', async () => {
  const events = [];
  const controller = {};
  const models = {
    '../Models/ledgerstud': { find: () => ({ lean: async () => { events.push('balances'); return []; } }) },
    '../Models/mastergatewayds': { findOne: () => ({ lean: async () => ({ _id: 'gateway' }) }) },
    '../Models/user': { findOne: () => ({ select: () => ({ lean: async () => ({}) }) }) }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../controllers/studentonlinepaymentctlrds.js'), 'utf8'), {
    exports: controller, require: name => models[name] || {}, console
  });
  controller.reconcileSuccessfulStudentOnlinePayments = async ({ colid, regno }) => {
    assert.equal(colid, 42);
    assert.equal(regno, 'R1');
    events.push('reconciled');
  };
  const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
  await controller.createStudentPaymentSession({ body: { colid: 42, regno: 'R1', gatewayid: 'gateway', ledgerids: ['paid-item'] } }, response);
  assert.deepEqual(events, ['reconciled', 'balances']);
  assert.equal(response.code, 409);
  assert.match(response.body.message, /already paid/);
});
