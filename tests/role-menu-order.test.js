const test = require('node:test'), assert = require('node:assert/strict'), O = require('../services/roleMenuOrder');
test('the arranged groups and pages are checked', () => {
  assert.deepEqual(O.cleanGroups([{ name: ' Fees ', pages: ['/a', '/b'] }]), [{ name: 'Fees', pages: ['/a', '/b'] }]);
  for (const [input, error] of [[null, /no menu groups/], [[], /no menu groups/], [[{ name: '', pages: ['/a'] }], /needs a name/], [[{ name: 'A', pages: ['/a'] }, { name: 'a', pages: ['/b'] }], /there twice/], [[{ name: 'A', pages: [] }], /has no pages/], [[{ name: 'A', pages: ['/a', '/A'] }], /same page twice/], [[{ name: 'A', pages: ['//evil.com'] }], /not valid/], [[{ name: 'A', pages: [{}] }], /not valid/]]) assert.throws(() => O.cleanGroups(input), error);
});
// ORDER_DB must be a throwaway database: it is emptied first.
test('menu order on a database', { skip: !process.env.ORDER_DB }, async () => {
  process.env.JWT_SECRET = 'test-only'; const M = require('mongoose'), express = require('express'), jwt = require('jsonwebtoken'); await M.connect(process.env.ORDER_DB); await M.connection.dropDatabase();
  const User = require('../Models/user'), Menu = require('../Models/menuaccessds'), Order = require('../Models/rolemenuorderds'), Student = require('../Models/studentcustommenuds'); await Order.init();
  const srv = express().use(express.json()).use('/m', require('../controllers/manageAllUsers')).get('/menu', require('../controllers/menuaccessctlrds').getMenuAccessRules).listen(0, '127.0.0.1');
  try {
    const u = (colid, name, role) => ({ status: 1, password: 'secret-1', phone: '1', colid, email: `${name}@x.in`, name, role }), people = [u(7, 'boss', 'All'), u(7, 'admin', 'Admin'), u(7, 'asha', 'Faculty'), u(9, 'other', 'Faculty'), u(7, 'kid', 'Student')], ids = (await User.collection.insertMany(people)).insertedIds;
    const rule = (colid, role, path) => ({ colid, role, path, title: path, menugroup: 'G', access: 'Allow' }); await Menu.collection.insertMany([rule(7, 'Admin', '/user-management-dashboard'), rule(7, 'Faculty', '/a'), rule(9, 'Faculty', '/a')]);
    const call = async (i, path, body) => { const x = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${jwt.sign({ user: people[i].email, colid: people[i].colid, id: String(ids[i]) }, 'test-only')}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), t = await x.text(); return { http: x.status, body: t.startsWith('{') ? JSON.parse(t) : t }; };
    const url = '/m/umd/menu-order', groups = [{ name: 'Z', pages: ['/b', '/a'] }, { name: 'A', pages: ['/c'] }], mine = i => call(i, `/menu?effective=1&colid=${people[i].colid}`);
    assert.equal((await call(2, `${url}?role=Faculty`)).http, 403); assert.equal((await call(2, url, { role: 'Faculty', groups })).http, 403); assert.equal((await call(4, url, { role: 'Student', groups })).http, 403);
    assert.deepEqual((await call(1, `${url}?role=Faculty`)).body, { groups: [], revision: 0, extra: [] }); assert.equal((await mine(2)).body.order, undefined);
    const rules = JSON.stringify(await Menu.find().lean()), one = await call(1, url, { role: 'faculty', groups, revision: 0 }); assert.equal(one.http, 200, JSON.stringify(one.body)); assert.equal(one.body.revision, 1); assert.equal(one.body.savedby, 'admin@x.in');
    assert.equal(JSON.stringify(await Menu.find().lean()), rules); // Access is never touched.
    assert.deepEqual((await mine(2)).body.order, groups); assert.equal((await mine(3)).body.order, undefined); assert.equal((await mine(1)).body.order, undefined);
    assert.equal((await call(0, url, { role: 'Faculty', groups, revision: 0 })).http, 409); const flip = [...groups].reverse(); assert.equal((await call(0, url, { role: 'Faculty', groups: flip, revision: 1 })).body.revision, 2); assert.equal((await call(1, url, { role: 'Faculty', groups, revision: 1 })).http, 409); assert.deepEqual((await mine(2)).body.order, flip);
    for (const [role, http] of [['Sysadmin', 400], ['Nobody', 400], ['', 400], ['All', 200], ['Student', 200]]) assert.equal((await call(1, url, { role, groups, revision: 0 })).http, http, role); assert.deepEqual((await mine(0)).body.order, groups); assert.deepEqual((await mine(4)).body.order, groups);
    await Student.create([{ colid: 7, academicyear: '2026-27', programcode: 'B', menugroup: 'Dashboard', groupname: 'My desk', title: 'Home', path: '/h', order: 1 }, { colid: 9, academicyear: '2026-27', programcode: 'B', menugroup: 'X', title: 'X', path: '/x' }]); assert.deepEqual((await call(1, `${url}?role=Student`)).body.extra, [{ group: 'My desk', path: '/h', title: 'Home' }]);
    assert.equal((await call(1, `${url}/reset`, { role: 'Faculty' })).http, 200); assert.equal((await mine(2)).body.order, undefined); assert.equal(await Order.countDocuments({ colid: 7 }), 2);
  } finally { srv.close(); await M.disconnect(); }
});
