const test = require('node:test'), assert = require('node:assert/strict'), C = require('../services/marksCombineRules');
const m = (...l) => l.map((total, i) => ({ no: i + 1, total })), v = (l, how) => C.round2(C.combine(l, how).value);
test('marks of two and three examiners are combined by each method', () => {
  assert.deepEqual(['average', 'best', 'lowest', 'first', 'last', 'best2', 'closest2', 'median'].map(x => v(m(40, 61), x)), [50.5, 61, 40, 40, 61, 50.5, 50.5, 50.5]);
  assert.deepEqual(['average', 'best', 'lowest', 'first', 'last', 'best2', 'closest2', 'median'].map(x => v(m(40, 61, 55), x)), [52, 61, 40, 40, 55, 58, 58, 55]);
  assert.equal(v(m(40, 50, 60), 'closest2'), 55, 'equally close: the higher pair'); assert.deepEqual(C.combine(m(40, 61, 55), 'closest2').from, [2, 3]);
});
test('a difference above the limit waits for another examiner, and the final rule is used after that', () => {
  const rule = { ...C.DEFAULT, method: 'average', finalmethod: 'last', limit: 10, limittype: 'percent' }, x = (...l) => l.map((total, i) => ({ id: i, no: i + 1, extra: i > 1, total }));
  assert.equal(C.decide(x(40, null), 80, rule).state, 'waiting'); assert.equal(C.decide(x(40, 48), 80, rule).state, 'ok', 'equal to the limit is allowed'); assert.equal(C.decide(x(40, 48.5), 80, rule).state, 'over');
  assert.equal(C.decide(x(40, 60), 80, rule, true).value, 50, 'accepted'); assert.equal(C.decide(x(40, 60, null), 80, rule).state, 'third'); const d = C.decide(x(40, 60, 52), 80, rule); assert.deepEqual([d.state, d.value, d.final], ['ok', 52, true]);
  assert.equal(C.decide(x(40, 41), 80, { ...rule, rounding: 'up' }).value, 41); assert.equal(C.decide(x(0, 0), 80, rule).value, 0, 'zero is a mark');
});
test('the rule is checked', () => { assert.deepEqual(Object.keys(C.cleanRule({ method: 'x', limit: '-1', rounding: 'z' }).errors).sort(), ['limit', 'method', 'rounding']); assert.ok(C.cleanRule({ limittype: 'percent', limit: '101' }).errors.limit); assert.equal(C.cleanRule({ limit: '' }).value.limit, null); assert.equal(C.cleanRule({ limit: '0' }).value.limit, 0); });
