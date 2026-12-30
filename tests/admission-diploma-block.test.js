const test = require('node:test'), assert = require('node:assert/strict');
const D = require('../utils/admissionDiplomaBlock'), setup = require('../services/crm2FormSetup');
const Application = require('../Models/admissionapplicationdynamic'), Field = require('../Models/admissionformfield'), C = require('../controllers/admissiondynamiccontroller');
const now = new Date(2026, 5, 1);
const ok = { diploma_program: 'Civil Engineering', diploma_university: 'GTU', diploma_college: 'Government Polytechnic', diploma_year: '2024', diploma_medium: 'Gujarati', diploma_result_status: 'Declared', diploma_score_type: 'CGPA', diploma_score: '8.4' };
const call = async (fn, body) => { let code = 200, data; const res = { status: c => { code = c; return res; }, json: d => { data = d; return res; } }; await fn({ body, query: {}, params: {} }, res); return { code, data }; };

test('every answer has a column; Awaited keeps no score and a page without the block clears nothing', () => {
  for (const k of D.COLUMNS) assert(Application.schema.path(k), k);
  assert.deepEqual(D.diplomaFields({ name: 'x' }), {});
  const a = D.diplomaFields({ ...ok, diploma_result_status: 'Awaited' }); assert.equal(a.diploma_score, ''); assert.equal(a.diploma_score_type, ''); assert.equal(a.diploma_program, 'Civil Engineering');
  assert.deepEqual(D.MEDIUMS.slice(0, 3), ['English', 'Hindi', 'Gujarati']);
});
test('blank only when optional, complete once started, and scores in range', () => {
  const p = (more, required = true) => D.diplomaProblem({ ...ok, ...more }, required, now);
  assert.equal(p(), ''); assert.equal(D.diplomaProblem({}, false, now), ''); assert.match(D.diplomaProblem({}, true, now), /program name is missing/);
  assert.match(p({ diploma_college: '' }, false), /college name is missing/); assert.match(p({ diploma_medium: 'French' }), /medium from the list/);
  assert.match(p({ diploma_score: '' }), /score is missing/); assert.match(p({ diploma_score_type: '' }), /score type/);
  assert.match(p({ diploma_score: '10.5' }), /between 0 and 10/); assert.equal(p({ diploma_score_type: 'Percentage', diploma_score: '72.5' }), ''); assert.match(p({ diploma_score_type: 'Percentage', diploma_score: '101' }), /0 and 100/);
  assert.equal(p({ diploma_score_type: 'Grade', diploma_score: 'A+' }), ''); assert.match(p({ diploma_score_type: 'Grade', diploma_score: '+' }), /grade/);
  assert.match(p({ diploma_year: '2027' }), /up to 2026/); const waiting = { diploma_result_status: 'Awaited', diploma_score_type: '', diploma_score: '' }; assert.equal(p({ ...waiting, diploma_year: '2027' }), ''); assert.match(p({ ...waiting, diploma_year: '2028' }), /up to 2027/);
});
test('draft save stores the diploma and submit checks a form that has the block', async t => {
  let created; t.mock.method(Application, 'exists', async () => null); t.mock.method(Application, 'create', async d => { created = d; return d; }); t.mock.method(Application, 'findOne', async () => null);
  t.mock.method(Field, 'findOne', q => { assert.equal(q.colid, 30); return { select: () => ({ lean: async () => (q.type === D.TYPE ? { isrequired: 'Yes', type: D.TYPE } : null) }) }; });
  t.mock.method(require('../Models/admissionformdocument'), 'find', () => ({ sort: () => ({ lean: async () => [] }) }));
  const base = { colid: 30, formid: 'ug', email: 'n@x.in', phone: '9111111111', dateofbirth: '2000-01-01' };
  await call(C.saveDraftApplication, { ...base, ...ok }); assert.equal(created.diploma_medium, 'Gujarati'); assert.equal(created.diploma_score, '8.4');
  const bad = await call(C.submitDraftApplication, { ...base, id: 'b1', smartform: true }); assert.equal(bad.code, 400); assert.match(bad.data.msg, /Diploma program name is missing/);
  assert.equal((await call(C.submitDraftApplication, { ...base, id: 'b1', smartform: true, ...ok })).code, 404); // passed the diploma check
});
test('a form has the block once, and it can be required', async t => {
  t.mock.method(Field, 'exists', async q => (q.type === D.TYPE && q.colid === 30 ? { _id: 'f1' } : null)); t.mock.method(Field, 'create', async d => d);
  const add = colid => call(C.createField, { colid, formid: 'ug', label: 'Diploma', fieldname: 'again', type: D.TYPE });
  assert.match((await add(30)).data.msg, /already has the Diploma block/); assert.equal((await add(31)).data.type, D.TYPE);
  const [f] = setup.normaliseFields([{ label: 'Diploma', type: D.TYPE, isrequired: true }]); assert.deepEqual([f.fieldname, f.isrequired], ['diploma_details', 'Yes']);
  assert.throws(() => setup.normaliseFields([{ label: 'A', type: D.TYPE }, { label: 'B', type: D.TYPE, fieldname: 'b' }]), /only once/);
});
