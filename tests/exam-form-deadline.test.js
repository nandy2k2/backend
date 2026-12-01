const test = require('node:test');
const assert = require('node:assert/strict');
const { examFormDeadline } = require('../utils/examFormDeadline');

test('deadline is inclusive through the last day in India time', () => {
  const schedule = { lastdate: '2026-12-01T00:00:00.000Z' };
  assert.equal(examFormDeadline(schedule, '2026-12-01T18:29:59Z').locked, false);
  assert.equal(examFormDeadline(schedule, '2026-12-01T18:30:00Z').locked, true);
});
test('missing or invalid schedules prevent form filling', () => {
  for (const schedule of [null, {}, { lastdate: 'invalid' }]) {
    assert.equal(examFormDeadline(schedule).locked, true);
  }
});
test('late fine dates do not override the configured last date', () => {
  assert.equal(examFormDeadline({ lastdate: '2026-12-01', lastdatefine3: '2026-12-10' }, '2026-12-02T06:00:00Z').locked, true);
});
