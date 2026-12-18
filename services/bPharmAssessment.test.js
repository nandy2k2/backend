const test = require('node:test');
const assert = require('node:assert/strict');
const { numericFields, values, template, contextFields } = require('./bPharmAssessment');
test('bulk template contains all fields and valid percentage samples', () => {
  const sample = template();
  assert.deepEqual(Object.keys(sample), ['id', 'coursemapid', ...contextFields, 'component', 'subcomponent', ...numericFields.map(field => field.name)]);
  const output = values(sample);
  assert.equal(output.noofquestions, 20); assert.equal(output.subcomponenttotal, 20); assert.equal(output.weightage, 20); assert.equal(output.componenttotal, 100); assert.equal(output.componentweightage, 50);
});
test('question count is integral, totals nonnegative and weightages are percentages', () => {
  for (const input of [{ noofquestions: 1.5 }, { noofquestions: 0 }, { subcomponenttotal: -1 }, { weightage: 101 }, { componentweightage: -1 }, { componenttotal: '' }, { component: ' ' }]) assert.throws(() => values({ ...template(), ...input }));
  assert.equal(values({ ...template(), weightage: '25.5' }).weightage, 25.5);
});
