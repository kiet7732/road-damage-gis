import test from 'node:test';
import assert from 'node:assert/strict';

import {
  escapeCsvField,
  sanitizeSpreadsheetCell,
} from '../apps/web-admin/src/utils/exportSanitizer.js';

test('TDD: sanitizeSpreadsheetCell neutralizes formula triggers and keeps safe values', () => {
  assert.equal(sanitizeSpreadsheetCell('=CMD("calc")'), '\'=CMD("calc")');
  assert.equal(sanitizeSpreadsheetCell('+1+2'), '\'+1+2');
  assert.equal(sanitizeSpreadsheetCell('-2+3'), '\'-2+3');
  assert.equal(sanitizeSpreadsheetCell('@SUM(A1:A2)'), '\'@SUM(A1:A2)');
  assert.equal(sanitizeSpreadsheetCell('\t=1+1'), '\'\t=1+1');
  assert.equal(sanitizeSpreadsheetCell('  =HYPERLINK("https://evil.test")'), '\'  =HYPERLINK("https://evil.test")');

  // Idempotency
  assert.equal(sanitizeSpreadsheetCell(sanitizeSpreadsheetCell('=1+1')), '\'=1+1');

  // Safe strings remain unchanged
  assert.equal(sanitizeSpreadsheetCell('Đường Nguyễn Trãi - Quận 1'), 'Đường Nguyễn Trãi - Quận 1');
  assert.equal(sanitizeSpreadsheetCell('https://api.example.com/uploads/img.jpg'), 'https://api.example.com/uploads/img.jpg');

  // Finite numbers remain numeric
  assert.equal(sanitizeSpreadsheetCell(10.7769), 10.7769);
  assert.equal(sanitizeSpreadsheetCell(-12.5), -12.5);
  assert.equal(sanitizeSpreadsheetCell(0), 0);
  assert.equal(sanitizeSpreadsheetCell(Number.NaN), '');
  assert.equal(sanitizeSpreadsheetCell(null), '');
  assert.equal(sanitizeSpreadsheetCell(undefined), '');
});

test('TDD: escapeCsvField protects against CSV formula injection and escapes quotes', () => {
  assert.equal(escapeCsvField('=1+1'), `"'=1+1"`);
  assert.equal(escapeCsvField('+cmd|"evil"'), `"'+cmd|""evil"""`);
  assert.equal(escapeCsvField('Phường 1, Quận 1'), '"Phường 1, Quận 1"');
  assert.equal(escapeCsvField(106.7009), '"106.7009"');
  assert.equal(escapeCsvField(null), '""');
});
