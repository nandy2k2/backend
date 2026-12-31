// Payroll dashboard 2 > Map ledgers: every salary item to a ledger of the chart of accounts (Financial Accounting).
// Items come from salary structures, employees' own components, processed and entered salaries, and the usual statutory items.
const Map_ = require('../Models/payrollledgermapds'), Record = require('../Models/finledgerds'), Part = require('../Models/hrstructuresal'), Assigned = require('../Models/hrsalstructure'), Structure = require('../Models/hrstructure');
const { Slip, Ledger } = require('../Models/payrolldashboardds'), R = require('./payrollRules'), PT = require('./professionalTax'), { text, key, round } = R;
const fail = (message, status = 400) => Object.assign(Error(message), { status }), NET = 'Net salary payable', TYPES = ['Earning', 'Deduction', 'Employer', 'Net'], LABEL = { Earning: 'Earning', Deduction: 'Deduction', Employer: 'Employer contribution', Net: 'Net salary' };
const mapKey = (type, item) => `${type}|${key(item)}`, isCash = a => ['Cash', 'Bank'].includes(a.subtype);
// An adjustment or a reversal of an item uses the ledger of that item, so it is not listed.
const follows = item => /\sadjustment$|\sreversal [a-z]{3} \d{4}$/i.test(text(item));
// What fits. side 'due' is the payable ledger of an employer contribution.
const FIT = {
  Earning: [a => ['Expenditure', 'Asset', 'Liability'].includes(a.nature) && !isCash(a), 'an expenditure, advance or provision ledger'], Deduction: [a => !isCash(a), 'a payable, advance, income or expenditure ledger, not cash or bank'],
  Employer: [a => a.nature === 'Expenditure', 'an expenditure ledger'], due: [a => a.nature === 'Liability', 'a liability ledger'], Net: [a => a.nature === 'Liability' || isCash(a), 'a liability, cash or bank ledger']
};
const accountsOf = async colid => (await Record.find({ colid, kind: 'account', void: false }).select('data').lean()).map(r => r.data).sort((a, b) => a.code.localeCompare(b.code, 'en', { numeric: true }));
function ledgerError(side, code, accounts) { const a = accounts.get(text(code)); if (!a) return `Ledger ${text(code)} is not in the chart of accounts`; if (a.active === 'No') return `Ledger ${a.code} is not active`; return FIT[side][0](a) ? '' : `${a.name} does not fit here. Choose ${FIT[side][1]}.`; }

async function itemsOf(colid) {
  const live = { colid, level: { $nin: ['Archived'] } }, [parts, own, heads, lines, variable, shares, manual] = await Promise.all([
    Part.find({ colid }).select('component type paygroup amount').lean(), Assigned.aggregate([{ $match: live }, { $group: { _id: { component: '$component', type: '$type', paygroup: '$paygroup' } } }]), Structure.find({ colid }).select('employer').lean(),
    Slip.aggregate([{ $match: { colid, status: 'Processed' } }, { $unwind: '$lines' }, { $group: { _id: { item: '$lines.item', type: '$lines.type', group: '$lines.group' }, amount: { $sum: '$lines.amount' }, last: { $max: '$period' } } }]),
    Slip.aggregate([{ $match: { colid } }, { $unwind: '$variable' }, { $group: { _id: { item: '$variable.item', type: '$variable.type', group: '$variable.group' } } }]),
    Slip.aggregate([{ $match: { colid, status: 'Processed' } }, { $unwind: '$employer' }, { $group: { _id: { item: '$employer.item', group: '$employer.group' }, amount: { $sum: '$employer.amount' }, last: { $max: '$period' } } }]),
    Ledger.aggregate([{ $match: { colid, source: 'Manual' } }, { $group: { _id: { item: '$item', type: '$type', group: '$group' } } }])
  ]), out = new Map();
  const add = (type, item, group, x = {}) => { item = text(item); if (!item || !TYPES.includes(type) || follows(item)) return; const k = mapKey(type, item), o = out.get(k) || { type, item, group: '', amount: 0, last: '', usual: true }; o.group = o.group || text(group); o.amount = round(o.amount + (x.amount || 0)); if ((x.last || '') > o.last) o.last = x.last; if (!x.usual) o.usual = false; out.set(k, o); };
  for (const p of parts) { const c = R.component(p); add(c.type, c.item, c.group); }
  for (const p of own) { const c = R.component({ ...p._id, amount: 0 }); add(c.type, c.item, c.group); }
  for (const h of heads) for (const e of Array.isArray(h.employer) ? h.employer : []) add('Employer', e.item, e.group);
  for (const l of lines) add(l._id.type, l._id.item, l._id.group, l); for (const v of [...variable, ...manual]) add(v._id.type, v._id.item, v._id.group); for (const s of shares) add('Employer', s._id.item, s._id.group, s);
  for (const i of ['TDS', 'PF', 'ESI', PT.ITEM]) add('Deduction', i, 'Statutory deductions', { usual: true }); add('Deduction', 'Loss of pay', 'Loss of pay', { usual: true }); for (const i of ['Employer PF', 'Employer ESI']) add('Employer', i, 'Employer contributions', { usual: true });
  add('Net', NET, 'Paid in hand'); return out;
}
async function list(colid) {
  const [items, maps, accountRows, ins] = await Promise.all([itemsOf(colid), Map_.find({ colid }).lean(), accountsOf(colid), require('../Models/insdetails').findOne({ colid }).select('institutionname logolink address').lean()]), accounts = new Map(accountRows.map(a => [a.code, a])), by = new Map(maps.map(m => [m.key, m]));
  for (const m of maps) if (!items.has(m.key)) items.set(m.key, { type: m.type, item: m.item, group: '', amount: 0, last: '', usual: false }); // a mapped item stays visible
  const rows = [...items].map(([k, x]) => { const m = by.get(k), account = m?.account || '', due = m?.due || '', broken = account ? ledgerError(x.type, account, accounts) : '', dueerror = due ? ledgerError('due', due, accounts) : ''; return { key: k, ...x, account, due, name: accounts.get(account)?.name || '', duename: accounts.get(due)?.name || '', broken, dueerror, mapped: !!account && !broken && (x.type !== 'Employer' || (!!due && !dueerror)) }; });
  rows.sort((a, b) => TYPES.indexOf(a.type) - TYPES.indexOf(b.type) || a.usual - b.usual || b.amount - a.amount || a.item.localeCompare(b.item));
  return { rows, accounts: accountRows.map(({ code, name, nature, subtype, active }) => ({ code, name, nature, subtype, active })), institution: ins || {} };
}
async function facts(colid) { const { rows } = await list(colid); return { total: rows.length, mapped: rows.filter(r => r.mapped).length }; }

const typeOf = v => TYPES.find(t => key(t) === key(v) || key(LABEL[t]) === key(v)) || '', findCode = (accounts, v) => [...accounts.keys()].find(c => key(c) === key(v)) || text(v);
function check(x, items, accounts) {
  const type = typeOf(x?.type), item = text(x?.item), hit = items.get(mapKey(type, item)), r = { type: type || text(x?.type), item: hit?.item || item, account: findCode(accounts, x?.account), due: type === 'Employer' ? findCode(accounts, x?.due) : '' }, errors = {};
  if (!type) errors.type = 'Type must be Earning, Deduction, Employer contribution or Net salary'; else if (!item) errors.item = 'Enter the salary item'; else if (!hit) errors.item = `${item} is not ${type === 'Earning' ? 'an' : 'a'} ${type === 'Net' ? 'net salary' : LABEL[type].toLowerCase()} item of any salary`;
  if (type && r.account) { const e = ledgerError(type, r.account, accounts); if (e) errors.account = e; } if (r.due) { const e = ledgerError('due', r.due, accounts); if (e) errors.due = e; }
  if (type !== 'Employer' && text(x?.due)) errors.due = 'Only an employer contribution has a payable ledger'; return { value: r, errors };
}
// An item without any ledger is taken out of the mapping.
async function write(actor, rows) {
  const colid = Number(actor.colid), put = rows.filter(r => r.account || r.due), drop = rows.filter(r => !r.account && !r.due).map(r => mapKey(r.type, r.item)); await Map_.init();
  if (put.length) await Map_.bulkWrite(put.map(r => ({ updateOne: { filter: { colid, key: mapKey(r.type, r.item) }, update: { $set: { type: r.type, item: r.item, account: r.account, due: r.due, user: actor.email } }, upsert: true } })), { ordered: false });
  if (drop.length) await Map_.deleteMany({ colid, key: { $in: drop } }); return [put.length && `${put.length} salary item${put.length === 1 ? '' : 's'} saved`, drop.length && `${drop.length} cleared`].filter(Boolean).join(', ');
}
async function context(colid) { const [{ rows }, list_] = await Promise.all([list(colid), accountsOf(colid)]); return [new Map(rows.map(r => [r.key, r])), new Map(list_.map(a => [a.code, a]))]; }
async function save(actor, b = {}) {
  if (!Array.isArray(b.rows) || !b.rows.length) throw fail('There is nothing to save'); if (b.rows.length > 1000) throw fail('Save at most 1,000 items at a time');
  const [items, accounts] = await context(Number(actor.colid)), seen = new Set(), good = [];
  for (const x of b.rows) { const { value, errors } = check(x, items, accounts), k = mapKey(value.type, value.item), e = Object.values(errors)[0] || (seen.has(k) ? 'is there twice' : ''); if (e) throw fail(`${value.item || 'Row'}: ${e}`); seen.add(k); good.push(value); }
  return { message: await write(actor, good) };
}
async function checkRows(raw, actor) {
  const [items, accounts] = await context(Number(actor.colid)), seen = new Map();
  return raw.map(x => { const { value, errors } = check(x, items, accounts), k = mapKey(value.type, value.item); let error = Object.values(errors).join('. '); if (!error && !value.account && !value.due) error = 'Enter the ledger code'; if (!error) { if (seen.has(k)) error = `Same as row ${seen.get(k)}`; else seen.set(k, x.rowNumber); }
    return { rowNumber: x.rowNumber, ...value, type: LABEL[value.type] || value.type, ledger: accounts.get(value.account)?.name || '', error, value }; });
}
async function saveRows(rows, actor) { const good = rows.filter(r => !r.error).map(r => r.value); if (good.length) await write(actor, good); return rows.map(r => ({ rowNumber: r.rowNumber, name: r.item, item: r.account, status: r.error ? 'Failed' : 'Saved', error: r.error })); }
module.exports = { NET, FIT, ledgerError, follows, itemsOf, list, facts, save, checkRows, saveRows };
