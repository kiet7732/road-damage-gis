import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getRestrictionScheduleStatus,
  getRestrictionStatusMeta,
  parseRestrictionDate,
} from '../apps/web-admin/src/utils/restrictionSchedule.js';

const NOW_MS = Date.parse('2026-11-30T12:00:00Z');

test('TDD: restriction schedule lifecycle status classification', () => {
  assert.equal(
    getRestrictionScheduleStatus(
      {
        is_active: true,
        start_date: '2026-11-29T00:00:00Z',
        end_date: '2026-12-05T00:00:00Z',
      },
      NOW_MS
    ),
    'active'
  );

  assert.equal(
    getRestrictionScheduleStatus(
      {
        is_active: true,
        start_date: '2026-11-30T14:00:00Z',
        end_date: '2026-12-05T00:00:00Z',
      },
      NOW_MS
    ),
    'scheduled'
  );

  assert.equal(
    getRestrictionScheduleStatus(
      {
        is_active: true,
        start_date: '2026-11-20T00:00:00Z',
        end_date: '2026-11-30T11:59:00Z',
      },
      NOW_MS
    ),
    'expired'
  );

  assert.equal(
    getRestrictionScheduleStatus(
      {
        is_active: false,
        start_date: '2026-11-20T00:00:00Z',
        end_date: '2026-12-10T00:00:00Z',
      },
      NOW_MS
    ),
    'inactive'
  );
});

test('TDD: restriction status metadata returns Vietnamese labels and effective flags', () => {
  assert.equal(
    getRestrictionStatusMeta(
      {
        is_active: true,
        start_date: '2026-11-30T14:00:00Z',
        end_date: '2026-12-05T00:00:00Z',
      },
      NOW_MS
    ).label,
    'Chờ áp dụng'
  );
  assert.equal(
    getRestrictionStatusMeta(
      {
        is_active: false,
        start_date: '2026-11-20T00:00:00Z',
        end_date: '2026-11-25T00:00:00Z',
      },
      NOW_MS
    ).label,
    'Đã hết hạn'
  );
  assert.equal(
    getRestrictionStatusMeta(
      {
        is_active: true,
        start_date: '2026-11-29T00:00:00Z',
        end_date: null,
      },
      NOW_MS
    ).isEffective,
    true
  );

  // Naive ISO timestamps without timezone suffix are interpreted as UTC consistently with backend
  assert.equal(
    parseRestrictionDate('2026-11-30T11:59:00')?.toISOString(),
    '2026-11-30T11:59:00.000Z'
  );
});
