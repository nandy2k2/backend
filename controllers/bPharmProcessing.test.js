const test = require('node:test');
const assert = require('node:assert/strict');
const router = require('./bPharmProcessing');
const Setup = require('../Models/bpharmassessmentds');
const Marks = require('../Models/bpharmassessmentmarksds');
const User = require('../Models/user');
const Result = require('../Models/bpharmassessmentresultds');
const handler = path => router.stack.find(layer => layer.route?.path === path).route.stack[0].handle;
const chain = rows => ({ select() { return this; }, lean: async () => rows });
test('filtered processing is tenant scoped, includes full schemes, is repeatable and rejects stale input', async () => {
  const originals = [Setup.find, Marks.find, User.find, Result.find, Result.init, Result.findOneAndUpdate, Marks.updateOne];
  const c = '507f1f77bcf86cd799439011', u = '507f1f77bcf86cd799439012';
  const base = { coursemapid: c, academicyear: '2026', regulation: 'R', programcode: 'P', program: 'B Pharm', semester: '1', coursecode: 'BP1', course: 'Course', coursetype: 'Theory', component: 'Internal', noofquestions: 2, subcomponenttotal: 20, weightage: 50, componenttotal: 100, componentweightage: 100 };
  const setups = [{ ...base, _id: 'A', subcomponent: 'Mid' }, { ...base, _id: 'B', subcomponent: 'Quiz' }];
  const marks = setups.map((row, index) => ({ ...row, _id: `M${index}`, setupid: row._id, studentid: u, student: 'Alice', marks: index ? [10, 10] : [5, 5], revision: 0 }));
  const before = JSON.stringify(marks), snapshots = new Map(); let writes = 0;
  const scoped = rows => query => { assert.equal(query.colid, 30); assert.equal(query.academicyear, '2026'); return chain(rows); };
  Setup.find = scoped(setups); Marks.find = scoped(marks); Result.find = query => { assert.equal(query.colid, 30); return chain([...snapshots.values()]); };
  User.find = query => { assert.equal(query.colid, 30); assert.ok(query.role.test('Student')); return chain([{ ...base, _id: u, name: 'Alice' }]); };
  Result.init = async () => {};
  Marks.updateOne = async () => { throw Error('Raw marks must never be changed'); };
  Result.findOneAndUpdate = async (filter, update, options) => {
    assert.equal(filter.colid, 30); assert.equal(filter.coursemapid, c); assert.equal(filter.studentid, u); assert.equal(options.upsert, true);
    assert.equal(update.$set.subcomponents.length, 2); assert.equal(update.$set.weightedtotal, 75); assert.equal(update.$set.processedby, 'admin@test');
    snapshots.set(`${c}:${u}`, update.$set); writes++; return update.$set;
  };
  try {
    const actor = { colid: 30, email: 'admin@test' }, body = { colid: 999, academicyear: '2026', view: 'subcomponents', filters: [{ field: 'subcomponent', operator: 'eq', value: 'Mid' }] };
    const response = () => ({ status(code) { this.code = code; return this; }, json(data) { this.data = data; } });
    let res = response(); await handler('/load')({ actor, body }, res);
    assert.equal(res.data.rows.length, 1); assert.equal(res.data.rows[0].weightedmarks, 25);
    const row = res.data.rows[0], targets = [{ key: row.groupkey, fingerprint: row.fingerprint, coursemapid: c, studentid: u }];
    res = response(); await handler('/process')({ actor, body: { ...body, targets } }, res); assert.equal(res.data.processed, 1);
    res = response(); await handler('/process')({ actor, body: { ...body, targets } }, res); assert.equal(res.data.processed, 1); assert.equal(snapshots.size, 1); assert.equal(writes, 2); assert.equal(JSON.stringify(marks), before);
    res = response(); await handler('/load')({ actor, body }, res); assert.equal(res.data.rows[0].processingstatus, 'Processed');
    marks[0].marks = [6, 5];
    res = response(); await handler('/process')({ actor, body: { ...body, targets } }, res); assert.equal(res.data.processed, 0); assert.match(res.data.errors[0].message, /changed/); assert.equal(writes, 2);
  } finally { [Setup.find, Marks.find, User.find, Result.find, Result.init, Result.findOneAndUpdate, Marks.updateOne] = originals; }
});
