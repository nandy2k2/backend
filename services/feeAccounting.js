const mongoose = require('mongoose');
const { Mapping, State, Posting, Failure } = require('../Models/feeaccountingds');
const { createHash } = require('node:crypto');
const Ledger = require('../Models/ledgerstud');
const Journal = require('../Models/mjournal2');
const Account = require('../Models/accountds');
const plan = require('./feeAccountingPlan');
let ready;
function ensureReady() {
  if (!ready) ready = Promise.all([Mapping, State, Posting, Failure, Journal].map(Model => Model.createIndexes())).catch(error => { ready = null; throw error; });
  return ready;
}

function metadata(row = {}) {
  return Object.fromEntries(['regno', 'student', 'feeitem', 'feecategory', 'academicyear'].map(k => [k, row[k] || '']));
}
async function recordError(colid, ledgerid, error) {
  const row = await Ledger.findOne({ _id: ledgerid, colid }).lean();
  await upsert(State, { colid, ledgerid }, { $set: { ...(row ? metadata(row) : {}), ...(row ? { snapshot: row } : {}), state: 'Error', error: error.message }, $setOnInsert: { revision: 0, targets: [] } });
  const fingerprint = createHash('sha256').update(error.message).digest('hex');
  await upsert(Failure, { colid, ledgerid, fingerprint }, { $set: { ...(row ? metadata(row) : {}), snapshot: row, state: 'Error', error: error.message, resolvedAt: null }, $inc: { attempts: 1 } });
}
async function upsert(Model, filter, update) {
  try { await Model.updateOne(filter, update, { upsert: true }); }
  catch (error) { if (error.code !== 11000) throw error; await Model.updateOne(filter, update); }
}
async function sync(colid, ledgerid, actor = 'Automatic') {
  await ensureReady();
  // Source values and the projection are read in one transaction; no fee data is modified.
  for (let attempt = 0; attempt < 3; attempt++) {
    const session = await mongoose.startSession();
    try {
      let outcome = 'unchanged';
      await session.withTransaction(async () => {
        const row = await Ledger.findOne({ _id: ledgerid, colid }).session(session).lean();
        const previous = await State.findOne({ colid, ledgerid }).session(session).lean();
        const mappings = await Mapping.find({ colid }).session(session).lean();
        const mapping = row && plan.selectMapping(row, mappings);
        if (row && (!mapping || !mapping.enabled)) { outcome = 'skipped'; return; }
        if (!row && !previous) return;
        const accounts = row ? await Account.find({ colid }).session(session).lean() : [];
        const next = row ? plan.targets(row, mapping, accounts) : [];
        const entries = plan.delta(previous?.targets, next);
        if (!entries.length) {
          if (previous?.state === 'Error') await State.updateOne({ _id: previous._id }, { $set: { state: 'Posted', error: '' } }, { session });
          await Failure.updateMany({ colid, ledgerid, state: 'Error' }, { $set: { state: 'Resolved', resolvedAt: new Date() } }, { session });
          return;
        }
        const revision = (previous?.revision || 0) + 1;
        const transactionref = `FEE-${ledgerid}-${revision}`;
        const source = row || previous.snapshot || {};
        const meta = metadata(source);
        const now = new Date();
        const sourceAmounts = row ? plan.amounts(row) : { paid: 0, refunded: 0 };
        const priorValue = value => { try { return plan.paise(value); } catch { return 0; } };
        const priorAmounts = { paid: priorValue(previous?.snapshot?.paid), refunded: priorValue(previous?.snapshot?.refundedamount) };
        const lines = entries.map(line => ({
          ...line, name: actor, user: actor, colid, type: line.paise > 0 ? 'Debit' : 'Credit',
          amount: Math.abs(line.paise) / 100, debit: Math.max(0, line.paise) / 100, credit: Math.max(0, -line.paise) / 100,
          transactionref, transaction: `Student fee ${line.kind}${line.paise < 0 ? ' / adjustment' : ''}`,
          activitydate: !previous || (line.kind === 'Payment' && sourceAmounts.paid > priorAmounts.paid) || (line.kind === 'Refund' && sourceAmounts.refunded > priorAmounts.refunded) ? line.activitydate : now, status1: 'Active',
          comments: `Automatic fee accounting; ledger ${ledgerid}; revision ${revision}`, feeAccounting: true,
          feeAccountingLedgerId: ledgerid, feeAccountingRevision: revision, feeAccountingLine: entries.indexOf(line)
        }));
        const debitTotal = lines.reduce((s, l) => s + plan.paise(l.debit), 0) / 100;
        const creditTotal = lines.reduce((s, l) => s + plan.paise(l.credit), 0) / 100;
        await Journal.insertMany(lines, { session });
        await Posting.create([{ colid, ledgerid, revision, ...meta, transactionref, entries: lines, snapshot: source, actor, state: 'Posted', debitTotal, creditTotal }], { session });
        await State.updateOne({ colid, ledgerid }, { $set: { ...meta, revision, targets: next, snapshot: source, state: 'Posted', error: '', mappingid: String(mapping?._id || previous?.mappingid || ''), debitTotal, creditTotal } }, { session, upsert: true });
        await Failure.updateMany({ colid, ledgerid, state: 'Error' }, { $set: { state: 'Resolved', resolvedAt: new Date() } }, { session });
        outcome = 'posted';
      });
      return outcome;
    } catch (error) {
      if ((error.code === 11000 || error.hasErrorLabel?.('TransientTransactionError')) && attempt < 2) continue;
      throw error;
    } finally { await session.endSession(); }
  }
}
const filterFields = ['academicyear', 'regno', 'student', 'feecategory', 'feeitem', 'institution', 'programcode', 'semester'];
function query(colid, filters = []) {
  const q = { colid };
  const list = Array.isArray(filters) ? filters : filters && typeof filters === 'object' ? Object.entries(filters).map(([field,value])=>({field,value})) : null;
  if (!list) throw Error('Invalid accounting filters');
  for (const f of list) if (filterFields.includes(f?.field) && f.value !== '' && f.value != null) {
    q[f.field] = Array.isArray(f.value) ? { $in: f.value.map(String) } : String(f.value);
  }
  return q;
}
function stateQuery(scope) {
  return Object.fromEntries(Object.entries(scope).map(([k, v]) => [['institution', 'programcode', 'semester'].includes(k) ? `snapshot.${k}` : k, v]));
}
async function isEnabled(row) { return Boolean(plan.selectMapping(row, await Mapping.find({ colid: row.colid }).lean())?.enabled); }
async function run(colid, filters = [], actor = 'Automatic') {
  const result = { processed: 0, failed: 0, unchanged: 0, skipped: 0, errors: [] };
  const scope = query(colid, filters);
  const mappings = await Mapping.find({ colid }).lean(), accounts = await Account.find({ colid }).lean();
  const states = new Map((await State.find(stateQuery(scope)).select('ledgerid targets state').lean()).map(s => [s.ledgerid, s]));
  const visit = async (id, row) => {
    try {
      if (row) {
        const mapping = plan.selectMapping(row, mappings);
        if (!mapping?.enabled) { result.skipped++; return; }
        const previous = states.get(String(id));
        if (previous?.state === 'Posted' && !plan.delta(previous.targets, plan.targets(row, mapping, accounts)).length) { result.unchanged++; return; }
      }
      const status = await sync(colid, String(id), actor); result[status === 'posted' ? 'processed' : status]++;
    }
    catch (e) { await recordError(colid, String(id), e); result.failed++; if (result.errors.length < 100) result.errors.push({ ledgerid: String(id), message: e.message }); }
  };
  for await (const row of Ledger.find(scope).lean().cursor()) await visit(row._id, row);
  // Previously posted deleted rows must be reversed too, including bulk/native deletes.
  const existingIds = new Set((await Ledger.find({ colid, _id: { $in: [...states.keys()] } }).select('_id').lean()).map(r => String(r._id)));
  for (const state of states.values()) {
    if (state.targets?.length && !existingIds.has(state.ledgerid)) await visit(state.ledgerid);
  }
  return result;
}
let busy = false, requested = false, timer;
async function sweep() {
  if (busy || mongoose.connection.readyState !== 1) { requested = true; return; }
  busy = true; requested = false;
  try {
    const colids = [...new Set([...(await Mapping.distinct('colid', { enabled: true })), ...(await State.distinct('colid', { 'targets.0': { $exists: true } }))])];
    for (const colid of colids) await run(colid);
  } catch (e) { console.error('Fee accounting reconciliation failed:', e.message); }
  finally { busy = false; if (requested) requestSweep(); }
}
function requestSweep() {
  if (timer) return;
  timer = setTimeout(() => { timer = null; void sweep(); }, 1000);
  timer.unref?.();
}
async function start() {
  const interval = setInterval(() => void sweep(), 60000);
  interval.unref?.();
  requestSweep();
  await ensureReady();
}
module.exports = { sync, run, query, stateQuery, filterFields, requestSweep, start, ensureReady, isEnabled };
