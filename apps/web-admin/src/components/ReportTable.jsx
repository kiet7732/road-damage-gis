import { useMemo, useState } from 'react';
import { FiDownload, FiEye, FiMapPin, FiRefreshCw, FiSearch, FiTrash2, FiUserCheck } from 'react-icons/fi';
import { DAMAGE_TYPES, DAMAGE_TYPE_COLORS, UI_COLORS } from '../constants/statusColors';
import { formatLocalDateYmd } from '../constants/statisticsConstants';
import { exportReports, getReportImageUrl } from '../services/reportAdminService';
import { formatAccuracy, formatCoordinate, formatDateTime } from '../utils/formatters';
import {
  getEffectiveDamageType,
  getPrimaryConfidence,
  getReportPriorityAssessment,
  PRIORITY_FILTER_OPTIONS,
} from '../utils/reportDamage';
import EmptyState from './EmptyState';
import ExportModal from './ExportModal';
import Panel from './Panel';
import { TableSkeleton } from './Skeleton';
import StatusBadge from './StatusBadge';
import WebButton from './WebButton';

const STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'pending', label: 'Chờ xác minh' },
  { value: 'processing', label: 'Đang xử lý' },
  { value: 'repaired', label: 'Đã sửa chữa' },
];

const DAMAGE_OPTIONS = [
  { value: '', label: 'Tất cả loại hư hỏng' },
  { value: 'D00', label: 'D00 - Nứt dọc' },
  { value: 'D10', label: 'D10 - Nứt ngang' },
  { value: 'D20', label: 'D20 - Nứt da cá sấu' },
  { value: 'D40', label: 'D40 - Ổ gà' },
];

export default function ReportTable({
  title = 'Danh sách phản ánh',
  items = [],
  total = 0,
  page = 1,
  pageSize = 10,
  totalPages = 1,
  loading = false,
  error = '',
  filters,
  onSearchChange,
  onSearchSubmit,
  onStatusChange,
  onDamageTypeChange,
  onPriorityLevelChange,
  onResetFilters,
  onPageChange,
  onRetry,
  onViewDetail,
  canApproveReport,
  canDeleteReport,
  onDeleteReport,
  manualReviewMode = false,
}) {
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const safeItems = Array.isArray(items) ? items : [];
  const rangeLabel = useMemo(() => {
    if (total <= 0) {
      return '0 phản ánh';
    }

    const start = (page - 1) * pageSize + 1;
    const end = Math.min(page * pageSize, total);
    return `${start}-${end} / ${total} phản ánh`;
  }, [page, pageSize, total]);

  return (
    <Panel>
      <div className="road-admin-table-panel-header" style={styles.header}>
        <div style={styles.headerCopy}>
          <h3 style={styles.title}>{title}</h3>
          <span style={styles.summary}>{rangeLabel}</span>
        </div>

        <div className="road-admin-report-filters" style={styles.filtersWrap}>
          <form style={styles.searchForm} onSubmit={onSearchSubmit}>
            <div style={styles.searchBox}>
              <FiSearch size={16} color={UI_COLORS.textMuted} aria-hidden="true" />
              <input
                value={filters?.search ?? ''}
                onChange={(event) => onSearchChange?.(event.target.value)}
                placeholder="Tìm theo mã phản ánh, ghi chú hoặc tọa độ"
                style={styles.searchInput}
              />
            </div>
            <WebButton type="submit" style={styles.searchButton}>
              Tìm kiếm
            </WebButton>
          </form>

          <div style={styles.filterRow}>
            <select
              value={filters?.status ?? ''}
              onChange={(event) => onStatusChange?.(event.target.value)}
              style={styles.select}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value || 'all-status'} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              value={filters?.damageType ?? ''}
              onChange={(event) => onDamageTypeChange?.(event.target.value)}
              style={styles.select}
            >
              {DAMAGE_OPTIONS.map((option) => (
                <option key={option.value || 'all-damage'} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              value={filters?.priorityLevel ?? ''}
              onChange={(event) => onPriorityLevelChange?.(event.target.value)}
              style={styles.select}
            >
              {PRIORITY_FILTER_OPTIONS.map((option) => (
                <option key={option.value || 'all-priority'} value={option.value}>
                  {option.label.replace(/\s*\([^)]*%\)/g, '')}
                </option>
              ))}
            </select>

            <WebButton
              variant="secondary"
              onClick={() => setIsExportModalOpen(true)}
              style={styles.exportButton}
              disabled={safeItems.length === 0}
              title="Xuất danh sách sự cố ra file Excel (.xlsx) hoặc CSV (.csv)"
            >
              <FiDownload size={16} aria-hidden="true" />
              Xuất báo cáo
            </WebButton>

            <WebButton variant="secondary" onClick={onResetFilters} style={styles.resetButton}>
              <FiRefreshCw size={16} aria-hidden="true" />
              Xóa lọc
            </WebButton>
          </div>
        </div>
      </div>

      <div className="road-admin-table-wrap" style={styles.tableWrap}>
        {loading ? <TableSkeleton rows={6} /> : null}

        {!loading && error ? (
          <div style={styles.stateBox}>
            <strong style={styles.errorTitle}>Không thể tải danh sách phản ánh</strong>
            <span style={styles.stateDescription}>{error}</span>
            <WebButton onClick={onRetry}>Thử lại</WebButton>
          </div>
        ) : null}

        {!loading && !error && safeItems.length === 0 ? (
          <EmptyState
            title={manualReviewMode ? 'Chưa có ảnh cần kiểm tra thêm' : 'Không có phản ánh phù hợp'}
            description={
              manualReviewMode
                ? 'Các phản ánh AI chưa xác định rõ sẽ xuất hiện tại đây để cán bộ kiểm tra thủ công.'
                : 'Không tìm thấy phản ánh nào với bộ lọc hiện tại.'
            }
            actionLabel="Đặt lại bộ lọc"
            onAction={onResetFilters}
          />
        ) : null}

        {!loading && !error && safeItems.length > 0 ? (
          <>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Mã phản ánh</th>
                  <th style={styles.th}>Ảnh</th>
                  <th style={styles.th}>Loại hư hỏng</th>
                  <th style={styles.th}>Mức độ ưu tiên</th>
                  <th style={styles.th}>Vị trí & Địa giới</th>
                  <th style={styles.th}>Trạng thái</th>
                  <th style={styles.th}>Thời điểm ghi nhận</th>
                  <th style={styles.th}>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {safeItems.map((report) => {
                  const damageType = getEffectiveDamageType(report);
                  const damageMeta = DAMAGE_TYPES[damageType];
                  const confidence = getPrimaryConfidence(report);
                  const priorityAssessment = getReportPriorityAssessment(report);

                  return (
                    <tr key={report?.id ?? report?.image_path ?? `${report?.latitude}-${report?.longitude}`} style={styles.tr}>
                      <td style={styles.tdStrong}>
                        <div style={styles.idCell}>{report?.id ?? 'N/A'}</div>
                        {report?.note ? <div style={styles.mutedClamp}>{report.note}</div> : null}
                      </td>

                      <td style={styles.td}>
                        <div style={styles.thumbnailWrap}>
                          {(report?.thumbnail_url || report?.image_url) ? (
                            <img
                              src={getReportImageUrl(report.thumbnail_url || report.image_url)}
                              alt={report?.id ?? 'Ảnh báo cáo'}
                              loading="lazy"
                              decoding="async"
                              style={styles.thumbnail}
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                                const fallback = e.currentTarget.nextElementSibling;
                                if (fallback) fallback.style.display = 'flex';
                              }}
                            />
                          ) : null}
                          <div
                            style={{
                              ...styles.thumbnailFallback,
                              display: (report?.thumbnail_url || report?.image_url) ? 'none' : 'flex',
                            }}
                          >
                            N/A
                          </div>
                        </div>
                      </td>

                      <td style={styles.td}>
                        <div style={styles.damageCell}>
                          <span
                            style={{
                              ...styles.damageDot,
                              background: DAMAGE_TYPE_COLORS[damageType] ?? UI_COLORS.textMuted,
                            }}
                          />
                          <div>
                            <div style={styles.damageTitle}>
                              {damageType
                                ? `${damageType} - ${damageMeta?.label ?? 'Chưa xác định'}`
                                : report?.ai_status === 'no_damage_detected'
                                  ? 'AI không phát hiện hư hỏng'
                                  : 'Chưa xác định'}
                            </div>
                            <div style={styles.muted}>
                              Độ tin cậy nhận dạng: {confidence ? `${confidence}%` : 'Chưa có kết quả'}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td style={styles.td}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              padding: '4px 10px',
                              borderRadius: 999,
                              fontSize: 12,
                              fontWeight: 800,
                              whiteSpace: 'nowrap',
                              color: priorityAssessment.color,
                              background: priorityAssessment.backgroundColor,
                              border: `1px solid ${priorityAssessment.borderColor}`,
                            }}
                          >
                            {priorityAssessment.effectiveLevelLabel}
                          </span>
                        </div>
                      </td>

                      <td style={styles.td}>
                        <div style={styles.coordinateCell}>
                          <FiMapPin size={15} color={UI_COLORS.primary} aria-hidden="true" style={{ marginTop: 2, flexShrink: 0 }} />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            {report?.province ? (
                              <div style={{ marginBottom: 4 }}>
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#1D4ED8',
                                    background: '#EFF6FF',
                                    border: '1px solid #BFDBFE',
                                  }}
                                >
                                  {report.province}
                                </span>
                              </div>
                            ) : null}
                            {(() => {
                              const specificAddress =
                                report?.formatted_address ||
                                [report?.road_name, report?.ward, report?.district].filter(Boolean).join(', ');
                              const coords = formatCoordinate(report?.latitude, report?.longitude);
                              const accuracy = report?.gps_accuracy ? ` (±${formatAccuracy(report.gps_accuracy)})` : '';

                              if (specificAddress) {
                                return (
                                  <>
                                    <div style={styles.roadNameTitle} title={specificAddress}>
                                      {specificAddress}
                                    </div>
                                    <div style={styles.muted}>
                                      {coords}{accuracy}
                                    </div>
                                  </>
                                );
                              }

                              return (
                                <>
                                  <div style={styles.roadNameTitle} title={coords}>
                                    {coords}
                                  </div>
                                  <div style={styles.muted}>
                                    Tọa độ GPS{accuracy}
                                  </div>
                                </>
                              );
                            })()}
                          </div>
                        </div>
                      </td>

                      <td style={styles.td}>
                        <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
                          <StatusBadge status={report?.status ?? 'new'} size="sm" />
                          {(() => {
                            const normalizedStatus = String(report?.status || '').toLowerCase();
                            const normalizedFieldStatus = String(report?.field_status || '').trim().toLowerCase();
                            const isSurveyCompleted =
                              ['survey_completed', 'surveyed'].includes(normalizedFieldStatus)
                              || Boolean(report?.survey_completed_at);
                            const isInProgressField = ['inspection_in_progress', 'in_progress'].includes(normalizedFieldStatus);
                            const isTerminal = normalizedStatus === 'repaired' || normalizedStatus === 'rejected';
                            if (isSurveyCompleted) {
                              return (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#047857',
                                    background: '#ECFDF5',
                                    border: '1px solid #A7F3D0',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Đã khảo sát hiện trường
                                </span>
                              );
                            }
                            if (isInProgressField && !isTerminal) {
                              return (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#6D28D9',
                                    background: '#F5F3FF',
                                    border: '1px solid #DDD6FE',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Đang kiểm tra thực địa
                                </span>
                              );
                            }
                            if (report?.assigned_engineer_name) {
                              return (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#1D4ED8',
                                    background: '#EFF6FF',
                                    border: '1px solid #BFDBFE',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Phân công KS: {report.assigned_engineer_name}
                                </span>
                              );
                            }
                            if (!isTerminal) {
                              return (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 999,
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: '#475569',
                                    background: '#F1F5F9',
                                    border: '1px solid #CBD5E1',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Chờ xử lý
                                </span>
                              );
                            }
                            return null;
                          })()}
                        </div>
                      </td>

                      <td style={styles.td}>
                        <div style={styles.dateCell}>{formatDateTime(report?.created_at)}</div>
                      </td>

                      <td style={styles.td}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {!report?.assigned_engineer_id &&
                          !['repaired', 'rejected'].includes(String(report?.status || '').toLowerCase()) &&
                          (!canApproveReport || canApproveReport(report)) ? (
                            <WebButton
                              variant="primary"
                              onClick={() => onViewDetail?.(report?.id)}
                              style={{ ...styles.actionButton, background: '#1D4ED8', borderColor: '#1D4ED8' }}
                            >
                              <FiUserCheck size={15} aria-hidden="true" />
                              Phân công KS
                            </WebButton>
                          ) : null}
                          <WebButton
                            variant="secondary"
                            onClick={() => onViewDetail?.(report?.id)}
                            style={styles.actionButton}
                          >
                            <FiEye size={16} aria-hidden="true" />
                            Xem chi tiết
                          </WebButton>
                          {onDeleteReport && (!canDeleteReport || canDeleteReport(report)) ? (
                            <WebButton
                              variant="secondary"
                              onClick={() => onDeleteReport(report)}
                              style={{
                                ...styles.actionButton,
                                color: '#DC2626',
                                borderColor: '#FECACA',
                                background: '#FEF2F2',
                              }}
                              title="Xóa vĩnh viễn phản ánh này"
                            >
                              <FiTrash2 size={15} aria-hidden="true" />
                              Xóa
                            </WebButton>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div style={styles.pagination}>
              <span style={styles.paginationSummary}>{rangeLabel}</span>
              <div style={styles.paginationActions}>
                <WebButton
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => onPageChange?.(page - 1)}
                >
                  Trang trước
                </WebButton>
                <span style={styles.paginationCurrent}>
                  Trang {page} / {Math.max(totalPages, 1)}
                </span>
                <WebButton
                  variant="secondary"
                  disabled={page >= totalPages}
                  onClick={() => onPageChange?.(page + 1)}
                >
                  Trang sau
                </WebButton>
              </div>
            </div>
          </>
        ) : null}
      </div>

      <ExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
        totalCount={safeItems.length}
        title="Xuất danh sách phản ánh hư hỏng"
        subTitle={`Sẽ xuất ${safeItems.length} sự cố đang hiển thị trên bảng`}
        onExport={async ({ format, includeImage }) => {
          await exportReports({
            reports: safeItems,
            format,
            includeImage,
            customFilename: `Danh_sach_su_co_mat_duong_${formatLocalDateYmd()}`,
            title: 'DANH SÁCH PHẢN ÁNH SỰ CỐ HƯ HỎNG MẶT ĐƯỜNG',
          });
          setIsExportModalOpen(false);
        }}
      />
    </Panel>
  );
}

const styles = {
  header: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 18,
    marginBottom: 18,
    flexWrap: 'wrap',
  },
  headerCopy: {
    display: 'grid',
    gap: 6,
  },
  title: {
    margin: 0,
    color: UI_COLORS.text,
    fontSize: 18,
    fontWeight: 900,
  },
  summary: {
    color: UI_COLORS.textMuted,
    fontSize: 13,
    fontWeight: 700,
  },
  filtersWrap: {
    minWidth: 0,
    width: 'min(100%, 740px)',
    display: 'grid',
    gap: 10,
    flex: '1 1 540px',
  },
  searchForm: {
    display: 'grid',
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    gap: 10,
  },
  searchBox: {
    minHeight: 40,
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '0 14px',
    borderRadius: 10,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
  },
  searchInput: {
    width: '100%',
    border: 0,
    outline: 'none',
    background: 'transparent',
    color: UI_COLORS.text,
    fontSize: 13,
  },
  searchButton: {
    minWidth: 110,
    minHeight: 40,
  },
  filterRow: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  select: {
    flex: '1 1 150px',
    minWidth: 140,
    minHeight: 38,
    height: 'auto',
    lineHeight: '20px',
    padding: '8px 12px',
    boxSizing: 'border-box',
    borderRadius: 10,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    fontSize: 13,
    outline: 'none',
  },
  resetButton: {
    flex: '0 0 auto',
    minHeight: 38,
    height: 38,
    padding: '0 12px',
    borderRadius: 10,
    fontSize: 13,
  },
  tableWrap: {
    overflowX: 'auto',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 14,
    background: UI_COLORS.surface,
  },
  stateBox: {
    minHeight: 220,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 8,
    padding: 24,
  },
  errorTitle: {
    color: UI_COLORS.danger,
    fontSize: 17,
  },
  stateDescription: {
    maxWidth: 360,
    color: UI_COLORS.textMuted,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 1.5,
  },
  table: {
    width: '100%',
    minWidth: 880,
    borderCollapse: 'collapse',
    fontSize: 13.5,
  },
  th: {
    height: 44,
    padding: '0 12px',
    background: UI_COLORS.surfaceMuted,
    color: '#334155',
    textAlign: 'left',
    fontWeight: 900,
    borderBottom: `1px solid ${UI_COLORS.border}`,
    whiteSpace: 'nowrap',
  },
  tr: {
    background: UI_COLORS.surface,
  },
  td: {
    padding: '12px',
    color: '#334155',
    borderBottom: `1px solid ${UI_COLORS.border}`,
    verticalAlign: 'middle',
  },
  tdStrong: {
    padding: '12px',
    color: UI_COLORS.text,
    borderBottom: `1px solid ${UI_COLORS.border}`,
    verticalAlign: 'middle',
  },
  idCell: {
    fontWeight: 900,
    whiteSpace: 'nowrap',
  },
  mutedClamp: {
    marginTop: 6,
    color: UI_COLORS.textMuted,
    fontSize: 12,
    lineHeight: 1.45,
    maxWidth: 165,
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  },
  thumbnailWrap: {
    width: 68,
    height: 52,
    borderRadius: 10,
    overflow: 'hidden',
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surfaceMuted,
  },
  thumbnail: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    display: 'block',
  },
  thumbnailFallback: {
    width: '100%',
    height: '100%',
    display: 'grid',
    placeItems: 'center',
    color: UI_COLORS.textMuted,
    fontSize: 12,
    fontWeight: 800,
  },
  damageCell: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 10,
  },
  damageDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    marginTop: 5,
    flex: '0 0 10px',
  },
  damageTitle: {
    color: UI_COLORS.text,
    fontWeight: 800,
  },
  muted: {
    marginTop: 4,
    color: UI_COLORS.textMuted,
    fontSize: 12,
  },
  coordinateCell: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 8,
  },
  dateCell: {
    whiteSpace: 'nowrap',
    fontWeight: 700,
    color: UI_COLORS.text,
  },
  actionButton: {
    minHeight: 36,
    padding: '0 12px',
    borderRadius: 10,
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  pagination: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    flexWrap: 'wrap',
    padding: '14px 16px',
    borderTop: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
  },
  paginationSummary: {
    color: UI_COLORS.textMuted,
    fontSize: 13,
    fontWeight: 700,
  },
  paginationActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  paginationCurrent: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 800,
  },
  exportButton: {
    flex: '0 0 auto',
    minHeight: 38,
    height: 38,
    padding: '0 12px',
    borderRadius: 10,
    color: '#0F766E',
    borderColor: '#99F6E4',
    background: '#F0FDFA',
    fontWeight: 700,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 13,
  },
  adminBadgeRow: {
    marginBottom: 4,
  },
  adminTableBadge: {
    display: 'inline-block',
    fontSize: 11,
    fontWeight: 800,
    color: UI_COLORS.primary,
    backgroundColor: '#EFF6FF',
    padding: '2px 8px',
    borderRadius: 6,
    border: '1px solid #BFDBFE',
    letterSpacing: '0.2px',
  },
  roadNameTitle: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 800,
    lineHeight: 1.35,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    maxWidth: 210,
  },
};
