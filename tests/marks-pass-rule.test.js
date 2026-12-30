const test = require('node:test'), assert = require('node:assert/strict'), pm = require('../services/pharmacyMarks'), { structuresFromRows } = require('../services/coordinatorSetupRules');
const part = (id, name, marks, x = {}) => ({ name, fullmarks: marks, subcomponents: [{ _id: id, name: 'P', fullmarks: marks, scaledmarks: marks, questions: 1 }], ...x }), A = 'a'.repeat(24), B = 'b'.repeat(24);
const make = (x, a = {}, b = {}) => pm.normaliseStructure({ name: 'S', fullmarks: 100, scaledfullmarks: 100, components: [part(A, 'Internal', 30, a), part(B, 'Theory', 70, b)], ...x }, 'general');
const run = (s, a, b) => { const r = pm.processStudent(s, { ...(a == null ? {} : { [A]: { total: a } }), ...(b == null ? {} : { [B]: { total: b } }) }); return [r.components.map(c => c.result).join('/'), r.overallresult, r.result, r.failedin.join()]; };
test('the result follows the rule of the structure', () => {
  const yes = { trackpass: true, passmarks: 12 }, both = { trackpass: true, passmarks: 40, failany: true };
  assert.deepEqual(run(make(), 1, 1), ['/', '', '', '']);
  assert.deepEqual(run(make(both, yes), 11, 60), ['Fail/', 'Pass', 'Fail', 'Internal']);
  assert.deepEqual(run(make({ ...both, failany: false }, yes), 11, 60), ['Fail/', 'Pass', 'Pass', 'Internal']);
  assert.deepEqual(run(make(both, yes), 12, 28), ['Pass/', 'Pass', 'Pass', ''], 'exactly the pass marks');
  assert.deepEqual(run(make(both, yes), 12, 27), ['Pass/', 'Fail', 'Fail', 'Overall']);
  assert.deepEqual(run(make(both, yes), null, 60), ['Pending/', 'Pass', 'Pending', ''], 'missing marks are not a fail');
  assert.deepEqual(run(make(both, yes), 11, null), ['Fail/', 'Pending', 'Fail', 'Internal']);
  assert.deepEqual(run(make({ failany: true }, yes), 11, 60), ['Fail/', '', 'Fail', 'Internal'], 'components only');
});
test('wrong pass marks are refused and unused ones are dropped', () => {
  assert.throws(() => make({}, { trackpass: true, passmarks: '' }), /Enter Pass marks of Internal/); assert.throws(() => make({}, { trackpass: true, passmarks: 31 }), /cannot be more/); assert.throws(() => make({ trackpass: true, passmarks: 101 }), /Overall pass marks/); assert.throws(() => make({ failany: true }), /at least one component/); assert.throws(() => make({}, { trackpass: true, passmarks: 12, remedial: { maxmarks: 10 } }), /no remedial student could pass/);
  assert.equal(make({}, { trackpass: false, passmarks: 12 }).components[0].passmarks, null); assert.deepEqual(pm.ruleStamp(make(), make()), {}); assert.ok(pm.ruleStamp(make(), make({ trackpass: true, passmarks: 40 })).rulesat);
});
test('pass marks from Excel', () => {
  const r = { name: 'X', fullmarks: 100, component: 'Internal', componentmarks: 30, componentpassmarks: 12, subcomponent: 'T', subfullmarks: 30, overallpassmarks: 40, failinany: 'Yes' }, two = { ...r, component: 'Theory', componentmarks: 70, componentpassmarks: '', subfullmarks: 70 };
  const d = structuresFromRows([r, two]).drafts[0].doc; assert.deepEqual([d.passmarks, d.failany, d.components.map(c => c.passmarks)], [40, true, [12, null]]);
  assert.match(structuresFromRows([r, { ...two, overallpassmarks: 50 }]).errors[0], /overall pass marks differ/); assert.match(structuresFromRows([{ ...r, failinany: 'May' }, { ...two, failinany: 'May' }]).errors[0], /Yes or No/); assert.match(structuresFromRows([{ ...r, componentpassmarks: 40 }, two]).errors[0], /cannot be more/);
});
