import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportData } from '../src/services/financialReport.js';

test('manual report covers both endpoints and validates every row before replacing items', () => {
  const row = { date: '2026-12-31', description: ' R105 ', income: '0.01', expense: '', note: '' };
  const data = { startDate: row.date, endDate: '2027-01-13', items: [row, { ...row, date: '2027-01-13', income: '', expense: '100' }] };
  assert.equal(reportData(data).items[0].description, 'R105');
  assert.equal(reportData(data).locked, false);
  assert.equal(reportData({ ...data, title: ' ทดสอบ ', locked: true }).title, 'ทดสอบ');
  assert.throws(() => reportData({ ...data, locked: 'false' }), { status: 400 });
  assert.throws(() => reportData({ ...data, title: 'x'.repeat(121) }), { status: 400 });
  for (const change of [{ date: '2026-12-32' }, { date: '2027-01-14' }, { description: ' ' },
    { expense: '10' }, { income: '0' }, { income: '-1' }, { income: '1.123' }, { income: '100000000' }]) {
    assert.throws(() => reportData({ ...data, items: [row, { ...row, ...change }] }), { status: 400 });
  }
  assert.throws(() => reportData({ ...data, items: [] }), { status: 400 });
  assert.throws(() => reportData({ ...data, startDate: '2027-02-01' }), { status: 400 });
});
