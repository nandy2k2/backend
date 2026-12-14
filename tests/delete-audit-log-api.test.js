const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const ID = '111111111111111111111111', MAINT = '222222222222222222222222';
function fixture(settings = {}) {
  const routes = {}, calls = []; let guard, deleted = false;
  const chain = value => ({ sort(v) { calls.push(['sort', v]); return this; }, skip(v) { calls.push(['skip', v]); return this; }, limit(v) { calls.push(['limit', v]); return this; }, lean: async () => value });
  const Event = {
    aggregate: async pipeline => { calls.push(['aggregate', pipeline]); return pipeline[1].$facet ? [{ rows: [{ _id: ID }], summary: [{ events: 800, records: 900, users: ['a', 'b'], modules: ['Fees'] }], modules: [{ _id: 'Fees', count: 800 }], daily: [] }] : [{ _id: 'Fees' }]; },
    find: q => { calls.push(['find', q]); return chain(settings.missing || deleted ? [] : [{ _id: ID, colid: 42, source: settings.source || 'Automatic' }]); },
    findOneAndUpdate: (q, update) => { calls.push(['update', q, update]); return chain({ _id: ID }); },
    updateOne: async (q, update) => { calls.push(['finalize', q, update]); },
    deleteMany: async q => { calls.push(['delete', q]); if (settings.deleteFails) throw Error('DB failure'); deleted = true; return { deletedCount: 1 }; },
    create: async data => { calls.push(['create', data]); return data; }
  };
  const Record = { collection: { name: 'deleteauditrecordds' }, find: q => { calls.push(['snapshots', q]); return chain([{ snapshot: { name: 'Saved' } }]); }, countDocuments: async () => 7000, deleteMany: async q => { calls.push(['cleanup', q]); } };
  const deps = {
    '../services/allRoleLogin': require('../services/allRoleLogin'),
    mongoose: require('mongoose'),
    express: { Router: () => ({ use(fn) { guard = fn; }, get(path, fn) { routes[`GET ${path}`] = fn; }, post(path, fn) { routes[`POST ${path}`] = fn; } }) },
    jsonwebtoken: { verify: () => { if (settings.badToken) throw Error('Invalid token'); return { colid: 42, user: 'staff', purpose: settings.purpose }; } },
    '../Models/deleteauditlogds': Event, '../Models/deleteauditrecordds': Record,
    '../services/linkedInstitutionSession': { actor: async identity => { calls.push(['actor', identity]); return { _id: ID, colid: 42, name: 'Staff', email: 'staff@test', role: settings.role || 'All' }; } },
    '../Models/userPageExclusion': { findOne: q => { calls.push(['exclusion', q]); return chain({ denied: settings.excluded ? ['/delete-audit-log'] : [] }); } },
    '../Models/menuaccessds': { exists: async () => !!settings.allow },
    '../services/additionalAccess': { hasPage: async () => !!settings.additional },
    '../services/deleteAudit': { recordMaintenance: async (req, action, rows) => { assert.equal(req.auditActor.email, 'staff@test'); calls.push(['maintenance', action, rows]); if (settings.captureFails) throw Error('Capture failure'); return { _id: MAINT }; } }
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/deleteauditlogctlrds'), 'utf8'), { require: name => { assert.ok(deps[name], name); return deps[name]; }, module: { exports: {} }, process: { env: { JWT_SECRET: 'test' } }, Date });
  return { calls, async call(route, body = {}, query = {}) {
    const req = { body, query, params: { id: ID }, get: () => 'Bearer signed', method: route.split(' ')[0], originalUrl: '/delete-audit-log/save', ip: '127.0.0.1' };
    const res = { statusCode: 200, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; } };
    let allowed = false; await guard(req, res, () => { allowed = true; });
    if (allowed) await routes[route](req, res);
    return res;
  } };
}
test('all endpoints require verified login and explicit page access, including exclusions', async () => {
  for (const route of ['GET /options', 'POST /search', 'POST /save', 'POST /delete', 'GET /:id']) {
    assert.equal((await fixture({ badToken: true }).call(route)).statusCode, 401);
    assert.equal((await fixture({ purpose: 'public' }).call(route)).statusCode, 401);
    assert.equal((await fixture({ role: 'Faculty' }).call(route)).statusCode, 403);
    assert.equal((await fixture({ excluded: true }).call(route)).statusCode, 403);
  }
  for (const settings of [{ role: 'Sysadmin' }, { role: 'Faculty', allow: true }, { role: 'Faculty', additional: true }]) assert.equal((await fixture(settings).call('POST /search')).statusCode, 200);
});
test('search scopes tenant, escapes patterns, uses India dates and full-match facets', async () => {
  const f = fixture(), res = await f.call('POST /search', { colid: 999, page: 20, pageSize: 50, fromdate: '2026-12-10', todate: '2026-12-10', filters: [{ field: 'module', operator: 'contains', value: 'a.*' }, { field: 'deletedcount', operator: 'gte', value: '3' }] });
  assert.equal(res.body.total, 800); assert.equal(res.body.summary.records, 900); assert.equal(res.body.summary.users, 2);
  const pipeline = f.calls.find(c => c[0] === 'aggregate')[1];
  assert.equal(pipeline[0].$match.$and[0].colid, 42);
  assert.equal(pipeline[0].$match.$and[1].module.$regex, 'a\\.\\*');
  assert.equal(pipeline[0].$match.$and[3].deletedat.$gte.toISOString(), '2026-12-09T18:30:00.000Z');
  assert.equal(pipeline[0].$match.$and[3].deletedat.$lte.toISOString(), '2026-12-10T18:29:59.999Z');
  assert.equal(pipeline[1].$facet.rows[1].$skip, 950);
  assert.ok(!pipeline[1].$facet.summary.some(stage => stage.$limit));
});
test('record ID search uses complete scoped snapshots, not the first 100 preview IDs', async () => {
  for (const operator of ['eq', 'ne', 'contains']) {
    const f = fixture();
    const result = await f.call('POST /search', { filters: [{ field: 'recordids', operator, value: 'record-1200' }] });
    assert.equal(result.statusCode, 200);
    const pipeline = f.calls.find(call => call[0] === 'aggregate')[1];
    const lookup = pipeline.find(stage => stage.$lookup).$lookup;
    assert.equal(lookup.from, 'deleteauditrecordds');
    assert.equal(lookup.pipeline[0].$match.colid, 42);
    assert.equal(lookup.let.auditEvent, '$_id');
    assert.equal(lookup.pipeline[0].$match.recordid[operator === 'contains' ? '$regex' : '$eq'], 'record-1200');
    assert.equal(pipeline[2].$match.$or[1]['snapshotmatch0.0'].$exists, operator !== 'ne');
    assert.equal(pipeline[2].$match.$or[0].source, 'Manual');
    assert.ok(pipeline.at(-1).$facet.summary);
  }
});
test('invalid fields, operator injection, invalid dates and pagination are rejected', async () => {
  for (const body of [{ filters: [{ field: '$where', operator: 'eq', value: '' }] }, { filters: [{ field: 'module', operator: '$ne', value: '' }] }, { filters: [{ field: 'module', operator: 'eq', value: { $ne: '' } }] }, { filters: [{ field: 'deletedcount', operator: 'eq', value: {} }] }, { fromdate: '2026-02-30' }, { page: 0 }, { pageSize: 1001 }]) assert.equal((await fixture().call('POST /search', body)).statusCode, 400);
});
test('options exposes frontend field descriptors and bounded scoped choices', async () => {
  const f = fixture(), res = await f.call('GET /options');
  assert.equal(res.body.fields[0].field, 'actorname'); assert.equal(res.body.fields[0].label, 'Actor name');
  assert.equal(res.body.options.module[0], 'Fees');
  assert.ok(f.calls.filter(c => c[0] === 'aggregate').every(c => c[1][0].$match.colid === 42 && c[1][3].$limit === 100));
});
test('details paginate snapshots and report totalRecords', async () => {
  const f = fixture(), res = await f.call('GET /:id', {}, { page: '3', pageSize: '25' });
  assert.equal(res.body.totalRecords, 7000); assert.equal(res.body.records.length, 1);
  assert.equal(f.calls.find(c => c[0] === 'skip')[1], 50);
  assert.equal(f.calls.find(c => c[0] === 'snapshots')[1].colid, 42);
});
test('cross-tenant or missing IDs refuse the entire mutation', async () => {
  for (const [route, body] of [['POST /save', { id: ID, notes: 'x' }], ['POST /delete', { ids: [ID], password: 'Pablo1803' }]]) {
    const f = fixture({ missing: true }); assert.equal((await f.call(route, body)).statusCode, 404);
    assert.ok(!f.calls.some(c => c[0] === 'maintenance'));
  }
});
test('automatic events only permit annotations and await maintenance before update', async () => {
  const f = fixture();
  assert.equal((await f.call('POST /save', { id: ID, deletedcount: 4 })).statusCode, 400);
  assert.equal((await f.call('POST /save', { id: ID, notes: 'Reviewed' })).statusCode, 200);
  assert.ok(f.calls.findIndex(c => c[0] === 'maintenance') < f.calls.findIndex(c => c[0] === 'update'));
  const final = f.calls.find(c => c[0] === 'finalize')[2].$set;
  assert.equal(final.deletedcount, 0);
  assert.equal(final.description, 'update: 1 audit log record(s).');
  assert.equal(final.outcome, 'Completed');
});
test('delete retains separate maintenance snapshots and finalizes actual outcome/count', async () => {
  const f = fixture(); assert.equal((await f.call('POST /delete', { ids: [ID], password: 'Pablo1803' })).body.deletedCount, 1);
  assert.equal(f.calls.find(c => c[0] === 'cleanup')[1].eventid.$in.join(), ID);
  const final = f.calls.find(c => c[0] === 'finalize'); assert.equal(final[1]._id, MAINT); assert.equal(final[2].$set.outcome, 'Completed'); assert.equal(final[2].$set.deletedcount, 1);
  const failed = fixture({ deleteFails: true }); await failed.call('POST /delete', { ids: [ID], password: 'Pablo1803' });
  assert.equal(failed.calls.find(c => c[0] === 'finalize')[2].$set.outcome, 'Failed');
  assert.ok(!failed.calls.some(c => c[0] === 'cleanup'));
  const blocked = fixture({ captureFails: true }); await blocked.call('POST /delete', { ids: [ID], password: 'Pablo1803' }); assert.ok(!blocked.calls.some(c => c[0] === 'cleanup' || c[0] === 'delete'));
});
test('audit deletion requires the fixed password for every authorized role before reading or changing records', async () => {
  for (const role of ['All', 'Sysadmin', 'Staff']) {
    for (const password of [undefined, '', 'wrong', { password: 'Pablo1803' }]) {
      const f = fixture({ role, allow: true });
      assert.equal((await f.call('POST /delete', { ids: [ID], password })).statusCode, 403);
      assert.ok(!f.calls.some(c => ['find', 'delete', 'cleanup', 'maintenance'].includes(c[0])));
    }
    const f = fixture({ role, allow: true });
    assert.equal((await f.call('POST /delete', { ids: [ID], password: 'Pablo1803' })).statusCode, 200);
  }
});
test('manual creation validates counts and never trusts client identity', async () => {
  const body = { module: 'Fees', operation: 'delete', description: 'Manual entry', deletedcount: 3, deletedat: '2026-12-10' };
  const f = fixture(), res = await f.call('POST /save', body);
  assert.equal(res.body.row.source, 'Manual'); assert.equal(res.body.row.actoremail, 'staff@test'); assert.equal(res.body.row.colid, 42);
  assert.equal((await f.call('POST /save', { ...body, actorname: 'Spoof' })).statusCode, 400);
  assert.equal((await f.call('POST /save', { ...body, deletedcount: -1 })).statusCode, 400);
});
test('manual edits allow validated report fields but never identity or source', async () => {
  const f = fixture({ source: 'Manual' });
  assert.equal((await f.call('POST /save', { id: ID, deletedcount: 8, module: 'Fees' })).statusCode, 200);
  assert.equal((await f.call('POST /save', { id: ID, deletedcount: -2 })).statusCode, 400);
  assert.equal((await f.call('POST /save', { id: ID, source: 'Automatic' })).statusCode, 400);
  assert.equal((await f.call('POST /save', { id: ID, actoremail: 'spoof@test' })).statusCode, 400);
});
test('Sysadmin bypasses exclusions and menu checks but retains verified tenant scope', async () => {
  const f = fixture({ role: 'Sysadmin', excluded: true });
  assert.equal((await f.call('POST /search', { colid: 999 })).statusCode, 200);
  assert.ok(!f.calls.some(call => call[0] === 'exclusion'));
  assert.equal(f.calls.find(call => call[0] === 'aggregate')[1][0].$match.$and[0].colid, 42);
});
test('all added fields expose matching typed operators and bounded snapshot statuses', async () => {
  const res = await fixture().call('GET /options');
  for (const [field, type] of [['snapshotstatus', 'text'], ['colid', 'number'], ['createdAt', 'date'], ['updatedAt', 'date'], ['_id', 'text']]) {
    const descriptor = res.body.fields.find(row => row.field === field);
    assert.equal(descriptor.type, type); assert.ok(descriptor.label);
    assert.equal(descriptor.operators.includes('contains'), field === 'snapshotstatus');
  }
  assert.equal(res.body.options.colid.join(), '42');
  assert.ok(res.body.options.snapshotstatus);
});
test('added filters cast numbers, dates and ObjectIDs without replacing actor scope', async () => {
  const f = fixture();
  const res = await f.call('POST /search', { filters: [
    { field: 'colid', operator: 'eq', value: '999' },
    { field: 'snapshotstatus', operator: 'in', value: ['Deleted', 'Captured', 'Uncertain'] },
    { field: 'createdAt', operator: 'gte', value: '2026-12-10' },
    { field: 'updatedAt', operator: 'lte', value: '2026-12-10T12:00:00Z' },
    { field: '_id', operator: 'in', value: [ID] }
  ] });
  assert.equal(res.statusCode, 200);
  const clauses = f.calls.find(call => call[0] === 'aggregate')[1][0].$match.$and;
  assert.equal(clauses[0].colid, 42); assert.equal(clauses[1].colid.$eq, 999);
  assert.equal(clauses[2].snapshotstatus.$in.join(), 'Deleted,Captured,Uncertain');
  assert.equal(clauses[3].createdAt.$gte.toISOString(), '2026-12-09T18:30:00.000Z');
  assert.equal(clauses[4].updatedAt.$lte.toISOString(), '2026-12-10T12:00:00.000Z');
  assert.ok(clauses[5]._id.$in[0] instanceof require('mongoose').Types.ObjectId);
  assert.equal(clauses[5]._id.$in[0].toString(), ID);
});
test('typed new filters reject injection and unsupported ID operators', async () => {
  for (const filter of [
    { field: '_id', operator: 'eq', value: 'invalid' },
    { field: '_id', operator: 'in', value: [{ $ne: null }] },
    { field: '_id', operator: 'contains', value: ID },
    { field: 'colid', operator: 'eq', value: { $ne: 42 } },
    { field: 'createdAt', operator: 'eq', value: '2026-02-30' },
    { field: 'updatedAt', operator: 'contains', value: '2026' },
    { field: 'snapshotstatus', operator: 'eq', value: { $regex: '.*' } }
  ]) assert.equal((await fixture().call('POST /search', { filters: [filter] })).statusCode, 400);
});
test('summary excludes historical annotation maintenance counts but retains Manual contributions', async () => {
  const f = fixture(); await f.call('POST /search');
  const records = f.calls.find(call => call[0] === 'aggregate')[1][1].$facet.summary[0].$group.records.$sum.$cond;
  const predicate = records[0].$and;
  assert.equal(predicate[0].$eq.join(), '$source,Audit log maintenance');
  assert.equal(predicate[1].$eq.join(), '$operation,update');
  assert.equal(records[1], 0); assert.equal(records[2], '$deletedcount');
  const contributes = row => row.source === predicate[0].$eq[1] && row.operation === predicate[1].$eq[1] ? records[1] : row.deletedcount;
  assert.equal(contributes({ source: 'Audit log maintenance', operation: 'update', deletedcount: 1 }), 0);
  assert.equal(contributes({ source: 'Audit log maintenance', operation: 'delete', deletedcount: 2 }), 2);
  assert.equal(contributes({ source: 'Manual', operation: 'update', deletedcount: 3 }), 3);
});
