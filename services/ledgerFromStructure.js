// Creates a student's missing semester ledger from the fee structure, and keeps its late fine up to date.
// Academic year, program code and semester always match. Gender and quota match only when asked (match.gender, match.quota).
const Fees = require('../Models/fees'), Ledger = require('../Models/ledgerstud'), DateSetup = require('../Models/feesdatesetupds'), { LedgerLock } = require('../Models/feeawardds');
const C = require('./feesCollection'), { fail, text } = require('./feesDashboard');
const low = v => text(v).toLowerCase(), OPEN = new Set(['', 'all', 'any', 'na', 'n/a', 'both']), plain = v => (OPEN.has(low(v)) ? '' : low(v));
const exact = v => new RegExp(`^${text(v).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
const LABEL = { quota: 'quota', gender: 'gender', feecategory: 'fee category', regulation: 'regulation' };
const whose = s => { const w = s.regno ? { regno: s.regno } : s.email ? { user: s.email } : null; if (!w) throw fail('This student has no registration number or email, so a ledger cannot be created'); return w; };
const scopeQ = (colid, s, scope) => ({ colid, ...whose(s), academicyear: scope.academicyear, programcode: exact(scope.programcode), semester: scope.semester });
const existing = (colid, s, scope) => Ledger.find({ ...scopeQ(colid, s, scope), feeid: { $not: /^fine:/ }, programtransferid: { $not: /./ } }).select('_id').lean();
const setupFor = (colid, scope) => DateSetup.findOne({ colid, academicyear: scope.academicyear, programcode: exact(scope.programcode), semester: scope.semester }).lean();

// Picks the fees of one student. A field that is not matched never multiplies an item: the row meant for everyone is used,
// or the rows when they all cost the same. Different amounts cannot be guessed, so they are returned as conflicts.
function choose(all, student, match = {}) {
  const has = { quota: !!match.quota && !!plain(student.quota), gender: !!match.gender && !!plain(student.gender), feecategory: !!C.studentCategory(student), regulation: !!text(student.regulation) };
  const fits = all.filter(f => C.feeFits(f, { ...student, quota: has.quota ? student.quota : '', gender: has.gender ? student.gender : '' }));
  const loose = Object.keys(has).filter(k => !has[k]), firm = Object.keys(has).filter(k => has[k]), items = new Map(), fees = [], conflicts = [], notes = [];
  for (const f of fits) { const k = `${low(f.feegroup)}|${low(f.feeeitem)}`; items.set(k, [...(items.get(k) || []), f]); }
  for (let rows of items.values()) {
    // A row made for this student's quota or gender is used instead of the row for everyone.
    for (const k of ['quota', 'gender']) if (firm.includes(k) && rows.some(f => plain(f[k]))) rows = rows.filter(f => plain(f[k]));
    const kinds = new Map(); for (const f of rows) { const k = loose.map(x => plain(f[x])).join('|'); kinds.set(k, [...(kinds.get(k) || []), f]); }
    if (kinds.size > 1) {
      const everyone = kinds.get(loose.map(() => '').join('|')), sums = [...kinds.values()].map(l => C.money(l.reduce((t, f) => t + Number(f.amount), 0)));
      if (everyone) rows = everyone; else if (new Set(sums).size === 1) rows = [...kinds.values()][0];
      else {
        const by = loose.filter(k => new Set(rows.map(f => plain(f[k]))).size > 1);
        conflicts.push({ feeitem: text(rows[0].feeeitem), by, options: [...kinds.values()].map((l, n) => ({ label: by.map(k => text(l[0][k]) || 'All').join(', '), amount: sums[n] })) }); continue;
      }
    }
    fees.push(...rows);
  }
  return { fees, conflicts, notes, other: all.length - fits.length };
}
function conflictText(list, student) {
  const c = list[0], by = c.by.map(k => LABEL[k]).join(' and '), blank = c.by.filter(k => !text(k === 'feecategory' ? C.studentCategory(student) : student[k]));
  return `${c.feeitem} has different amounts by ${by} (${c.options.slice(0, 4).map(o => `${o.label}: ₹${o.amount}`).join('; ')}). ${blank.length ? `This student has no ${blank.map(k => LABEL[k]).join(' or ')}. Add it in User management dashboard.` : `Match on ${by} as well.`}`;
}
async function plan(colid, student, scope, match) {
  const all = await Fees.find({ colid, academicyear: scope.academicyear, programcode: exact(scope.programcode), semester: scope.semester }).lean(), out = choose(all, student, match);
  return { ...out, total: C.money(out.fees.reduce((t, f) => t + Number(f.amount), 0)), varies: { gender: all.some(f => plain(f.gender)), quota: all.some(f => plain(f.quota)) } };
}
async function locked(key, fn) {
  if (LedgerLock.db.readyState === 1) await LedgerLock.init().catch(() => {}); // the lock works through its unique index, so that must be ready
  for (let n = 0; ; n++) {
    const now = new Date();
    try { await LedgerLock.updateOne({ key, until: { $lt: now } }, { $set: { until: new Date(+now + 60000) } }, { upsert: true }); break; }
    catch (e) { if (e.code !== 11000) throw e; if (n >= 24) throw fail('This ledger is being created by someone else. Try again in a moment.', 409); await new Promise(r => setTimeout(r, 250)); }
  }
  try { return await fn(); } finally { await LedgerLock.deleteOne({ key }).catch(() => {}); }
}
// Returns { created, existing, nofees }. The due date is the last date to pay from Fees date setup, or empty.
async function ensure(colid, student, scope, match, actor, setup) {
  const old = await existing(colid, student, scope); if (old.length) return { created: 0, existing: old.length, nofees: false };
  return locked(`${colid}|${low(student.regno || student.email)}|${low(scope.academicyear)}|${low(scope.programcode)}|${low(scope.semester)}`, async () => {
    const again = await existing(colid, student, scope); if (again.length) return { created: 0, existing: again.length, nofees: false };
    const p = await plan(colid, student, scope, match); if (p.conflicts.length) throw fail(conflictText(p.conflicts, student), 409);
    if (!p.fees.length) return { created: 0, existing: 0, nofees: true };
    const dates = setup === undefined ? await setupFor(colid, scope) : setup;
    const rows = p.fees.map(f => { const r = C.ledgerRow(student, f, scope, dates?.enddate, actor); if (!dates?.enddate) delete r.duedate; return r; });
    return { created: (await Ledger.insertMany(rows)).length, existing: 0, nofees: false };
  });
}
// Late fine: only while this semester still has an unpaid balance.
async function refreshFine(colid, student, scope, setup, payday, actor) {
  const q = scopeQ(colid, student, scope), dues = await Ledger.find({ ...q, feeid: { $not: /^fine:/ }, balance: { $gt: 0 } }).select('balance').lean();
  const outstanding = C.money(dues.reduce((t, r) => t + (Number(r.balance) || 0), 0));
  const fine = outstanding > 0 ? C.computeFine(setup, payday) : { ...C.computeFine(setup, payday), amount: 0, message: 'Nothing outstanding, so no fine.' };
  const fineDoc = await Ledger.findOne({ colid, ...whose(student), feeid: C.fineKey(scope, student) });
  if (fine.amount > 0) {
    if (fineDoc) {
      // A concession on the fine stays, and what was paid is never reduced.
      const paid = Number(fineDoc.paid) || 0, less = Number(fineDoc.concession) || 0, amount = Math.max(fine.amount, C.money(paid + less)), balance = C.money(amount - paid - less);
      if (amount !== Number(fineDoc.amount) || balance !== Number(fineDoc.balance)) { fineDoc.amount = amount; fineDoc.balance = balance; fineDoc.status = balance > 0 ? 'Active' : 'paid'; await fineDoc.save(); }
    } else await Ledger.create(C.fineRow(student, scope, fine.amount, actor, payday));
  } else if (fineDoc && !(Number(fineDoc.paid) > 0) && !(Number(fineDoc.concession) > 0)) await Ledger.deleteOne({ _id: fineDoc._id });
  return fine;
}
module.exports = { locked, choose, plan, ensure, existing, setupFor, refreshFine, scopeQ, conflictText, exact, plain };
