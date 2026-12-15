const test = require('node:test'), assert = require('node:assert/strict'), L = require('../services/manualLibraryFine');
test('yesterday follows Indian date at midnight, month and year boundaries', () => {
  assert.equal(L.dates(new Date('2026-12-15T19:00:00Z')).yesterday, '2026-12-15');
  assert.equal(L.dates(new Date('2026-12-15T18:00:00Z')).yesterday, '2026-12-14');
  assert.equal(L.dates(new Date('2026-12-31T20:00:00Z')).yesterday, '2026-12-31');
  assert.equal(L.dates(new Date('2024-03-01T07:00:00Z')).yesterday, '2024-02-29');
  assert.equal(L.dates(new Date('2026-12-15T12:00:00Z')).due.toISOString(), '2026-12-13T18:30:00.000Z');
});
test('amount requires positive money with no more than two decimal places', () => {
  for (const value of ['', null, {}, true, 0, -1, '1.999', 'Infinity', '1e4']) assert.throws(() => L.amount(value), /positive amount/);
  assert.equal(L.amount('125.50'), 125.5);
});
test('ledger gets authoritative student details and exact fine fields', () => {
  const row = L.payload({ name: 'Test', regno: 'R1', academicyear: '2026-27', programcode: 'P1', semester: '2', institution: 'College' }, { colid: 30, name: 'Admin', email: 'admin@example.com' }, '50.25', 'unique-key', new Date('2026-12-15T12:00:00Z'));
  assert.equal(row.amount, 50.25); assert.equal(row.balance, 50.25); assert.equal(row.paid, 0); assert.equal(row.concession, 0); assert.equal(row.feecategory, 'Library fine'); assert.equal(row.feeitem, 'Library fine'); assert.equal(row.regno, 'R1'); assert.equal(row.colid, 30); assert.equal(row.libraryfinekey, 'unique-key');
  assert.throws(() => L.payload({ name: 'Test', regno: 'R1' }, {}, 20, 'k'), /academic year/);
});
