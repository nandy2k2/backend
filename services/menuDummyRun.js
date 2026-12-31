// Running the steps of the Menu dummy data generator: one step per request, abort, resume and repeat.
// A running step reports every few seconds (beatAt). When the reports stop, the server was restarted and the step can be aborted.
// Before each step a restore point is saved. A step that did not finish (dirty) is undone from it before it runs again.
const crypto = require('crypto'), mongoose = require('mongoose'), Run = require('../Models/menudummyrunds'), Snap = require('../Models/menudummysnapds'), S = require('./menuDummyData');
const TIME = { beat: 4000, stale: 20000, wait: 12000, poll: 250 }; // changed by the tests
const { steps, fail } = S, EMPTY = () => ({ data: {}, exam: {}, students: [], staff: [] }), sleep = ms => new Promise(r => setTimeout(r, ms)), total = steps.length;
const ABORTED = 'Aborted', dirtyOf = run => run.dirty ?? (run.status === 'Failed'); // Runs of the first version have no mark.
// A step of the first version never reported, so it cannot be running any more: the program that ran it was replaced.
const state = run => (!run.busyAt ? 'idle' : run.beatAt && Date.now() - new Date(run.beatAt) < TIME.stale ? 'busy' : 'stuck');
const hash = docs => crypto.createHash('sha1').update(mongoose.mongo.BSON.serialize({ docs })).digest('hex');

// ---------- Restore points ----------
const heads = run => Snap.find({ colid: run.colid, runid: String(run._id), kind: 'head', step: { $lte: run.step } }).select('step').lean().then(l => l.map(h => h.step));
const read = async t => (await t.Model.find(t.where).select(t.binary ? '-data' : {}).sort({ _id: 1 }).lean());
async function save(run) {
  const at = { colid: run.colid, runid: String(run._id) }, step = run.step, last = step ? await Snap.findOne({ ...at, kind: 'head', step: step - 1 }).lean() : null, parts = {};
  await Snap.deleteMany({ ...at, step: { $gte: step } });
  for (const t of await S.tracked(run)) { const docs = await read(t); if (!docs.length) continue; const h = hash(docs), old = last?.parts?.[t.name]; if (old?.hash === h) { parts[t.name] = old; continue; } await Snap.collection.insertOne({ ...at, kind: 'docs', step, name: t.name, docs, createdAt: new Date() }); parts[t.name] = { step, hash: h }; }
  await Snap.collection.insertOne({ ...at, kind: 'head', step, state: { data: run.data, exam: run.exam, students: run.students, staff: run.staff }, parts, createdAt: new Date() }); // Last, so a point is complete or absent.
}
async function restore(run, head) {
  const at = { colid: run.colid, runid: String(run._id) }, list = []; for (const t of await S.tracked(run)) list.push({ ...t, now: await read(t) }); // Everything is found first: some records are found through others.
  for (const { Model, name, binary, now } of list) {
    const part = head.parts?.[name], old = part ? (await Snap.findOne({ ...at, kind: 'docs', step: part.step, name }).lean())?.docs || [] : [], was = new Map(old.map(d => [String(d._id), d])), here = new Map(now.map(d => [String(d._id), d]));
    const extra = now.filter(d => !was.has(String(d._id))).map(d => d._id); if (extra.length) await Model.collection.deleteMany({ _id: { $in: extra } });
    for (const [id, d] of was) { const cur = here.get(id); if (cur && hash([cur]) === hash([d])) continue; if (!binary) await Model.collection.replaceOne({ _id: d._id }, d, { upsert: true }); else if (cur) { const { _id, ...set } = d; await Model.collection.updateOne({ _id }, { $set: set }); } }
  }
  await Snap.deleteMany({ ...at, step: { $gt: run.step } }); Object.assign(run, EMPTY(), head.state);
}
// A step cut off before restore points existed: what was added since it began is removed. Ids only hold the second, so in that
// first second the order of the ids decides: a record after the first one known to be from this step is from this step too.
async function undoSince(run, since) {
  const list = []; for (const t of await S.tracked(run)) list.push({ ...t, now: await read(t) });
  const timed = d => d.createdAt instanceof Date, first = list.flatMap(t => t.now).filter(d => timed(d) && d.createdAt >= since).map(d => String(d._id)).sort()[0];
  const mine = d => (timed(d) ? d.createdAt >= since : d._id.getTimestamp?.() > since || (!!first && String(d._id) > first));
  for (const { Model, now } of list) { const ids = now.filter(mine).map(d => d._id); if (ids.length) await Model.collection.deleteMany({ _id: { $in: ids } }); }
}
async function prepare(run) {
  if (!dirtyOf(run)) return save(run);
  if (!run.step) { await S.wipe(run); await Snap.deleteMany({ colid: run.colid, runid: String(run._id) }); Object.assign(run, EMPTY()); return undefined; }
  const head = await Snap.findOne({ colid: run.colid, runid: String(run._id), kind: 'head', step: run.step }).lean();
  if (head) return restore(run, head);
  if (!run.cutAt) throw fail('There is no restore point for this step. Repeat from step 1.');
  await undoSince(run, new Date(run.cutAt)); return save(run);
}

// ---------- Run ----------
async function find(admin, id) { const run = await Run.findOne({ _id: id, colid: admin.colid }).lean(); if (!run) throw fail('This dummy data was deleted', 404); return run; }
async function next(admin, id) {
  const { colid } = admin, claim = crypto.randomUUID(), now = new Date(), run = await Run.findOneAndUpdate({ _id: id, colid, status: 'Running', busyAt: null }, { $set: { busyAt: now, beatAt: now, claim, stop: false } }, { new: true }).lean();
  if (!run) { const old = await find(admin, id); if (old.status !== 'Running') return old; throw fail(state(old) === 'busy' ? 'A step is already running. Wait a moment, or abort it.' : 'This step was interrupted. Abort it, then resume.', 409); }
  const [title, , work] = steps[run.step], began = Date.now(), mine = { _id: run._id, colid, claim }; let set, cancelled = false;
  const beat = setInterval(() => { Run.findOneAndUpdate(mine, { $set: { beatAt: new Date() } }, { new: true }).select('stop').lean().then(r => { if (!r || r.stop) cancelled = true; }).catch(() => {}); }, TIME.beat);
  const check = () => { if (cancelled) throw fail(ABORTED); };
  try {
    await prepare(run); check(); const ready = await Run.updateOne(mine, { $set: { dirty: true } }); if (!ready.matchedCount) throw fail(ABORTED);
    const message = await work(S.ctx(run, admin, check)), done = [...run.done, { title, message, ms: Date.now() - began }], last = done.length === total;
    set = { data: run.data, exam: run.exam, students: run.students, staff: run.staff, done, step: done.length, dirty: false, cutAt: null, ...(last ? { status: 'Completed', result: run.result, finishedAt: new Date() } : {}) };
  } catch (e) { if (e.message === ABORTED) set = { status: 'Stopped', dirty: true }; else { console.error('Menu dummy data:', title, e); set = { status: 'Failed', dirty: true, error: `${title}: ${e.message}` }; } }
  finally { clearInterval(beat); }
  // The claim is checked, so a step that was given up on can never change the run afterwards.
  const saved = await Run.findOneAndUpdate(mine, { $set: { ...set, busyAt: null, claim: null } }, { new: true }).lean(); if (!saved) return find(admin, id);
  return saved.stop && saved.status === 'Running' ? Run.findOneAndUpdate({ _id: run._id, colid, busyAt: null, status: 'Running' }, { $set: { status: 'Stopped', stop: false } }, { new: true }).lean().then(r => r || find(admin, id)) : saved;
}
async function abort(admin, id) {
  const { colid } = admin, until = Date.now() + TIME.wait;
  for (;;) {
    const run = await find(admin, id), how = state(run); if (run.status !== 'Running') return run;
    if (how === 'busy') { if (!run.stop) await Run.updateOne({ _id: id, colid, claim: run.claim }, { $set: { stop: true } }); if (Date.now() > until) throw fail('The step is still finishing its last record. Click Abort again in a few seconds.', 409); await sleep(TIME.poll); continue; }
    const same = { _id: id, colid, status: 'Running', busyAt: run.busyAt || null, beatAt: run.beatAt || null };
    const out = await Run.findOneAndUpdate(same, { $set: { status: 'Stopped', stop: false, ...(how === 'stuck' ? { busyAt: null, claim: null, dirty: true, cutAt: run.beatAt ? run.cutAt || null : run.busyAt } : {}) } }, { new: true }).lean(); if (out) return out;
  }
}
// Steps that can be repeated, and the one to resume from. Every step uses what the steps before it made, so the ones after it run again too.
async function choices(run) {
  const have = await heads(run), dirty = dirtyOf(run), here = run.step < total && (!dirty || !run.step || have.includes(run.step) || !!run.cutAt);
  return { points: [...new Set([0, ...have.filter(s => s < total), ...(here ? [run.step] : [])])].sort((a, b) => a - b), resume: run.step >= total ? null : here ? run.step : 0, unsure: !!(dirty && run.step && run.cutAt && !have.includes(run.step)) };
}
async function repeat(admin, id, step) {
  const run = await find(admin, id); if (run.busyAt) throw fail('A step is still marked as running. Abort it first.', 409);
  if (!Number.isInteger(step) || step < 0 || step >= total) throw fail('Choose a step from the list'); const { points } = await choices(run);
  if (step > run.step) throw fail('That step has not run yet. Resume instead.'); if (!points.includes(step)) throw fail('There is no restore point for this step. Repeat from step 1.');
  const out = await Run.findOneAndUpdate({ _id: id, colid: admin.colid, busyAt: null, status: run.status, step: run.step }, { $set: { status: 'Running', step, done: run.done.slice(0, step), dirty: step < run.step ? true : dirtyOf(run), stop: false, error: '', result: null, finishedAt: null, ...(step < run.step ? { cutAt: null } : {}) } }, { new: true }).lean();
  if (!out) throw fail('Someone else changed this run. Refresh the page.', 409); return out;
}
async function remove(run) {
  if (state(run) === 'busy') throw fail('A step is still running. Abort it first, then delete.', 409);
  const deleted = await S.remove(run); await Snap.deleteMany({ colid: run.colid, runid: String(run._id) }); return deleted;
}
module.exports = { TIME, state, next, abort, repeat, choices, remove };
