// Fees date setup > Apply to existing students: moves the due date of unpaid student ledger entries to the last date to pay.
// Academic year, program code and semester must match ("1", "Sem 1" and "Semester 1" are the same). Only entries with a balance above 0
// are changed, and only their due date: amounts, payments and concessions stay as they are.
const Ledger = require('../Models/ledgerstud'), DateSetup = require('../Models/feesdatesetupds');
const C = require('./feesCollection'), { fail, text } = require('./feesDashboard'), { semKey } = require('./examConductRules');
const low = v => text(v).toLowerCase(), esc = v => text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), loose = v => new RegExp(`^\\s*${esc(v)}\\s*$`, 'i');
const studentKey = r => (text(r.regno) && !/^na$/i.test(text(r.regno)) ? `r:${low(r.regno)}` : `u:${low(r.user)}`), itemKey = r => low(r.feeitem);
const day = d => (d && !Number.isNaN(+new Date(d)) ? C.dayKey(d) : '');

async function find(colid, id) {
  const setup = await DateSetup.findOne({ _id: id, colid }).lean(); if (!setup) throw fail('Fees date setup not found', 404);
  const rows = await Ledger.find({ colid, academicyear: loose(setup.academicyear), programcode: loose(setup.programcode), balance: { $gt: 0 } })
    .select('student regno user feegroup feeitem semester amount balance duedate').sort({ student: 1, regno: 1, feegroup: 1, feeitem: 1 }).lean();
  return { setup, duedate: C.dayKey(setup.enddate), rows: rows.filter(r => semKey(r.semester) === semKey(setup.semester)) };
}
async function preview(colid, id) {
  const { setup, duedate, rows } = await find(colid, id);
  return { duedate, today: C.todayIndia(), applied: setup.applied || null, rows: rows.map(r => ({ _id: r._id, key: studentKey(r), student: text(r.student), regno: text(r.regno), feegroup: text(r.feegroup), feeitem: text(r.feeitem), item: itemKey(r), balance: C.money(r.balance), duedate: day(r.duedate) })) };
}
// `skipstudents` and `skipitems` are the keys the user unticked. The entries are read again here, so one paid meanwhile is left alone.
async function apply(actor, id, body = {}) {
  const { setup, duedate, rows } = await find(actor.colid, id);
  if (text(body.duedate) !== duedate) throw fail('The last date to pay was changed by someone else. Open this again to see the new date.', 409);
  const list = (v, label) => { if (v === undefined) return new Set(); if (!Array.isArray(v) || v.length > 20000 || v.some(x => typeof x !== 'string')) throw fail(`The ${label} could not be read. Open this again.`); return new Set(v); };
  const people = list(body.skipstudents, 'students'), items = list(body.skipitems, 'fee items');
  const chosen = rows.filter(r => !people.has(studentKey(r)) && !items.has(itemKey(r))); if (!chosen.length) throw fail('No unpaid ledger entry is selected');
  const change = chosen.filter(r => day(r.duedate) !== duedate); if (!change.length) throw fail('These entries already have this due date', 409);
  let updated = 0;
  for (let i = 0; i < change.length; i += 2000) updated += (await Ledger.updateMany({ colid: actor.colid, _id: { $in: change.slice(i, i + 2000).map(r => r._id) }, balance: { $gt: 0 } }, { $set: { duedate: setup.enddate } })).modifiedCount;
  const applied = { at: new Date(), user: actor.email, name: actor.name || actor.email, duedate, entries: updated, students: new Set(change.map(studentKey)).size };
  await DateSetup.updateOne({ _id: setup._id, colid: actor.colid }, { $set: { applied } }, { timestamps: false });
  return { updated, students: applied.students, same: chosen.length - change.length, duedate, applied };
}
module.exports = { preview, apply, studentKey };
