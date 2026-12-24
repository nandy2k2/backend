const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path');
const { SECTIONS, EXTRA, checkScheme, contrast } = require('../services/colourSchemeRules'), Model = require('../Models/colourschemeds');
test('the section list is the same in the app', { skip: !fs.existsSync(path.join(__dirname, '../../ep3-main')) }, () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(__dirname, '../../ep3-main/src/utils/colourSections.json'), 'utf8')), SECTIONS);
});
test('sections are off by default, readable by default, and field names are unique', () => {
  const d = new Model({ colid: 1 }).toObject();
  for (const s of SECTIONS) assert.equal(d[s.on], false);
  assert.equal(new Set(EXTRA).size, EXTRA.length);
  assert.deepEqual(checkScheme(Object.fromEntries(SECTIONS.map(s => [s.on, true]))).errors, {});
});
test('only real colours are accepted, so nothing else reaches the pages', () => {
  const r = checkScheme({ primary: 'red;}</style><script>', bannerStart: '#ABCDEF', tableOn: 'yes', name: ' ', colid: 9, user: 'x' });
  assert.deepEqual(Object.keys(r.errors).sort(), ['name', 'primary', 'tableOn']); assert.deepEqual(r.data, { name: '', bannerStart: '#abcdef' });
});
test('unreadable text is refused only while the section is on, also against saved colours', () => {
  const bad = { bannerText: '#ffffff', bannerStart: '#fffbeb' };
  assert.deepEqual(checkScheme(bad).errors, {});
  assert.match(checkScheme({ ...bad, bannerOn: true }).errors.bannerText, /hard to read/);
  assert.match(checkScheme({ bannerOn: true }, bad).errors.bannerText, /hard to read/);
  assert.match(checkScheme({ receiptOn: true, receiptMain: '#fef9c3' }).errors.receiptMain, /white paper/);
  assert.ok(contrast('#000000', '#ffffff') > 20);
});
test('saving needs a login', async () => {
  const [guard] = require('../controllers/colourschemectlrds').saveColourScheme; let code;
  await guard({ get: () => '', body: {} }, { status(c) { code = c; return this; }, json() {} }, () => assert.fail('must not pass')); assert.equal(code, 401);
});
