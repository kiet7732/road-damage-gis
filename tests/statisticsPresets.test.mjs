import test from 'node:test';
import assert from 'node:assert/strict';

import {
  formatLocalDateYmd,
  getPresetDates,
} from '../apps/web-admin/src/constants/statisticsConstants.js';

test('TDD: formatLocalDateYmd uses local calendar date without UTC shift', () => {
  const sample = new Date(2026, 11, 1, 0, 30, 0); // Dec 1, 2026 00:30 local
  assert.equal(formatLocalDateYmd(sample), '2026-12-01');
  assert.equal(formatLocalDateYmd(new Date('invalid')), '');
});

test('TDD: getPresetDates produces non-inverted local date ranges', () => {
  for (const preset of ['7days', '30days', 'thisMonth']) {
    const range = getPresetDates(preset);
    assert.ok(range, `Expected range for ${preset}`);
    assert.ok(range.fromDate <= range.toDate, `${preset}: ${range.fromDate} > ${range.toDate}`);
  }
  const all = getPresetDates('all');
  assert.deepEqual(all, { fromDate: '', toDate: '' });
});
