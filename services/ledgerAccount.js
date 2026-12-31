// Adds a ledger to the chart of accounts of Financial Accounting from a mapping screen, with the same checks as Financial Accounting.
async function addAccount(actor, b = {}, reason = 'Added from Ledger mapping') {
  const Record = require('../Models/finledgerds'), Audit = require('../Models/finledgerauditds'), { actorName } = require('./finLedgerStore'), who = actorName(actor), colid = Number(actor.colid);
  const data = await require('../controllers/finLedger').normalize({ actor, colid }, 'account', { code: b.code, name: b.name, nature: b.nature, subtype: b.subtype, group: b.group, cashflow: 'Operating', opening: 0, openingtype: 'Dr', active: 'Yes' });
  const row = await Record.create({ colid, module: 'fa', kind: 'account', key: data.code.toLowerCase(), data, createdBy: who, updatedBy: who });
  await Audit.create({ colid, module: 'fa', kind: 'account', recordid: String(row._id), label: data.code, action: 'Create', actor: who, reason, before: null, after: data });
  return { code: data.code, name: data.name, nature: data.nature, subtype: data.subtype, active: 'Yes' };
}
module.exports = { addAccount };
