const LEADING_FORMULA_TRIGGER = /^[\t\r\n ]*[=+\-@]|^[\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) for string cells while preserving numbers.
 */
export function sanitizeSpreadsheetCell(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : '';
  }
  const stringValue = String(value);
  if (!stringValue) {
    return '';
  }
  if (LEADING_FORMULA_TRIGGER.test(stringValue)) {
    return `'${stringValue}`;
  }
  return stringValue;
}

/**
 * Sanitizes and RFC-4180 quotes a CSV field value.
 */
export function escapeCsvField(value) {
  if (value === null || value === undefined) {
    return '""';
  }
  const safeValue = sanitizeSpreadsheetCell(value);
  const stringValue = String(safeValue);
  if (
    stringValue.includes('"') ||
    stringValue.includes(',') ||
    stringValue.includes('\n') ||
    stringValue.includes('\r')
  ) {
    return `"${stringValue.replace(/"/g, '""')}"`;
  }
  return `"${stringValue}"`;
}
