import { useEffect, useState } from 'react';
import {
  FiAlertCircle,
  FiClock,
  FiEye,
  FiFileText,
  FiMapPin,
  FiRefreshCw,
  FiX,
} from 'react-icons/fi';
import StatusBadge from '../../StatusBadge';
import { DAMAGE_TYPES, DAMAGE_TYPE_COLORS, UI_COLORS } from '../../../constants/statusColors';
import { ROLE_CONFIGS } from '../../../constants/userConstants';
import { getReportImageUrl } from '../../../services/reportAdminService';
import { fetchUserReportHistory, getUserErrorMessage } from '../../../services/userAdminService';
import { formatDateTime } from '../../../utils/formatters';
import { getEffectiveDamageType } from '../../../utils/reportDamage';

const PAGE_SIZE = 10;

export default function UserReportHistoryModal({
  isOpen,
  onClose,
  selectedUser,
  onViewReportDetail,
}) {
  const [page, setPage] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [historyMode, setHistoryMode] = useState('reporter');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen || !selectedUser?.id) {
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetchUserReportHistory(selectedUser.id, { page, pageSize: PAGE_SIZE })
      .then((res) => {
        if (cancelled) return;
        setItems(Array.isArray(res?.items) ? res.items : []);
        setTotal(Number(res?.total) || 0);
        setHistoryMode(res?.history_mode || 'reporter');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(getUserErrorMessage(err));
        setItems([]);
        setTotal(0);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, selectedUser?.id, page, reloadNonce]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !selectedUser) {
    return null;
  }

  const normalizedRole = String(selectedUser.role || '').trim().toLowerCase();
  const roleCfg = ROLE_CONFIGS[normalizedRole] || {
    label: normalizedRole === 'field_engineer' ? 'Kỹ sư hiện trường' : 'Người phản ánh',
    color: '#0F766E',
    bg: '#F0FDFA',
  };
  const isEngineer = normalizedRole === 'field_engineer' || normalizedRole === 'engineer' || historyMode === 'field_engineer';
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div style={styles.backdrop} role="dialog" aria-modal="true" onClick={onClose}>
      <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={styles.header}>
          <div style={styles.headerLeft}>
            <div style={styles.headerIcon}>
              <FiFileText size={20} color={UI_COLORS.primary} />
            </div>
            <div style={styles.headerCopy}>
              <h3 style={styles.title}>
                {isEngineer
                  ? 'Lịch sử kiểm tra & khảo sát của kỹ sư'
                  : 'Lịch sử phản ánh của người dùng'}
              </h3>
              <div style={styles.userMetaRow}>
                <span style={styles.userName}>{selectedUser.fullName || selectedUser.email}</span>
                <span style={styles.userEmail}>({selectedUser.email})</span>
                <span
                  style={{
                    ...styles.roleBadge,
                    color: roleCfg.color,
                    background: roleCfg.bg,
                  }}
                >
                  {roleCfg.label}
                </span>
                <span style={styles.totalChip}>Tổng {total} báo cáo</span>
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            style={styles.closeBtn}
            aria-label="Đóng lịch sử báo cáo"
          >
            <FiX size={20} />
          </button>
        </div>

        {/* Body */}
        <div style={styles.body}>
          {loading ? (
            <div style={styles.stateBox}>
              <FiRefreshCw size={22} className="spin-icon" color={UI_COLORS.primary} />
              <span>Đang tải lịch sử báo cáo...</span>
            </div>
          ) : error ? (
            <div style={styles.stateBox}>
              <FiAlertCircle size={22} color="#DC2626" />
              <span style={{ color: '#DC2626' }}>{error}</span>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                style={styles.pageBtn}
              >
                Thử lại
              </button>
            </div>
          ) : items.length === 0 ? (
            <div style={styles.stateBox}>
              <FiFileText size={26} color="#94A3B8" />
              <span style={{ fontWeight: 700, color: '#334155' }}>
                {isEngineer
                  ? 'Kỹ sư này chưa được phân công hoặc tham gia khảo sát phản ánh nào.'
                  : 'Người dùng này chưa gửi phản ánh hư hỏng mặt đường nào.'}
              </span>
            </div>
          ) : (
            <div style={styles.list}>
              {items.map((report) => {
                const damageType = getEffectiveDamageType(report);
                const damageMeta = damageType ? DAMAGE_TYPES[damageType] : null;
                const thumbSrc = report?.thumbnail_url || report?.image_url
                  ? getReportImageUrl(report.thumbnail_url || report.image_url)
                  : '';
                const locationText =
                  report.formatted_address ||
                  [report.road_name, report.ward, report.district, report.province]
                    .filter(Boolean)
                    .join(', ') ||
                  'Chưa xác định địa chỉ';
                const fieldStatus = String(report.field_status || '').trim().toLowerCase();
                const isSurveyed =
                  ['survey_completed', 'surveyed'].includes(fieldStatus) ||
                  Boolean(report.survey_completed_at);

                return (
                  <div key={report.id} style={styles.itemRow}>
                    <div style={styles.thumbWrap}>
                      {thumbSrc ? (
                        <>
                          <img
                            src={thumbSrc}
                            alt={`#${report.id}`}
                            style={styles.thumbImg}
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.style.display = 'none';
                              const fallback = e.currentTarget.nextElementSibling;
                              if (fallback) fallback.style.display = 'inline';
                            }}
                          />
                          <span style={{ ...styles.thumbFallback, display: 'none' }}>N/A</span>
                        </>
                      ) : (
                        <span style={styles.thumbFallback}>N/A</span>
                      )}
                    </div>

                    <div style={styles.itemContent}>
                      <div style={styles.itemTopLine}>
                        <span style={styles.reportId}>#{String(report.id).slice(0, 8)}</span>
                        <span style={styles.damagePill}>
                          <span
                            style={{
                              ...styles.damageDot,
                              background:
                                DAMAGE_TYPE_COLORS[damageType] || UI_COLORS.textMuted,
                            }}
                          />
                          {damageType
                            ? `${damageType} - ${damageMeta?.label || 'Chưa xác định'}`
                            : report?.ai_status === 'no_damage_detected'
                              ? 'AI không phát hiện hư hỏng'
                              : 'Chưa xác định'}
                        </span>
                        <StatusBadge status={report.status || 'pending'} size="sm" />
                        {isEngineer && isSurveyed ? (
                          <span style={styles.surveyedBadge}>Đã khảo sát</span>
                        ) : null}
                      </div>

                      <div style={styles.itemAddress} title={locationText}>
                        <FiMapPin size={13} color="#64748B" />
                        <span>{locationText}</span>
                      </div>

                      <div style={styles.itemMetaLine}>
                        <span style={styles.metaText}>
                          <FiClock size={12} />
                          <span>Ghi nhận: {formatDateTime(report.created_at)}</span>
                        </span>
                        {report.note ? (
                          <span style={styles.noteText} title={report.note}>
                            · {report.note}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        onClose?.();
                        onViewReportDetail?.(report.id);
                      }}
                      style={styles.detailBtn}
                    >
                      <FiEye size={14} />
                      <span>Xem chi tiết</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer / Pagination */}
        <div style={styles.footer}>
          <span style={styles.paginationText}>
            Trang {page} / {totalPages} ({total} bản ghi)
          </span>
          <div style={styles.footerActions}>
            {totalPages > 1 ? (
              <>
                <button
                  type="button"
                  disabled={page <= 1 || loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  style={{
                    ...styles.pageBtn,
                    opacity: page <= 1 || loading ? 0.5 : 1,
                  }}
                >
                  Trang trước
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages || loading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  style={{
                    ...styles.pageBtn,
                    opacity: page >= totalPages || loading ? 0.5 : 1,
                  }}
                >
                  Trang sau
                </button>
              </>
            ) : null}
            <button type="button" onClick={onClose} style={styles.closeFooterBtn}>
              Đóng
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 1100,
    background: 'rgba(15, 23, 42, 0.52)',
    backdropFilter: 'blur(2px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    boxSizing: 'border-box',
  },
  modalCard: {
    width: '100%',
    maxWidth: 820,
    maxHeight: '86vh',
    background: '#FFFFFF',
    borderRadius: 18,
    boxShadow: '0 24px 60px rgba(15, 23, 42, 0.28)',
    border: '1px solid #E2E8F0',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    padding: '18px 22px',
    borderBottom: '1px solid #E2E8F0',
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 14,
    background: '#F8FAFC',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    minWidth: 0,
    flex: 1,
  },
  headerIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    background: '#EFF6FF',
    border: '1px solid #BFDBFE',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerCopy: {
    minWidth: 0,
    flex: 1,
  },
  title: {
    margin: 0,
    fontSize: 17,
    fontWeight: 800,
    color: '#0F172A',
  },
  userMetaRow: {
    marginTop: 6,
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    fontSize: 13,
  },
  userName: {
    fontWeight: 700,
    color: '#1E293B',
  },
  userEmail: {
    color: '#64748B',
  },
  roleBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 9px',
    borderRadius: 999,
    fontSize: 11.5,
    fontWeight: 700,
  },
  totalChip: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 9px',
    borderRadius: 999,
    background: '#E2E8F0',
    color: '#334155',
    fontSize: 11.5,
    fontWeight: 700,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    border: '1px solid #E2E8F0',
    background: '#FFFFFF',
    color: '#475569',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    flexShrink: 0,
  },
  body: {
    flex: 1,
    overflowY: 'auto',
    padding: '16px 22px',
    minHeight: 220,
  },
  stateBox: {
    minHeight: 200,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    color: '#64748B',
    fontSize: 14,
    textAlign: 'center',
  },
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  itemRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    padding: 12,
    borderRadius: 12,
    border: '1px solid #E2E8F0',
    background: '#FFFFFF',
    flexWrap: 'wrap',
  },
  thumbWrap: {
    width: 64,
    height: 52,
    borderRadius: 8,
    overflow: 'hidden',
    background: '#F1F5F9',
    border: '1px solid #E2E8F0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  thumbImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  thumbFallback: {
    fontSize: 11,
    fontWeight: 700,
    color: '#94A3B8',
  },
  itemContent: {
    flex: '1 1 280px',
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
  },
  itemTopLine: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  reportId: {
    fontWeight: 800,
    fontSize: 13,
    color: '#0F172A',
    fontFamily: 'monospace',
  },
  damagePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12.5,
    fontWeight: 700,
    color: '#334155',
  },
  damageDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    flexShrink: 0,
  },
  surveyedBadge: {
    padding: '2px 8px',
    borderRadius: 999,
    background: '#ECFDF5',
    border: '1px solid #A7F3D0',
    color: '#047857',
    fontSize: 11,
    fontWeight: 700,
  },
  itemAddress: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 13,
    color: '#334155',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  itemMetaLine: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: '#64748B',
    overflow: 'hidden',
  },
  metaText: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  noteText: {
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  detailBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 12px',
    borderRadius: 10,
    border: '1px solid #BFDBFE',
    background: '#EFF6FF',
    color: '#1D4ED8',
    fontSize: 12.5,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  footer: {
    padding: '14px 22px',
    borderTop: '1px solid #E2E8F0',
    background: '#F8FAFC',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  paginationText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: 600,
  },
  footerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  pageBtn: {
    padding: '7px 12px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    background: '#FFFFFF',
    color: '#334155',
    fontSize: 12.5,
    fontWeight: 700,
    cursor: 'pointer',
  },
  closeFooterBtn: {
    padding: '7px 16px',
    borderRadius: 8,
    border: 'none',
    background: '#0F172A',
    color: '#FFFFFF',
    fontSize: 12.5,
    fontWeight: 700,
    cursor: 'pointer',
  },
};
