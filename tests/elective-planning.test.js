const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const service = require('../services/electivePlanning');
const year = '2026-27', cohort = (programcode = 'A', extra = {}) => ({ academicyear: year, regulation: 'R1', programcode, program: programcode, semester: '1', ...extra });
const requirement = (code, extra) => cohort(code, { noofelectives: 2, ...extra });
const offering = (code, capacity = 80, extra = {}) => ({ academicyear: year, regulation: 'R1', electivecode: code, elective: code, offeredby: 'Science', programs: [{ program: 'A', programcode: 'A' }, { program: 'B', programcode: 'B' }], semesters: ['1'], capacity, ...extra });
function students(code, count, extra = {}) { return Array.from({ length: count }, (_, i) => cohort(code, { _id: code + i, role: 'Student', status: 0, excluded: 'Yes', isdisabled: 'Yes', ...extra })); }
const data = (capacity = 80) => ({ requirements: [requirement('A'), requirement('B')], offerings: [offering('E101', capacity), offering('E102', capacity)], students: [...students('A', 60), ...students('B', 40)] });
test('shared capacity is counted once; elective count and full-year seat feasibility differ', () => {
  const available = service.report(data(), { academicyear: year }, 'availability');
  assert.equal(available.summary.ok, 2); assert.equal(available.summary.availableSeats, 160);
  assert.ok(available.rows.every(r => r.availableCount === 2 && r.availableSeats === 160 && r.sharedCapacity));
  const capacity = service.report(data(), { academicyear: year });
  assert.equal(capacity.summary.requiredSeats, 200); assert.equal(capacity.summary.allocatedSeats, 160); assert.equal(capacity.summary.allocationShortfall, 40);
  const sufficient = service.report(data(100), { academicyear: year });
  assert.equal(sufficient.summary.allocatedSeats, 200); assert.equal(sufficient.summary.allocationShortfall, 0); assert.equal(sufficient.summary.ok, 2);
});
test('one elective cannot satisfy multiple choices per student; residual edges reassign flexible cohorts', () => {
  const one = service.report({ requirements: [requirement('A')], offerings: [offering('E1', 1000)], students: students('A', 60) }, { academicyear: year });
  assert.equal(one.rows[0].allocatedSeats, 60); assert.equal(one.rows[0].allocationShortfall, 60);
  const d = { requirements: [requirement('A', { noofelectives: 1 }), requirement('B', { noofelectives: 1 })], students: [...students('A', 1), ...students('B', 1)], offerings: [offering('E1', 1), offering('E2', 1, { programs: [{ programcode: 'A' }] })] };
  assert.equal(service.report(d, { academicyear: year }).summary.allocatedSeats, 2);
});
test('zero-student cohorts need zero seats while the separate availability report still checks choices', () => {
  const input = { requirements: [requirement('A')], offerings: [], students: [] };
  const seats = service.report(input, { academicyear: year }, 'capacity');
  assert.equal(seats.rows[0].requiredSeats, 0);
  assert.equal(seats.rows[0].status, 'OK');
  assert.equal(service.report(input, { academicyear: year }, 'availability').rows[0].status, 'Deficient');
});
test('legacy blank and missing cohort fields combine without duplicate grid identities', () => {
  const result = service.report({ students: [
    { _id: 'one', role: 'Student', academicyear: year, programcode: 'A', semester: '1' },
    { _id: 'two', role: 'Student', academicyear: year, programcode: 'A', semester: '1', regulation: '' },
    { _id: 'three', role: 'Student', academicyear: year, programcode: 'A', semester: '1', regulation: null }
  ] }, { academicyear: year });
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].studentCount, 3);
  assert.equal(result.rows[0].status, 'Not configured');
});
test('filters apply after competing cohorts; nested offering values/filter options are consistent', () => {
  const full = service.report(data(), { academicyear: year });
  const filtered = service.report(data(), { academicyear: year, filters: [{ field: 'programcode', value: ['B'] }, { field: 'electivecode', value: 'E101' }, { field: 'offeredby', value: ['Science'] }] });
  assert.equal(filtered.rows.length, 1); assert.equal(filtered.rows[0].allocatedSeats, full.rows.find(r => r.programcode === 'B').allocatedSeats);
  assert.equal(filtered.summary.fullYearAllocationShortfall, 40); assert.deepEqual(filtered.values.electivecode, ['E101', 'E102']); assert.deepEqual(filtered.values.offeredby, ['Science']);
});
test('students match exact regulation/code/semester, count IDs with no eligibility filters, and master cohorts remain unconfigured', () => {
  const d = data(100); d.students.push(d.students[0], ...students('C', 3, { regulation: 'R2', program: 'Same name' }), ...students('A', 5, { academicyear: 'old' }));
  d.programs = [{ year, programcode: 'D', program: 'No students' }, { programcode: 'LEAK', program: 'No year' }, { year: 'old', programcode: 'OLD' }]; d.semesters = ['1', '2']; d.regulations = ['R1', 'R2'];
  const r = service.report(d, { academicyear: year });
  assert.equal(r.rows.find(r => r.programcode === 'A').studentCount, 60);
  const c = r.rows.find(r => r.programcode === 'C'); assert.equal(c.status, 'Not configured'); assert.equal(c.studentCount, 3); assert.equal(c.requiredSeats, null); assert.equal(c.availableCount, 0);
  assert.equal(r.rows.filter(r => r.programcode === 'D').length, 0);
  assert.ok(!r.rows.some(r => ['LEAK', 'OLD'].includes(r.programcode))); assert.equal(new Set(r.rows.map(r => r._id)).size, r.rows.length);
});
test('candidate cohorts use programwise semesters and observed program regulation contexts, never historic master crossproducts', () => {
  const d = data(); d.programs = [{ _id: 'programA', year, programcode: 'A', program: 'A' }, { year, programcode: 'B', program: 'B' }, { year, programcode: 'UNUSED', program: 'No context' }];
  d.semesters = ['1', '2', 'Term twelve']; d.regulations = ['R1', 'Historic'];
  d.programSemesters = [{ academicyear: year, programid: 'programA', semester: 'Term two' }, { academicyear: 'old', programcode: 'B', semester: 'Old term' }];
  const r = service.report(d, { academicyear: year });
  assert.ok(!r.rows.some(r => r.regulation === 'Historic' || r.programcode === 'UNUSED' || r.semester === 'Old term'));
  const a = r.rows.filter(r => r.programcode === 'A'); assert.equal(a.length, 2);
  const candidate = a.find(r => r.semester === 'Term two'); assert.equal(candidate.candidateCohort, true); assert.equal(candidate.cohortSource, 'Programwise semester candidate'); assert.equal(candidate.status, 'Not configured'); assert.equal(candidate.requiredSeats, null);
  assert.equal(a.find(r => r.semester === '1').candidateCohort, false);
  assert.equal(r.rows.find(r => r.programcode === 'B' && r.semester === 'Term twelve').cohortSource, 'Global semester candidate');
  assert.equal(r.summary.studentCount, 100); assert.equal(r.summary.fullYearAllocationShortfall, 40);
});
test('safe nonnegative bounded integers and filter validation reject malformed input', () => {
  for (const v of [-1, 1.2, '', null, {}, true, Infinity, Number.MAX_SAFE_INTEGER, '1e30']) assert.throws(() => service.integer(v, 'capacity', 10000000));
  assert.equal(service.integer('0', 'capacity', 10000000), 0); assert.equal(service.integer(10000000, 'capacity', 10000000), 10000000);
  for (const filters of [[{ field: '$where', value: 'x' }], [{ field: 'regulation', value: {} }], {}]) assert.throws(() => service.filterRows([], filters));
});
function fixture(settings = {}) {
  const routes = {}, calls = [], colid = 42;
  const chain = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
  const record = { ...requirement('A'), colid, _id: 'a'.repeat(24) };
  const model = { find: q => { calls.push(q); return chain([record]); }, bulkWrite: async rows => { calls.push(...rows.map(r => r.updateOne.filter)); }, findOneAndUpdate: async q => { calls.push(q); return q._id === 'b'.repeat(24) ? null : record; }, deleteMany: async q => { calls.push(q); return { deletedCount: 1 }; } };
  const deps = {
    express: { Router: () => ({ get: (p, fn) => { routes['GET ' + p] = fn; }, post: (p, fn) => { routes['POST ' + p] = fn; } }) },
    jsonwebtoken: { verify: () => { if (settings.bad) throw Error(); return { user: 'staff@test', colid, ...(settings.purpose ? { purpose: 'otp' } : {}) }; } }, mongoose: require('mongoose'),
    '../Models/electiveplanningds': { Requirement: model, Offering: model }, '../services/electivePlanning': service,
    '../Models/feeconfigurationnewds': { Semester: { find: q => { calls.push(q); return chain([]); } } },
    '../services/linkedInstitutionSession': { actor: async () => ({ _id: 'staff', role: settings.role || 'All', colid, authenticationcolid: 7 }) },
    '../Models/user': { findOne: q => { calls.push(q); return chain({ status: settings.disabled ? 0 : 1 }); }, find: q => { calls.push(q); return chain(students('A', 1)); } },
    '../Models/userPageExclusion': { exists: async () => !!settings.exclude }, '../Models/menuaccessds': { exists: async q => !!settings.allow && q.path === '/elective-requirements' }, '../services/additionalAccess': { hasPage: async () => !!settings.additional },
    '../Models/mprograms': { distinct: async () => [year], find: q => { calls.push(q); return chain([{ year, program: 'A', programcode: 'A' }, { year, program: 'B', programcode: 'B' }]); } },
    '../Models/regulationmasterds': { distinct: async () => ['R1'] }, '../Models/semestermasterds': { distinct: async () => ['1', '2'] }, '../Models/insdetails': { findOne: q => { calls.push(q); return chain({ institutionname: 'Campus' }); } }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/electivePlanning'), 'utf8'), { require: n => { assert.ok(deps[n], n); return deps[n]; }, module, process: { env: { JWT_SECRET: 'test' } }, Map, Object, String, Number, Set });
  return { calls, async call(route, body = {}, query = {}) { const res = { code: 200, set() {}, status(n) { this.code = n; return this; }, json(value) { this.body = value; } }; await routes[route]({ body, query, get: () => 'Bearer token' }, res); return res; } };
}
test('router verifies staff, purpose, status, page grants/exclusions and linked institution tenant', async () => {
  for (const settings of [{ bad: true }, { purpose: true }, { disabled: true }, { role: 'Student' }]) assert.equal((await fixture(settings).call('POST /requirements/list', { academicyear: year })).code, 401);
  for (const settings of [{ role: 'Faculty' }, { exclude: true }, { role: 'Faculty', additional: true, exclude: true }]) assert.equal((await fixture(settings).call('POST /requirements/list', { academicyear: year })).code, 403);
  for (const settings of [{ role: 'Faculty', allow: true }, { role: 'Faculty', additional: true }, { role: 'Sysadmin', exclude: true }, {}]) assert.equal((await fixture(settings).call('POST /requirements/list', { academicyear: year })).code, 200);
  const f = fixture(); assert.equal((await f.call('POST /requirements/list', { academicyear: year, colid: 99 })).code, 403);
  assert.equal((await f.call('GET /options', {}, { colid: 99 })).code, 403);
  assert.equal((await f.call('POST /requirements/list', { academicyear: year })).code, 200);
  assert.ok(f.calls.some(q => q._id === 'staff' && q.colid === 7)); assert.ok(f.calls.filter(q => q._id !== 'staff').every(q => q.colid === 42));
  assert.equal((await fixture({ role: 'Faculty', allow: true }).call('POST /offerings/list', { academicyear: year })).code, 403);
});
test('Cartesian saves, year/code validation, bulk per-row tenant errors and scoped multi-delete', async () => {
  const f = fixture(), base = { academicyear: year, regulation: 'R1', programs: [{ program: 'A' }, { programcode: 'B' }], semesters: ['1', '2'], noofelectives: 2 };
  const saved = await f.call('POST /requirements/save', base); assert.equal(saved.code, 200); assert.equal(saved.body.saved, 4); assert.equal(saved.body.rows[0].programcode, 'A');
  for (const patch of [{ academicyear: 'old' }, { noofelectives: -1 }, { noofelectives: 1.1 }, { noofelectives: 1001 }, { programs: [{ programcode: 'foreign' }] }, { semesters: ['99'] }]) assert.equal((await f.call('POST /requirements/save', { ...base, ...patch })).code, 400);
  assert.equal((await f.call('POST /requirements/save', { ...base, academicyear: 'old' })).body.message, 'Select an academic year configured in Program master');
  const flat = { academicyear: year, regulation: 'R1', programcode: 'A', semester: '1', noofelectives: 2 };
  const bulk = await f.call('POST /requirements/bulk', { rows: [flat, { ...flat, colid: 99 }, { ...flat, noofelectives: -1 }] });
  assert.equal(bulk.body.saved, 1); assert.deepEqual(Array.from(bulk.body.errors, e => e.row), [3, 4]);
  const offered = { academicyear: year, regulation: 'R1', elective: 'Choice', electivecode: 'E1', offeredby: 'Science', programcodes: 'A;B', semesters: '1;2', capacity: 100 };
  assert.equal((await f.call('POST /offerings/bulk', { rows: [offered, { ...offered, capacity: 10000001 }, { ...offered, regulation: '' }] })).body.saved, 1);
  assert.equal((await f.call('POST /requirements/save', { ...flat, _id: 'b'.repeat(24) })).code, 400);
  assert.equal((await f.call('POST /requirements/delete', { ids: ['a'.repeat(24), 'b'.repeat(24)] })).body.deleted, 1);
  assert.equal((await f.call('POST /requirements/delete', { ids: ['invalid'] })).code, 400);
  assert.ok(f.calls.filter(q => q._id !== 'staff').every(q => q.colid === 42));
});
test('models declare unique tenant/year/regulation keys and global deletion guards recognize both routes', () => {
  const { Requirement, Offering } = require('../Models/electiveplanningds');
  assert.ok(Requirement.schema.indexes().some(([key, options]) => options.unique && key.colid && key.academicyear && key.regulation && key.programcode && key.semester));
  assert.ok(Offering.schema.indexes().some(([key, options]) => options.unique && key.colid && key.academicyear && key.regulation && key.electivecode));
  const { protectedDeletionPath } = require('../middleware/protectedDeletion');
  for (const kind of ['requirements', 'offerings']) assert.equal(protectedDeletionPath(`/api/v2/electives/${kind}/delete`), true);
});
