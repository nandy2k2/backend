const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const S = require('../services/feeReceiptSettings'), read = f => fs.readFileSync(path.resolve(__dirname, '..', f), 'utf8');
const all = kind => S.COLUMNS[kind].map(([key, label, , show]) => ({ key, label, show })), errors = fn => { try { fn(); return {}; } catch (e) { return e.errors || { other: e.message }; } };
const num = o => ({ on: true, format: 'RCPT/{FY}/{NO}', digits: 5, reset: 'fy', ...o });
test('columns need a heading, no two may be the same and one must stay', () => {
  assert.equal(S.cleanColumns('counter', all('counter')).length, S.COLUMNS.counter.length);
  const set = (key, patch) => all('counter').map(c => (c.key === key ? { ...c, ...patch } : c));
  assert.match(errors(() => S.cleanColumns('counter', set('amount', { label: ' ' }))).amount, /heading/); assert.match(errors(() => S.cleanColumns('counter', set('amount', { label: 'PAID' }))).paidamount, /Another/);
  assert.match(errors(() => S.cleanColumns('counter', all('counter').map(c => ({ ...c, show: false })))).columns, /at least one/); assert.match(errors(() => S.cleanColumns('counter', set('amount', { label: 'x'.repeat(41) }))).amount, /40/);
  assert.match(errors(() => S.cleanColumns('counter', all('counter').slice(1))).other, /Refresh/); assert.match(errors(() => S.cleanColumns('x', [])).other, /Choose/);
});
test('terms need text when they are on', () => {
  assert(errors(() => S.cleanTerms({ on: true, text: ' ' })).text); assert(errors(() => S.cleanTerms({ on: true, text: 'x'.repeat(4001) })).text); assert.deepEqual(S.cleanTerms({ on: true, title: ' T ', text: 'a\r\nb ' }), { on: true, title: 'T', text: 'a\nb' });
});
test('a number format can never give the same number twice after it starts again', () => {
  for (const ok of [{}, { format: 'F{YYYY}-{NO}', reset: 'year' }, { format: '{YY}{MM}-{NO}', reset: 'month' }, { format: 'R{NO}', reset: 'never' }]) assert.deepEqual(errors(() => S.cleanNumber(num(ok))), {});
  for (const bad of [{ format: 'R{NO}' }, { format: 'R{MM}{NO}', reset: 'month' }, { format: 'R{NO}', reset: 'year' }, { format: 'RCPT/{FY}' }, { format: '{NO}{FY}{NO}' }, { format: '{FY}{NO}{X}' }, { format: '<{FY}{NO}' }, { format: '' }]) assert(errors(() => S.cleanNumber(num(bad))).format, bad.format);
  assert(errors(() => S.cleanNumber(num({ digits: 9 }))).digits); assert(errors(() => S.cleanNumber(num({ reset: 'x' }))).reset); assert(errors(() => S.cleanNumber(num({ next: 0 }))).next); assert.equal(S.cleanNumber(num({ next: '12' })).next, 12);
});
test('numbers use the payment date in India and the financial year from April', () => {
  assert.equal(S.parts('2027-03-31T18:29:00Z').FY, '2026-27'); assert.equal(S.parts('2027-03-31T18:31:00Z').FY, '2027-28'); assert.equal(S.period('month', '2026-12-31T20:00:00Z'), '2027-01');
  assert.equal(S.render(num({ format: '{PROGRAM}/{AY}/{FYS}/{NO}' }), 7, S.values('2026-07-01', { academicyear: '2026-27', programcode: 'B.COM<b>' })), 'B.COMb/2026-27/26-27/00007'); assert.equal(S.render(num({ format: '{PROGRAM}{NO}' }), 123456, S.values('2026-07-01')), 'GEN123456');
});
test('the page is guarded and listed, and the screen uses the same columns', async t => {
  const app = require('express')(); app.use('/p', require('../controllers/feeReceiptSettings')); const srv = app.listen(0); t.after(() => srv.close());
  for (const u of ['', '/view']) assert.equal((await fetch(`http://127.0.0.1:${srv.address().port}/p${u}`)).status, 401);
  assert.deepEqual(JSON.parse(read('../ep3-main/src/pages/feeReceiptColumns.json')), S.COLUMNS); assert(read('app.js').includes('/api/v2/fee-receipt-settings'));
  for (const f of ['App.js', 'pages/menuall.js', 'pages/HelpDocumentationPages.jsx']) assert(read(`../ep3-main/src/${f}`).includes('/fee-receipt-settings'), f);
  assert(read('services/aiHelpPages.json').includes('/fee-receipt-settings')); assert(read('services/aiHelpKnowledge.js').includes('fee_receipt_settings'));
});
