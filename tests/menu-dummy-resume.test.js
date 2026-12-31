const test = require('node:test'), assert = require('node:assert/strict');
// Runs only on a throwaway database, like menu-dummy-data.test.js. PART=1 or PART=2 runs half of it, so both can run at the same time.
const URL_ = process.env.MENU_GEN_DB && process.env.MENU_GEN_DB.replace(/\/[^/?]+(\?|$)/, `/menu_gen_resume${process.env.PART || ''}$1`), one = process.env.PART !== '2', two = process.env.PART !== '1';
test('a cut off or repeated step is undone first, so the data is the same as in a run without a break', { skip: !URL_ }, async t => {
  const mongoose = require('mongoose'); assert.match(URL_, /127\.0\.0\.1:27998/); await mongoose.connect(URL_); await mongoose.connection.dropDatabase();
  const Run = require('../Models/menudummyrunds'), Snap = require('../Models/menudummysnapds'), User = require('../Models/user'), S = require('../services/menuDummyData'), R = require('../services/menuDummyRun'), D = require('../Models/onboardingdeskds');
  t.after(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }); t.mock.method(console, 'error', () => {}); Object.assign(R.TIME, { beat: 40, stale: 400, wait: 4000, poll: 30 });
  const u = await User.create({ colid: 7, email: 'a@x.test', role: 'All', name: 'a', regno: 'a', password: 'x', phone: '9999999999', programcode: 'NA', admissionyear: 'NA', semester: 'NA', section: 'NA', department: 'x', status: 1 }), admin = { _id: u._id, name: 'a', email: 'a@x.test', role: 'All', colid: 7 };
  await require('../Models/academicmasterinstitutionds').create({ colid: 7, institution: 'City' });
  const stopAt = {}, wrap = i => { const real = S.steps[i][2]; S.steps[i][2] = async c => { const m = await real(c); if (stopAt[i]) await stopAt[i](c); return m; }; }; S.steps.forEach((_, i) => wrap(i));
  const counts = async run => Object.fromEntries(await Promise.all((await S.tracked(run)).map(async x => [x.name, await x.Model.countDocuments(x.where)]))), go = async (id, to = S.steps.length) => { let r; do { r = await R.next(admin, id); assert.notEqual(r.status, 'Failed', r.error); } while (r.status === 'Running' && r.step < to); return r; };
  const id = (await S.start(admin))._id; await assert.rejects(R.repeat({ ...admin, colid: 8 }, id, 0), /deleted/); await assert.rejects(R.abort({ ...admin, colid: 8 }, id), /deleted/);
  let r = await go(id); const whole = await counts(r); assert.equal(r.status, 'Completed'); assert.equal((await R.choices(r)).points.length, S.steps.length); assert.equal((await R.choices(r)).resume, null);
  // Each step, at the end of its work, dies as in a server restart; it is aborted and resumed.
  const same = async () => { const now = await counts(await Run.findById(id).lean()); assert.deepEqual(now, whole); };
  for (const bad of [-1, 99, '3', 1.5, null, undefined]) await assert.rejects(R.repeat(admin, id, bad), /Choose a step/);
  if (one) {
  await R.repeat(admin, id, 0); const died = [];
  for (let i = 0; i < S.steps.length; i++) {
    let dead = false; stopAt[i] = async () => { dead = true; await Run.updateOne({ _id: id }, { $set: { claim: 'other', beatAt: new Date(Date.now() - 1000) } }); };
    await R.next(admin, id); assert.ok(dead); delete stopAt[i]; r = await Run.findById(id).lean(); assert.equal(r.step, i); assert.equal(R.state(r), 'stuck'); await assert.rejects(R.next(admin, id), /interrupted/); await assert.rejects(R.repeat(admin, id, i), /Abort it first/);
    r = await R.abort(admin, id); assert.equal(r.status, 'Stopped'); assert.equal((await R.choices(r)).resume, i, S.steps[i][0]); await R.repeat(admin, id, i); r = await R.next(admin, id); assert.notEqual(r.status, 'Failed', r.error); assert.equal(r.step, i + 1); died.push(i);
  }
  assert.equal(r.status, 'Completed'); assert.equal(died.length, S.steps.length); await same();
  }
  if (two) {
  // Repeat from a step in the middle, and from each kind of step near the end.
  for (const from of [28, 25, 19, 13, 5]) { r = await R.repeat(admin, id, from); assert.equal(r.done.length, from); assert.equal(r.result, null); r = await go(id); assert.equal(r.status, 'Completed'); await same(); }
  // Abort while a step is really running: it stops, and the run can go on.
  await R.repeat(admin, id, 21); let entered; const inside = new Promise(ok => { entered = ok; }); stopAt[21] = async c => { entered(); for (let i = 0; i < 100; i++) { await new Promise(x => setTimeout(x, 20)); c.check(); } };
  const running = R.next(admin, id); await inside; await assert.rejects(R.next(admin, id), /already running/); await assert.rejects(R.remove(await Run.findById(id).lean()), /still running/); r = await R.abort(admin, id); assert.equal(r.status, 'Stopped'); assert.equal((await running).status, 'Stopped'); delete stopAt[21]; assert.equal(r.step, 21);
  await assert.rejects(R.repeat(admin, id, 22), /not run yet/); await R.repeat(admin, id, 21); await go(id); await same();
  // A failed step can be resumed too.
  await R.repeat(admin, id, 27); stopAt[27] = async () => { throw new Error('cut off'); }; r = await R.next(admin, id); assert.equal(r.status, 'Failed'); assert.match(r.error, /cut off/); delete stopAt[27]; await R.repeat(admin, id, 27); await go(id); await same();
  // A run of the first version: no restore points, and a step that was cut off by the restart.
  for (const i of [18, 21, 26]) {
    await R.repeat(admin, id, i); await new Promise(x => setTimeout(x, 1100)); const cut = new Date(); stopAt[i] = async () => { await Run.updateOne({ _id: id }, { $set: { claim: 'other' } }); }; await R.next(admin, id); delete stopAt[i]; await Snap.deleteMany({});
    await Run.collection.updateOne({ _id: id }, { $set: { busyAt: cut }, $unset: { beatAt: 1, claim: 1, dirty: 1, stop: 1, cutAt: 1 } }); r = await R.abort(admin, id); assert.equal(r.status, 'Stopped'); const c = await R.choices(r); assert.deepEqual([c.points, c.resume, c.unsure], [[0, i], i, true]);
    await assert.rejects(R.repeat(admin, id, i - 1), /step 1/); await R.repeat(admin, id, i); await go(id); await same();
  }
  await Snap.deleteMany({}); await Run.collection.updateOne({ _id: id }, { $set: { status: 'Failed', step: 9 }, $unset: { dirty: 1, cutAt: 1 } }); assert.equal((await R.choices(await Run.findById(id).lean())).resume, 0); await R.repeat(admin, id, 0); r = await go(id); await same();
  }
  await R.remove(r); assert.equal(await Snap.countDocuments(), 0); assert.equal(await Run.countDocuments(), 0); assert.ok(Object.values(await counts(r)).every(n => !n));
});
