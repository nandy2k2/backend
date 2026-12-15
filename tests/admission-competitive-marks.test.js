const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const s = require('../services/admissionCompetitiveMarks');
const C = 'a'.repeat(24), A = 'b'.repeat(24), B = 'c'.repeat(24);
const component = { _id: C, colid: 42, academicyear: '2026-27', regulation: 'R1', program: 'BTech', programcode: 'BT', component: 'Competitive score', maxmarks: 100, status: 'Active' };
const apps = [{ _id: A, colid: 42, academicyear: '2026-27', programcode: 'BT', name: 'A', email: 'a@test', applicationid: 'APP-A', applicationnumber: '001' }, { _id: B, colid: 42, academicyear: '2026-27', programcode: 'BT', name: 'B', email: 'b@test', applicationid: 'APP-B', applicationnumber: '002' }];
const actor = { _id: 'staff', colid: 42, email: 'staff@test', name: '$Staff', role: 'All' };
function evaluate(e, doc, vars = {}) {
  if (e == null || typeof e !== 'object') {
    if (typeof e === 'string' && e.startsWith('$$')) { const [key, field] = e.slice(2).split('.'); return field ? vars[key]?.[field] : vars[key]; }
    if (typeof e === 'string' && e.startsWith('$')) return doc[e.slice(1)]; return e;
  }
  if (e instanceof Date) return e;
  if (Array.isArray(e)) return e.map(v => evaluate(v, doc, vars));
  if ('$literal' in e) return e.$literal;
  if ('$ifNull' in e) { const [a, b] = e.$ifNull; return evaluate(a, doc, vars) ?? evaluate(b, doc, vars); }
  if ('$ne' in e) { const [a, b] = evaluate(e.$ne, doc, vars); return a !== b; }
  if ('$filter' in e) { const f = e.$filter; return evaluate(f.input, doc, vars).filter(v => evaluate(f.cond, doc, { ...vars, [f.as]: v })); }
  if ('$concatArrays' in e) return evaluate(e.$concatArrays, doc, vars).flat();
  if ('$map' in e) { const m = e.$map; return evaluate(m.input, doc, vars).map(v => evaluate(m.in, doc, { ...vars, [m.as]: v })); }
  if ('$sum' in e) return evaluate(e.$sum, doc, vars).reduce((n, v) => n + v, 0);
  return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, evaluate(v, doc, vars)]));
}
const pipeline = (doc, stages) => stages.reduce((r, stage) => ({ ...r, ...evaluate(stage.$set, r) }), doc);
test('template contract and filter whitelist cover supported identifiers without accepting tenant injection', () => {
  assert.deepEqual(s.headers, ['applicationrecordid','applicationnumber','applicationid','applicantname','applicantemail','competitiveexam','marks']);
  assert.ok(s.exams.includes('IIT JEE')); assert.throws(() => s.filters([{ field: 'colid', operator: 'equals', value: '99' }], s.applicantFields));
  assert.equal(s.filters([{ field: 'name', operator: 'contains', value: 'a.*' }], s.applicantFields)[0].name.$regex, 'a\\.\\*');
  assert.throws(() => s.filters([{ field: 'email', operator: 'equals', value: { $ne: null } }], s.applicantFields));
});
test('bulk row validation skips blanks, range violations, mismatches, ambiguities and repeated applicants but accepts zero', () => {
  const result = s.prepare([{ applicationrecordid: A, marks: 0 }, { applicationrecordid: B, marks: '' }, { applicationrecordid: B, marks: 101 }, { applicationrecordid: B, applicantemail: 'wrong@test', marks: 80 }, { applicationnumber: '002', marks: '75.5' }, { applicationid: 'APP-A', marks: 20 }, { applicantemail: 'unknown@test', marks: 1 }], apps, apps, component, 'IIT JEE');
  assert.equal(result.accepted.length, 2); assert.equal(result.accepted[0].marks, 0); assert.equal(result.accepted[1].marks, 75.5); assert.equal(result.errors.length, 5);
  const duplicate = [...apps, { ...apps[0], _id: 'd'.repeat(24) }]; assert.match(s.prepare([{ applicationrecordid: A, marks: 1 }], apps, duplicate, component, 'CAT').errors[0].message, /duplicated/);
  const ambiguous = apps.map(a => ({ ...a, email: 'same@test' })); assert.match(s.prepare([{ applicantemail: 'same@test', marks: 1 }], ambiguous, ambiguous, component, 'CAT').errors[0].message, /ambiguous/);
});
test('atomic component update preserves other scores and total; retry replaces rather than duplicates, text beginning with $ is literal', () => {
  const entry = { app: apps[0], marks: 80, competitiveexam: '$Custom exam' }, op = s.operation(actor, component, entry).updateOne;
  const old = { marks: [{ componentid: 'other', marks: 15 }, { componentid: C, marks: 50 }] };
  let next = pipeline(old, op.update); assert.equal(next.totalmarks, 95); assert.equal(next.marks.length, 2); assert.equal(next.marks[1].competitiveexam, '$Custom exam'); assert.equal(next.username, '$Staff');
  next = pipeline(next, op.update); assert.equal(next.marks.length, 2); assert.equal(next.totalmarks, 95);
  next = pipeline(next, s.removePipeline(C)); assert.equal(next.totalmarks, 15); assert.equal(next.marks.length, 1);
});
const match = (row, q) => Object.entries(q).every(([k, v]) => {
  if (k === '$and') return v.every(x => match(row, x));
  const actual = row[k];
  if (v?.test) return v.test(actual);
  if (v?.$in) return v.$in.includes(actual);
  if (v?.$regex !== undefined) return new RegExp(v.$regex, v.$options).test(actual || '');
  return String(actual ?? '') === String(v ?? '');
});
function fixture(settings = {}) {
  const routes = {}, calls = [], applicationRows = settings.apps || apps, records = [{ ...s.scope(actor, component), applicationid: 'APP-A', marks: [{ componentid: 'other', marks: 15 }] }];
  const chain = result => ({ select() { return this; }, sort() { return this; }, lean: async () => result });
  const Marks = { collection: { collection: {} }, init: async () => {}, find: q => chain(records.filter(r => match(r, q))), distinct: async () => ['Custom exam'], updateMany: async (q, stages) => {
    let modifiedCount = 0; records.forEach((r, i) => { const flat = { ...q }; delete flat['marks.componentid']; if (match(r, flat) && r.marks.some(m => m.componentid === q['marks.componentid'])) { records[i] = pipeline(r, stages); modifiedCount++; } }); return { modifiedCount };
  }, bulkWrite: async ops => {
    calls.push(ops); let matchedCount = 0, upsertedCount = 0;
    for (const { updateOne: op } of ops) { let index = records.findIndex(r => match(r, op.filter)); if (index < 0) { index = records.length; records.push({}); upsertedCount++; } else matchedCount++; records[index] = pipeline(records[index], op.update); }
    return { matchedCount, upsertedCount };
  } };
  const deps = { express: { Router: () => ({ get: (p, fn) => { routes['GET ' + p] = fn; }, post: (p, fn) => { routes['POST ' + p] = fn; } }) }, jsonwebtoken: { verify: () => { if (settings.badToken) throw Error(); return { user: actor.email, colid: 42 }; } }, mongoose: require('mongoose'), '../services/admissionCompetitiveMarks': s,
    '../Models/admissionentrancecomponentds': { findOne: q => chain(match(component, q) ? component : null), find: q => chain(match(component, q) ? [component] : []), distinct: async () => ['2026-27'] },
    '../Models/admissionapplicationdynamic': { find: q => chain(applicationRows.filter(a => match(a, q))), distinct: async () => ['2026-27'] }, '../Models/admissionentrancemarksds': Marks,
    '../Models/currenyear': { distinct: async () => ['2027-28'] },
    '../services/deleteAudit': { capture: async (collection, operation, query) => { calls.push({ audit: operation, query }); if (settings.auditFail) throw Error('Audit unavailable'); return {}; }, finish: async (info, result) => { calls.push({ finished: result.modifiedCount }); } },
    '../services/linkedInstitutionSession': { actor: async () => ({ ...actor, role: settings.role || 'All' }) }, '../Models/user': { findOne: () => chain({ status: 1 }) },
    '../Models/userPageExclusion': { exists: async () => !!settings.excluded }, '../Models/menuaccessds': { exists: async () => !!settings.allow }, '../services/additionalAccess': { hasPage: async () => false }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/admissioncompetitivemarksctlrds'), 'utf8'), { require: n => { assert.ok(deps[n], n); return deps[n]; }, module: { exports: {} }, process: { env: { JWT_SECRET: 'test' } }, Date });
  return { calls, records, async call(path, body = {}) { const req = { body, get: () => 'Bearer test' }; const res = { code: 200, set() {}, status(n) { this.code = n; return this; }, json(b) { this.body = b; } }; await routes[path](req, res); return res; } };
}
const context = { academicyear: '2026-27', assessmentid: C, competitiveexam: 'IIT JEE', filters: [] };
test('controller authenticates, scopes academic year/assessment and blocks role exclusions or cross-tenant IDs', async () => {
  for (const setting of [{ badToken: true }, { role: 'Student' }, { role: 'Staff' }, { excluded: true }]) assert.ok((await fixture(setting).call('GET /options')).code >= 400);
  const f = fixture(); assert.equal((await f.call('POST /applicants', { ...context, assessmentid: 'e'.repeat(24), colid: 99 })).code, 400);
  assert.equal((await f.call('POST /applicants', { ...context, academicyear: 'wrong' })).code, 400);
  const r = await f.call('GET /options'); assert.ok(r.body.academicyears.includes('2027-28')); assert.ok(r.body.exams.includes('Custom exam'));
});
test('controller bulk save reports per-row failures, retains other components and loads the updated marks for Entrance reports', async () => {
  const f = fixture(); const r = await f.call('POST /save', { ...context, colid: 99, rows: [{ applicationrecordid: A, marks: 82, applicantname: 'Forged' }, { applicationrecordid: B, marks: 120 }] });
  assert.equal(r.body.saved, 1); assert.equal(r.body.skipped, 1); assert.equal(f.records[0].totalmarks, 97); assert.equal(f.records[0].applicantname, 'A'); assert.equal(f.records[0].colid, 42);
  const loaded = await f.call('POST /applicants', context); assert.equal(loaded.body.rows[0].marks, 82); assert.equal(loaded.body.rows[0].savedcompetitiveexam, 'IIT JEE');
});
test('all matching applicants load without a fixed cap; saves use batched bulk operations, not per-applicant database requests', async () => {
  const all = Array.from({ length: 1101 }, (_, i) => ({ ...apps[0], _id: (i + 1).toString(16).padStart(24, '0'), applicationid: 'APP-' + i }));
  const f = fixture({ apps: all }); assert.equal((await f.call('POST /applicants', context)).body.rows.length, 1101);
  const r = await f.call('POST /save', { ...context, rows: all.slice(0, 501).map(a => ({ applicationrecordid: a._id, marks: 50 })) });
  assert.equal(r.body.saved, 501); assert.deepEqual(f.calls.map(c => c.length), [250, 250, 1]);
});
test('editing the existing Entrance marks page retains competitive exam provenance', async () => {
  const controllerPath = require.resolve('../controllers/onlineexamctlrds'), localRequire = require('node:module').createRequire(controllerPath);
  let operations;
  const original = { applicationid: 'APP-A', marks: [{ componentid: C, marks: 80, competitiveexam: 'IIT JEE', competitivemarksupdatedby: actor.email, competitivemarksupdatedat: new Date() }] };
  const chain = rows => ({ select() { return this; }, lean: async () => rows });
  const marks = { find: () => chain([original]), bulkWrite: async ops => { operations = ops; } }, mod = { exports: {} };
  vm.runInNewContext(fs.readFileSync(controllerPath, 'utf8'), { require: n => n === '../Models/admissionentrancemarksds' ? marks : n === '../Models/admissionentrancecomponentds' ? { find: () => chain([component]) } : localRequire(n), module: mod, exports: mod.exports, Date, console, Buffer });
  const response = { code: 200, status(n) { this.code = n; return this; }, json(b) { this.body = b; } };
  await mod.exports.saveEntranceMarks({ body: { colid: 42, ...context, regulation: 'R1', programcode: 'BT', rows: [{ applicationid: 'APP-A', componentMarks: { [C]: 85 } }] } }, response);
  assert.equal(response.code, 200); assert.equal(operations[0].updateOne.update.$set.marks[0].competitiveexam, 'IIT JEE'); assert.equal(operations[0].updateOne.update.$set.totalmarks, 85);
});
test('delete clears only the selected component, recomputes totals and requires the audit snapshot before mutation', async () => {
  const f = fixture(); f.records[0].marks.push({ componentid: C, marks: 80 });
  const r = await f.call('POST /delete', { ...context, ids: [A] }); assert.equal(r.body.removed, 1); assert.equal(f.records[0].totalmarks, 15); assert.equal(f.records[0].marks.length, 1);
  assert.equal(f.calls[0].audit, 'softDelete:competitiveAssessmentMark'); assert.equal(f.calls[0].query.colid, 42); assert.equal(f.calls[1].finished, 1);
  const blocked = fixture({ auditFail: true }); blocked.records[0].marks.push({ componentid: C, marks: 80 });
  assert.equal((await blocked.call('POST /delete', { ...context, ids: [A] })).code, 400); assert.equal(blocked.records[0].marks.length, 2);
});
