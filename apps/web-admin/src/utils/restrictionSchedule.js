/**
 * Shared helpers for computing road restriction schedule lifecycle in Web Admin UI.
 */

export function parseRestrictionDate(raw, { endOfDayIfDateOnly = false } = {}) {
  if (!raw) return null;
  let text = String(raw).trim();
  if (!text) return null;
  if ((text.includes('T') || text.includes(' ')) && !/([zZ]|[+-]\d{2}:?\d{2})$/.test(text)) {
    text = `${text.replace(' ', 'T')}Z`;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  if (endOfDayIfDateOnly && /^\d{4}-\d{2}-\d{2}$/.test(text)) {
    parsed.setUTCHours(23, 59, 59, 999);
  }
  return parsed;
}

export function getRestrictionScheduleStatus(item, nowMs = Date.now()) {
  if (!item) return 'inactive';

  const endDt = parseRestrictionDate(item.end_date, { endOfDayIfDateOnly: true });
  if (endDt && endDt.getTime() < nowMs) {
    return 'expired';
  }

  if (item.schedule_status === 'expired') {
    return 'expired';
  }

  if (!item.is_active) {
    return 'inactive';
  }

  const startDt = parseRestrictionDate(item.start_date, { endOfDayIfDateOnly: false });
  if (startDt && startDt.getTime() > nowMs + 60_000) {
    return 'scheduled';
  }

  if (item.schedule_status === 'scheduled') {
    return 'scheduled';
  }

  return 'active';
}

export function getRestrictionStatusMeta(item, nowMs = Date.now()) {
  const status = getRestrictionScheduleStatus(item, nowMs);
  if (status === 'scheduled') {
    return {
      status,
      isEffective: false,
      label: 'Chờ áp dụng',
      overlayLabel: '◷ Sắp áp dụng',
      bg: '#DBEAFE',
      color: '#1D4ED8',
      badgeClass: 'border-blue-200 bg-blue-50 text-blue-700',
    };
  }
  if (status === 'expired') {
    return {
      status,
      isEffective: false,
      label: 'Đã hết hạn',
      overlayLabel: '○ Đã hết hạn',
      bg: '#FEF3C7',
      color: '#B45309',
      badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
    };
  }
  if (status === 'inactive') {
    return {
      status,
      isEffective: false,
      label: 'Tạm dừng',
      overlayLabel: '○ Tạm dừng',
      bg: '#F1F5F9',
      color: '#64748B',
      badgeClass: 'border-slate-200 bg-slate-100 text-slate-600',
    };
  }
  return {
    status: 'active',
    isEffective: true,
    label: 'Đang áp dụng',
    overlayLabel: '● Đang cấm/hạn chế',
    bg: '#DCFCE7',
    color: '#15803D',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  };
}
