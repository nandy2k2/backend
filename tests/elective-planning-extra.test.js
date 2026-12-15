const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const service = require('../services/electivePlanning');

const year = '2026-27';
const cohort = (programcode, extra = {}) => ({ academicyear: year, regulation: 'R1', programcode, semester: '1', ...extra });
const offering = (electivecode, capacity, extra = {}) => ({ academicyear: year, regulation: 'R1', electivecode, offeredby: 'Science', programs: [{ programcode: 'A' }, { programcode: 'B' }], semesters: ['1', '2'], capacity, ...extra });
const students = (programcode, count, extra = {}) => Array.from({ length: count }, (_, i) => cohort(programcode, { _id: `${programcode}-${extra.regulation || 'R1'}-${extra.semester || '1'}-${i}`, role: 'Student', ...extra }));

// Enumerate integral edge assignments, independently of residual paths or graph traversal.
function bruteForce(rows, supply) {
  const edges = [];
  rows.forEach((r, i) => supply.forEach((o, j) => {
    if (r.academicyear === o.academicyear && r.regulation === o.regulation && o.programs.some(p => p.programcode === r.programcode) && o.semesters.includes(r.semester)) edges.push([i, j]);
  }));
  const demands = rows.map(r => r.requiredSeats), capacities = supply.map(o => o.capacity);
  function visit(k) {
    if (k === edges.length) return 0;
    const [i, j] = edges[k];
    let best = 0;
    for (let n = 0; n <= Math.min(rows[i].studentCount, demands[i], capacities[j]); n++) {
      demands[i] -= n; capacities[j] -= n;
      best = Math.max(best, n + visit(k + 1));
      demands[i] += n; capacities[j] += n;
    }
    return best;
  }
  return visit(0);
}

test('maxflow agrees with brute force on 2304 small networks and conserves demand/capacity', () => {
  let cases = 0;
  for (let mask = 0; mask < 16; mask++) for (let a = 1; a <= 2; a++) for (let b = 1; b <= 2; b++) {
    for (let choicesA = 1; choicesA <= 2; choicesA++) for (let choicesB = 1; choicesB <= 2; choicesB++) {
      for (let c = 0; c <= 2; c++) for (let d = 0; d <= 2; d++) {
        const rows = [cohort('A', { studentCount: a, requiredSeats: a * choicesA }), cohort('B', { studentCount: b, requiredSeats: b * choicesB })];
        const supply = [c, d].map((capacity, j) => offering(`E${j}`, capacity, { programs: ['A', 'B'].filter((_, i) => mask & (1 << (i * 2 + j))).map(programcode => ({ programcode })) }));
        const before = structuredClone(supply), expected = bruteForce(rows, supply);
        const total = service.allocate(rows, supply);
        assert.equal(total, expected, JSON.stringify({ mask, a, b, choicesA, choicesB, c, d }));
        assert.equal(rows.reduce((sum, r) => sum + r.allocatedSeats, 0), total);
        assert.ok(total <= c + d);
        rows.forEach(r => {
          assert.ok(r.allocatedSeats >= 0 && r.allocatedSeats <= r.requiredSeats);
          assert.equal(r.allocationShortfall + r.allocatedSeats, r.requiredSeats);
          if (expected === a * choicesA + b * choicesB) assert.equal(r.allocationShortfall, 0);
        });
        assert.deepEqual(supply, before);
        cases++;
      }
    }
  }
  assert.equal(cases, 2304);
});

function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('report does not mutate deeply frozen inputs or filters; repeated reports are stable', () => {
  const input = freeze({ requirements: [cohort('A', { noofelectives: 2 })], offerings: [offering('Z', 2), offering('A', 2)], students: students('A', 2) });
  const body = freeze({ academicyear: year, filters: [{ field: 'programcode', value: ['A'] }] });
  const before = structuredClone(input), bodyBefore = structuredClone(body);
  const first = service.report(input, body);
  assert.equal(first.summary.allocatedSeats, 4);
  assert.deepEqual(service.report(input, body), first);
  assert.deepEqual(input, before);
  assert.deepEqual(body, bodyBefore);
});

test('one global offering capacity spans both programs and semesters, not one copy per cohort', () => {
  const requirements = ['A', 'B'].flatMap(p => ['1', '2'].map(semester => cohort(p, { semester, noofelectives: 1 })));
  const input = { requirements, offerings: [offering('E', 3)], students: ['A', 'B'].flatMap(p => ['1', '2'].flatMap(semester => students(p, 1, { semester }))) };
  const full = service.report(input, { academicyear: year });
  assert.equal(full.summary.requiredSeats, 4);
  assert.equal(full.summary.availableSeats, 3);
  assert.equal(full.summary.allocatedSeats, 3);
  assert.equal(full.summary.allocationShortfall, 1);
  assert.ok(full.rows.every(r => r.sharedCapacity && r.allocatedSeats <= 1));
  const filtered = service.report(input, { academicyear: year, filters: [{ field: 'status', value: 'Deficient' }] });
  assert.equal(filtered.rows.length, 1);
  assert.equal(filtered.summary.allocatedSeats, 0);
  assert.equal(filtered.summary.fullYearAllocatedSeats, 3);
  input.offerings[0].capacity = 4;
  assert.ok(service.report(input, { academicyear: year }).rows.every(r => r.status === 'OK' && r.allocatedSeats === 1));
});

test('same course code in other years or regulations cannot cover current cohort demand', () => {
  const input = {
    requirements: [cohort('A', { noofelectives: 1 }), cohort('A', { regulation: 'R2', noofelectives: 1 }), cohort('A', { academicyear: 'old', noofelectives: 9 })],
    students: [...students('A', 2), ...students('A', 1, { regulation: 'R2' }), ...students('A', 10, { academicyear: 'old' })],
    offerings: [offering('E', 1), offering('E', 20, { regulation: 'R2' }), offering('E', 100, { academicyear: 'old' })]
  };
  const result = service.report(input, { academicyear: year });
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows.find(r => r.regulation === 'R1').allocatedSeats, 1);
  assert.equal(result.rows.find(r => r.regulation === 'R2').allocatedSeats, 1);
  assert.equal(result.summary.studentCount, 3);
  assert.equal(result.summary.fullYearAvailableSeats, 21);
  assert.equal(result.summary.fullYearAllocationShortfall, 1);
});

test('missing requirements remain explicit in rows, summaries and charts, including empty masters', () => {
  const result = service.report({ students: students('A', 3), offerings: [offering('E', 10)], programs: [{ year, programcode: 'B', program: 'B' }], semesters: ['1'], regulations: ['R1'] }, { academicyear: year });
  assert.equal(result.summary.notConfigured, 2);
  assert.equal(result.summary.ok, 0);
  assert.equal(result.summary.studentCount, 3);
  assert.equal(result.summary.requiredSeats, 0);
  assert.equal(result.summary.fullYearAllocatedSeats, 0);
  assert.equal(result.summary.availableSeats, 10);
  assert.ok(result.rows.every(r => r.requiredCount === null && r.requiredSeats === null && r.allocationShortfall === null));
  assert.equal(result.charts.status.find(s => s.name === 'Not configured').value, 2);
  const empty = service.report({}, { academicyear: year });
  assert.equal(empty.summary.count, 0);
  assert.equal(empty.summary.fullYearAllocationShortfall, 0);
});

test('availability is distinct choices, even with zero seats; capacity still requires N times choices', () => {
  const input = { requirements: [cohort('A', { noofelectives: 2 })], students: students('A', 2), offerings: [offering('E1', 0), offering('E2', 10)] };
  assert.equal(service.report(input, { academicyear: year }, 'availability').rows[0].status, 'OK');
  const row = service.report(input, { academicyear: year }).rows[0];
  assert.equal(row.requiredSeats, 4);
  assert.equal(row.allocatedSeats, 2);
  assert.equal(row.status, 'Deficient');
});

function partialWriteFixture(errorShape, completed = 1) {
  const routes = {}, persisted = [];
  const chain = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
  let writes = 0;
  const model = { bulkWrite: async operations => {
    assert.ok(operations.every(o => o.updateOne.filter.colid === 42));
    if (writes++ === 0) {
      persisted.push(...operations.slice(0, completed).map(o => o.updateOne.update.$set));
      throw Object.assign(new Error('write failed'), { code: 11000, ...errorShape });
    }
    persisted.push(...operations.map(o => o.updateOne.update.$set));
    return { upsertedCount: operations.length };
  } };
  const deps = {
    express: { Router: () => ({ get: (path, fn) => { routes[path] = fn; }, post: (path, fn) => { routes[path] = fn; } }) },
    jsonwebtoken: { verify: () => ({}) }, mongoose: require('mongoose'),
    '../services/electivePlanning': service, '../Models/electiveplanningds': { Requirement: model, Offering: model },
    '../services/linkedInstitutionSession': { actor: async () => ({ _id: 'staff', role: 'Sysadmin', colid: 42 }) },
    '../Models/user': { findOne: () => chain({ status: 1 }) },
    '../Models/mprograms': { distinct: async () => [year], find: () => chain([{ year, programcode: 'A', program: 'A' }]) },
    '../Models/regulationmasterds': { distinct: async () => ['R1'] },
    '../Models/semestermasterds': { distinct: async () => ['1', '2'] },
    '../Models/insdetails': { findOne: () => chain({}) }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/electivePlanning'), 'utf8'), { require: name => { assert.ok(deps[name], name); return deps[name]; }, module: { exports: {} }, process: { env: { JWT_SECRET: 'test' } } });
  return { persisted, async call(path, body) {
    const res = { code: 200, set() {}, status(code) { this.code = code; return this; }, json(body) { this.body = body; } };
    await routes[path]({ get: () => 'Bearer token', query: {}, body }, res);
    return res;
  } };
}

test('manual and bulk saves truthfully expose partial progress across MongoDB error shapes', async t => {
  const cases = [
    { name: 'upsert count only', shape: { result: { upsertedCount: 1 } }, saved: 1 },
    { name: 'matched unchanged cohort', shape: { result: { matchedCount: 1, modifiedCount: 0, upsertedCount: 0 } }, saved: 1 },
    { name: 'legacy result counts', shape: { result: { result: { nMatched: 0, nUpserted: 1 } } }, saved: 1 },
    { name: 'ordered write error index', shape: { writeErrors: [{ index: 1 }], result: { matchedCount: 0, upsertedCount: 0 } }, saved: 1 },
    { name: 'nested ordered error index', shape: { writeErrors: [{ err: { index: 1 } }] }, saved: 1 },
    { name: 'result error accessor', shape: { result: { getWriteErrors: () => [{ index: 1 }] } }, saved: 1 },
    { name: 'first operation failed', shape: { writeErrors: [{ index: 0 }] }, saved: 0 },
    { name: 'unknown progress', shape: {}, saved: null }
  ];
  const row = { ...cohort('A'), semesters: ['1', '2'], noofelectives: 1 };
  for (const { name, shape, saved } of cases) await t.test(name, async () => {
    const completed = saved === 0 ? 0 : 1;
    const manual = partialWriteFixture(shape, completed);
    const response = await manual.call('/requirements/save', row);
    assert.equal(response.code, 400);
    assert.equal(response.body.partial, true);
    assert.equal(response.body.saved, saved);
    assert.equal(response.body.savedCountKnown, saved !== null);
    assert.equal(manual.persisted.length, completed);

    const bulk = partialWriteFixture(shape, completed);
    const batch = await bulk.call('/requirements/bulk', { rows: [row, { ...cohort('A'), semester: '1', noofelectives: 2 }] });
    assert.equal(batch.code, 200);
    assert.equal(batch.body.success, false);
    assert.equal(batch.body.saved, (saved ?? 0) + 1);
    assert.equal(batch.body.savedCountKnown, saved !== null);
    assert.equal(batch.body.errors.length, 1);
    assert.equal(batch.body.errors[0].row, 2);
    assert.equal(batch.body.errors[0].partial, true);
    assert.equal(batch.body.errors[0].saved, saved);
    assert.equal(bulk.persisted.length, completed + 1);
    if (saved !== null) assert.equal(batch.body.saved, bulk.persisted.length);
  });
});
