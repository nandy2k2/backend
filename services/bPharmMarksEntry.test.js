const test = require('node:test');
const assert = require('node:assert/strict');
const { marksFor, preloaded, tokenFor, studentScope } = require('./bPharmMarksEntry');
const setup = { _id: 'S', noofquestions: 3, subcomponenttotal: 10, academicyear: '2026', regulation: 'R', programcode: 'P', semester: '1' };
test('marks preserve blank versus zero, decimals and subcomponent maximum', () => {
  assert.deepEqual(marksFor(['2.5', '', 0], setup), { marks: [2.5, null, 0], total: 2.5 });
  assert.equal(marksFor([.1, .2, null], setup).total, .3);
  for (const marks of [[11, null, null], [5, 5, 1], [-1, null, null], ['abc', null, null], [true, null, null], [1]]) assert.throws(() => marksFor(marks, setup));
});
test('preload extends new questions but never discards previously entered trailing marks', () => {
  assert.deepEqual(preloaded({ marks: [1] }, setup), [1, null, null]);
  assert.throws(() => preloaded({ marks: [1, 2, 3, 0] }, setup), /not been discarded/);
  assert.deepEqual(preloaded({ marks: [1, 2, 3, null] }, setup), [1, 2, 3]);
});
test('setup token changes with configuration and students match by codes rather than program name', () => {
  assert.notEqual(tokenFor(setup), tokenFor({ ...setup, noofquestions: 4 }));
  assert.notEqual(tokenFor(setup), tokenFor({ ...setup, subcomponenttotal: 20 }));
  const scope = studentScope(setup, 30);
  assert.equal(scope.colid, 30); assert.equal(scope.programcode, 'P'); assert.equal(scope.program, undefined); assert.ok(scope.role.test('Student'));
});
