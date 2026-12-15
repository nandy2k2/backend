const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../controllers/financenewctlrds'), 'utf8');
for (const enabled of [true, false]) test(`cheque realization retains fee collection and ${enabled ? 'delegates' : 'retains legacy'} accounting`, async () => {
  const writes = [], ledger = { _id: 'ledger', amount: 100, paid: 0, balance: 100, save: async () => writes.push('fee saved') };
  const cheque = { _id: 'cheque', colid: 42, ledgerid: 'ledger', status: 'Pending', chequenumber: 'CHQ42', amount: 100, student: 'Student', regno: 'R1' };
  const deps = {
    '../Models/accountgroupds': {}, '../Models/financecostcenterds': {}, '../Models/academicmasterinstitutionds': {}, '../Models/insdetails': {},
    '../Models/accountds': { findOne: q => ({ lean: async () => ({ account: q._id, accountgroup: 'Group', acctype: 'Asset' }) }) },
    '../Models/mjournal2': { insertMany: async docs => { writes.push(docs); return docs; } },
    '../Models/ledgerstud': { findOne: async q => { assert.equal(q.colid, 42); return ledger; } },
    '../Models/chequefeespaymentds': { find: () => ({ lean: async () => [cheque] }), updateOne: async () => writes.push('cheque realized') },
    '../services/feeAccounting': { isEnabled: async row => { assert.equal(row, ledger); return enabled; } }
  };
  const mod = { exports: {} };
  vm.runInNewContext(source, { module: mod, exports: mod.exports, require: id => { if (!(id in deps)) throw Error(id); return deps[id]; } });
  let status = 200, body;
  const res = { status(n) { status = n; return this; }, json(value) { body = value; return this; } };
  await mod.exports.reconcileCheques({ body: { colid: 42, rows: [{ description: 'CHQ42', amount: 100 }], debitAccountId: 'Bank', creditAccountId: 'Receivable', user: 'finance@test', name: 'Finance' } }, res);
  assert.equal(status, 200); assert.equal(body.success, true);
  assert.equal(ledger.paid, 100); assert.equal(ledger.balance, 0); assert.equal(ledger.cheque, 100);
  assert.equal(writes[0], 'fee saved'); assert.equal(writes[1], 'cheque realized');
  assert.equal(body.journals, enabled ? 0 : 2);
  if (!enabled) { assert.equal(writes[2][0].debit, 100); assert.equal(writes[2][1].credit, 100); }
});
