const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), vm = require('node:vm');
const service = require('../services/purchase2OpenPoReport');
const NOW = new Date('2026-12-14T06:30:00Z'), ID = 'a'.repeat(24);
const po = (patch = {}) => ({ _id: ID, colid: 42, poid: 'PO_1', vendor: 'Vendor', postatus: 'Approved', approvalStatus: 'Approved', approvedtime: '2026-12-01T06:00:00Z', creatorEmail: 'exec@test', createdAt: new Date('2026-11-30T06:00:00Z'), ...patch });
const line = (patch = {}) => ({ _id: 'item1', colid: 42, poid: 'PO_1', itemid: 'master1', itemcode: 'IT1', itemname: 'Laptop', quantity: 10, price: 20, gst: 18, discount: 10, discounttype: 'Percentage', acceptedQuantity: 4, ...patch });
const data = (patch = {}) => ({ pos: [po()], items: [line()], users: [{ _id: 'user1', name: 'Executive', email: 'exec@test' }], stores: [], institutions: [], vendors: [], institution: { institutionname: 'Campus', address: 'Address' }, ...patch });
test('only approved unfinished orders are counted, never drafts, pending approvals, rejected or completed orders', () => {
  for (const header of [po({ postatus: 'Draft', approvalStatus: 'Draft', approvedtime: null }), po({ postatus: 'Submitted', approvalStatus: 'Pending' }), po({ postatus: 'Rejected' }), po({ postatus: 'Cancelled' }), po({ postatus: 'Completed' }), po({ postatus: 'Delivered & Inspected' })]) assert.equal(service.report(data({ pos: [header] }), {}, NOW).rows.length, 0);
  assert.equal(service.report(data(), {}, NOW).summary.count, 1);
  assert.equal(service.report(data({ items: [line({ acceptedQuantity: 10 })] }), {}, NOW).summary.count, 0);
});
test('legacy Completed approval is a final approval, not a delivered PO, and its approval event date is retained', () => {
  const report = service.report(data({ pos: [po({ postatus: 'Partially Delivered', approvalStatus: 'Completed', approvedtime: null })], approvals: [{ poid: 'PO_1', action: 'Approved', actionDate: '2026-12-05T10:00:00Z' }] }), {}, NOW);
  assert.equal(report.summary.count, 1); assert.equal(report.rows[0].approveddate.toISOString(), '2026-12-05T10:00:00.000Z');
});
test('PO value uses item-level discount/GST and pending goods value is prorated, not payment due', () => {
  const report = service.report(data({ pos: [po({ grandtotal: 999 })] }), {}, NOW), row = report.rows[0];
  assert.equal(row.value, 212.4); assert.equal(row.pendingvalue, 127.44); assert.equal(row.totalMismatch, true); assert.equal(row.status, 'Partially received');
  assert.equal(report.summary.partial, 1); assert.equal(report.charts.vendor[0].count, 1); assert.equal(report.summary.value, 212.4);
});
test('valid zero values remain zero; legacy stored line/header totals are supported without inventing pending amounts', () => {
  const zero = service.report(data({ items: [line({ price: 0, discount: 0, gst: 0 })] }), {}, NOW); assert.equal(zero.rows[0].value, 0);
  const storedLine = service.report(data({ items: [line({ price: undefined, total: 600 })] }), {}, NOW); assert.equal(storedLine.rows[0].value, 600); assert.equal(storedLine.rows[0].pendingvalue, 360);
  const storedHeader = service.report(data({ pos: [po({ grandtotal: 1200 })], items: [line({ price: undefined })] }), {}, NOW); assert.equal(storedHeader.rows[0].value, 1200); assert.equal(storedHeader.rows[0].pendingvalue, null); assert.equal(storedHeader.summary.unknownPendingValue, 1);
});
test('QC/GRN mirror records and cumulative PO counters are not double-counted', () => {
  const d = data({ items: [line({ acceptedQuantity: 3 })], qcs: [{ poid: 'PO_1', qcno: 'QC1', grnno: 'GRN1', status: 'GRN Created' }], qcItems: [{ qcno: 'QC1', itemid: 'master1', approvedquantity: 3, receivedquantity: 3 }], legacyQcs: [{ poid: 'PO_1', grnNo: 'GRN1', status: 'Accepted', items: [{ itemid: 'master1', acceptedQuantity: 3 }] }], grns: [{ poid: 'PO_1', grnNo: 'GRN1', status: 'Pending QC' }], grnItems: [{ poid: 'PO_1', grnno: 'GRN1', itemid: 'master1', acceptedquantity: 3 }] });
  const detail = service.evaluate(d.pos[0], d, NOW); assert.equal(detail.items[0].acceptedquantity, 3); assert.equal(detail.items[0].pendingquantity, 7); assert.equal(detail.row.isOpen, true);
});
test('independent receipts across old/new workflows accumulate, rejected quantities remain pending, physical receipts await inspection', () => {
  const d = data({ items: [line({ acceptedQuantity: 3 })], qcs: [{ poid: 'PO_1', qcno: 'QC2', grnno: 'G2', status: 'QC Done' }], qcItems: [{ qcno: 'QC2', itemid: 'master1', approvedquantity: 4, rejectedquantity: 1, receivedquantity: 5 }], legacyQcs: [{ poid: 'PO_1', grnNo: 'G1', status: 'Accepted', items: [{ itemid: 'master1', acceptedQuantity: 3, grnQuantity: 3 }] }] });
  const detail = service.evaluate(d.pos[0], d, NOW); assert.equal(detail.items[0].acceptedquantity, 7); assert.equal(detail.items[0].pendingquantity, 3); assert.equal(detail.row.status, 'Disputed delivery');
  const waiting = service.report(data({ items: [line({ acceptedQuantity: 0, gateReceivedQuantity: 10 })] }), {}, NOW); assert.equal(waiting.rows[0].status, 'Awaiting inspection'); assert.equal(waiting.summary.awaiting, 1);
});
test('ambiguous item matches, duplicate PO numbers and missing/invalid quantities go to review, not the open-PO total', () => {
  for (const d of [data({ items: [] }), data({ items: [line({ quantity: 0 })] }), data({ items: [line({ acceptedQuantity: 12 })] }), data({ pos: [po(), po({ _id: 'other' })] }), data({ items: [line(), line({ _id: 'second' })], grns: [{ poid: 'PO_1', grnNo: 'G1' }], grnItems: [{ poid: 'PO_1', grnno: 'G1', itemid: 'master1', acceptedquantity: 2 }] })]) {
    const report = service.report(d, {}, NOW); assert.equal(report.summary.count, 0); assert.ok(report.summary.review > 0); assert.ok(report.review[0].warnings.length);
  }
});
test('store, institution, vendor and executive names resolve from their scoped masters', () => {
  const r = service.report(data({ pos: [po({ storeid: 'store1', vendorid: 'v1' })], stores: [{ _id: 'store1', institutionid: 'college1', storename: 'Science store', departmentname: 'Physics', address: 'Store address' }], institutions: [{ _id: 'college1', institution: 'Science College' }], vendors: [{ _id: 'v1', vendorname: 'Approved Vendor' }] }), {}, NOW).rows[0];
  assert.equal(r.storename, 'Science store'); assert.equal(r.institution, 'Science College'); assert.equal(r.department, 'Physics'); assert.equal(r.vendor, 'Approved Vendor'); assert.equal(r.executive, 'Executive');
});
test('IST date-only delivery deadlines run to end of day and date/amount filters affect summaries/charts as well as rows', () => {
  assert.equal(service.report(data({ pos: [po({ deliverydate: '2026-12-14' })] }), {}, NOW).summary.overdue, 0);
  assert.equal(service.report(data({ pos: [po({ deliverydate: '2026-12-13' })] }), {}, NOW).summary.overdue, 1);
  const r = service.report(data(), { from: '2026-12-01', to: '2026-12-01', dateField: 'approveddate', filters: [{ field: 'value', operator: 'gte', value: 200 }] }, NOW); assert.equal(r.rows.length, 1); assert.equal(r.summary.count, 1);
  assert.equal(service.report(data(), { filters: [{ field: 'vendor', operator: 'equals', value: 'other' }] }, NOW).summary.value, 0);
  for (const q of [{ from: '2026-02-30' }, { dateField: '$where' }, { filters: [{ field: 'colid', operator: 'equals', value: '99' }] }, { filters: [{ field: 'value', operator: 'gte', value: {} }] }]) assert.throws(() => service.report(data(), q, NOW));
});
test('a large matching result is not capped at 500 or 1000 POs', () => {
  const pos = Array.from({ length: 1101 }, (_, i) => po({ _id: String(i), poid: 'PO' + i })), items = pos.map((p, i) => line({ _id: 'i' + i, poid: p.poid }));
  assert.equal(service.report(data({ pos, items }), {}, NOW).summary.count, 1101);
});
function fixture(settings = {}) {
  const calls = [], routes = {}, scoped = { storepoorderds2: [po(), po({ _id: 'b'.repeat(24), colid: 99 })], storepoitemsds2: [line(), line({ _id: 'foreign', colid: 99, quantity: 100 })], storemasterds2: [], academicmasterinstitutionds: [], insdetails: [{ colid: 42, institutionname: 'Campus' }], user: [{ colid: 42, name: 'Executive', email: 'exec@test', role: 'Faculty', status: 1 }], vendords2: [], storequalitycheckds2: [], qualitycheckds2: [], grnds2: [], grnitemsds2: [], storequalitycheckitemsds2: [], storepoapprovalds2: [] };
  const match = (r, q) => Object.entries(q).every(([k, v]) => v?.$in ? v.$in.includes(r[k]) : v?.$not ? !v.$not.test(r[k]) : String(r[k]) === String(v));
  const chain = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
  const deps = { express: { Router: () => ({ post: (p, fn) => { routes['POST ' + p] = fn; }, get: (p, fn) => { routes['GET ' + p] = fn; } }) }, jsonwebtoken: { verify: () => { if (settings.bad) throw Error(); return { user: 'staff@test', colid: 42 }; } }, mongoose: require('mongoose'), '../services/purchase2OpenPoReport': service,
    '../services/linkedInstitutionSession': { actor: async () => ({ _id: 'staff', colid: 42, role: settings.role || 'All', email: 'staff@test' }) }, '../Models/menuaccessds': { exists: async () => !!settings.allow }, '../Models/userPageExclusion': { exists: async () => !!settings.exclude }, '../services/additionalAccess': { hasPage: async () => false } };
  for (const [name, rows] of Object.entries(scoped)) deps['../Models/' + name] = { find: q => { calls.push({ name, q }); return chain(rows.filter(r => match(r, q))); }, findOne: q => { calls.push({ name, q }); return chain(name === 'user' ? { status: 1 } : rows.find(r => match(r, q)) || null); } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../controllers/purchase2OpenPoReport'), 'utf8'), { require: n => { assert.ok(deps[n], n); return deps[n]; }, module: { exports: {} }, process: { env: { JWT_SECRET: 'test' } } });
  return { calls, async call(route, body = {}, id = ID) { const res = { code: 200, set() {}, status(n) { this.code = n; return this; }, json(b) { this.body = b; } }; await routes[route]({ body, params: { id }, get: () => 'Bearer staff' }, res); return res; } };
}
test('API verifies staff/page access and uses authenticated colid for all PO, receipt and master queries', async () => {
  for (const options of [{ bad: true }, { role: 'Student' }, { role: 'Faculty' }, { exclude: true }]) assert.ok((await fixture(options).call('POST /search')).code >= 400);
  const f = fixture(), r = await f.call('POST /search', { colid: 99, filters: [] }); assert.equal(r.code, 200); assert.equal(r.body.summary.count, 1); assert.equal(r.body.rows[0].value, 212.4);
  assert.ok(f.calls.every(c => c.q.colid === 42));
  assert.equal((await f.call('GET /:id', {}, 'b'.repeat(24))).code, 404);
  const detail = await f.call('GET /:id'); assert.equal(detail.code, 200); assert.equal(detail.body.items.length, 1); assert.equal(detail.body.institution.institutionname, 'Campus');
});
