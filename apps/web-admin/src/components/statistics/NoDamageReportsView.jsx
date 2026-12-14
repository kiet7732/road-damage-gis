import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FiAlertCircle,
  FiCheckCircle,
  FiClock,
  FiCompass,
  FiEye,
  FiMapPin,
  FiSearch,
  FiTrash2,
  FiUserCheck,
  FiX,
} from 'react-icons/fi';
import AdministrativeFilterBar from '../gis/AdministrativeFilterBar';
import ConfirmDialog from '../ConfirmDialog';
import EmptyState from '../EmptyState';
import Panel from '../Panel';
import { TableSkeleton } from '../Skeleton';
import StatusBadge from '../StatusBadge';
import { useToast } from '../ToastProvider';
import WebButton from '../WebButton';
import { UI_COLORS } from '../../constants/statusColors';
import useAsyncData from '../../hooks/useAsyncData';
import { useAuth } from '../../hooks/useAuth';
import {
  deleteAdminReport,
  fetchAdminReports,
  getReportDeleteErrorMessage,
  getReportImageUrl,
  getReportListErrorMessage,
} from '../../services/reportAdminService';
import { formatAccuracy, formatCoordinate, formatDateTime } from '../../utils/formatters';

const PAGE_SIZE = 10;

export default function NoDamageReportsView({
  selectedProvince = '',
  onProvinceChange,
} = {}) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { managedProvince, managedDistrict, isSuperAdmin, isProvinceOfficer, canAccessProvince } = useAuth();

  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [adminFilters, setAdminFilters] = useState(() => ({
    province: managedProvince || selectedProvince || '',
    district: managedDistrict || '',
    ward: '',
    roadName: '',
  }));
  const [page, setPage] = useState(1);

  // Photo lightbox & delete confirmation modal state
  const [lightboxImageUrl, setLightboxImageUrl] = useState(null);
  const [pendingDeleteReport, setPendingDeleteReport] = useState(null);
  const [isDeletingReport, setIsDeletingReport] = useState(false);

  useEffect(() => {
    const targetProvince = managedProvince || selectedProvince || '';
    if (targetProvince !== adminFilters.province && (managedProvince || selectedProvince !== undefined)) {
      setAdminFilters((current) => ({
        ...current,
        province: targetProvince,
        ...(managedDistrict ? { district: managedDistrict } : { district: '', ward: '', roadName: '' }),
      }));
    }
  }, [managedProvince, managedDistrict, selectedProvince]);

  useEffect(() => {
    if (managedDistrict && adminFilters.district !== managedDistrict) {
      setAdminFilters((current) => ({
        ...current,
        district: managedDistrict,
      }));
    }
  }, [managedDistrict, adminFilters.district]);

  const queryState = useMemo(
    () => ({
      page,
      pageSize: PAGE_SIZE,
      search: appliedSearch,
      status: statusFilter || undefined,
      province: adminFilters.province,
      district: adminFilters.district,
      ward: adminFilters.ward,
      roadName: adminFilters.roadName,
      hasDamageDetected: false,
    }),
    [appliedSearch, adminFilters, statusFilter, page],
  );

  const {
    data,
    isLoading,
    isError,
    error,
    reload,
  } = useAsyncData(async () => {
    try {
      return await fetchAdminReports(queryState);
    } catch (requestError) {
      throw new Error(getReportListErrorMessage(requestError));
    }
  }, [
    queryState.page,
    queryState.pageSize,
    queryState.search,
    queryState.status,
    queryState.province,
    queryState.district,
    queryState.ward,
    queryState.roadName,
    queryState.hasDamageDetected,
  ]);

  const items = useMemo(() => {
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    const isRepaired = (item) => {
      const s = String(item?.status || '').trim().toLowerCase();
      return s === 'repaired' || s === 'resolved' || s === 'done';
    };
    return [...rawItems].sort((a, b) => Number(isRepaired(a)) - Number(isRepaired(b)));
  }, [data?.items]);

  const total = Number(data?.total) || 0;
  const totalPages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    setPage(1);
    setAppliedSearch(search.trim());
  };

  const handleAdminFiltersChange = (newFilters) => {
    setAdminFilters(newFilters);
    setPage(1);
    if (!managedProvince && (newFilters?.province || '') !== (selectedProvince || '')) {
      onProvinceChange?.(newFilters?.province || '');
    }
  };

  const handleConfirmDeleteReport = async () => {
    if (!pendingDeleteReport?.id || isDeletingReport) {
      return;
    }
    setIsDeletingReport(true);
    try {
      await deleteAdminReport(pendingDeleteReport.id);
      const deletedId = pendingDeleteReport.id;
      setPendingDeleteReport(null);
      showToast(`Đã xóa phản ánh #${String(deletedId).slice(0, 8)} thành công.`);
      if (items.length <= 1 && page > 1) {
        setPage((current) => Math.max(1, current - 1));
      } else {
        void reload('refresh');
      }
    } catch (requestError) {
      showToast(getReportDeleteErrorMessage(requestError), 'error');
      if (requestError?.status === 404) {
        setPendingDeleteReport(null);
        void reload('refresh');
      }
    } finally {
      setIsDeletingReport(false);
    }
  };

  const activeScopeLabel = managedProvince
    ? managedDistrict
      ? `${managedDistrict}, ${managedProvince}`
      : managedProvince
    : adminFilters.province
      ? adminFilters.province
      : 'Toàn quốc (34 Tỉnh/TP)';

  return (
    <div style={styles.container}>
      {/* Thông tin giải thích nghiệp vụ */}
      <div style={styles.noticeBanner}>
        <div style={styles.noticeIcon}>
          <FiAlertCircle size={22} color="#D97706" />
        </div>
        <div style={styles.noticeContent}>
          <div style={styles.noticeTitle}>
            Theo dõi & Điều phối báo cáo AI không phát hiện hư hỏng ({activeScopeLabel})
          </div>
          <div style={styles.noticeDesc}>
            Báo cáo người dân được chuyển thẳng tới Quản lý thuộc{' '}
            <strong>{activeScopeLabel}</strong>. Kỹ sư giám sát cùng vùng có thể tự nhận kiểm tra trực tiếp trên Mobile App, hoặc Quản lý có thể đánh dấu ưu tiên / phân công kỹ sư tại trang chi tiết.
          </div>
        </div>
      </div>

      <AdministrativeFilterBar
        filters={adminFilters}
        values={adminFilters}
        onChange={handleAdminFiltersChange}
        fixedProvince={managedProvince}
        fixedDistrict={managedDistrict}
        totalResults={total}
        isLoadingResults={isLoading}
      />

      <Panel>
        <div style={styles.tableHeader}>
          <div style={styles.headerTitles}>
            <h3 style={styles.tableTitle}>Báo cáo AI không phát hiện hư hỏng</h3>
            <span style={styles.tableSubtitle}>
              Tổng cộng {total} phản ánh không có hư hỏng AI nhận dạng
            </span>
          </div>

          <div style={styles.filterRow}>
            <form style={styles.searchForm} onSubmit={handleSearchSubmit}>
              <div style={styles.searchBox}>
                <FiSearch size={16} color={UI_COLORS.textMuted} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Tìm theo mã phản ánh, địa chỉ..."
                  style={styles.searchInput}
                />
              </div>
              <WebButton type="submit" style={styles.searchBtn}>
                Tìm
              </WebButton>
            </form>

            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value);
              }}
              style={styles.select}
            >
              <option value="">Tất cả trạng thái xử lý</option>
              <option value="pending">Chờ xử lý</option>
              <option value="processing">Đang xử lý</option>
              <option value="repaired">Đã sửa chữa</option>
              <option value="rejected">Từ chối</option>
            </select>
          </div>
        </div>

        {isLoading ? (
          <TableSkeleton rows={5} columns={6} />
        ) : isError ? (
          <EmptyState
            title="Lỗi tải dữ liệu"
            description={error || 'Không thể kết nối máy chủ.'}
            actionLabel="Thử lại"
            onAction={() => reload('refresh')}
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="Không có báo cáo nào"
            description="Hiện không có báo cáo nào mà AI không nhận diện được hư hỏng trong danh mục này."
          />
        ) : (
          <>
            <div className="road-admin-table-wrap" style={styles.tableScroll}>
              <table style={styles.table}>
                <thead>
                  <tr style={styles.trHead}>
                    <th style={styles.th}>Ảnh hiện trường</th>
                    <th style={styles.th}>Mã & Thời gian</th>
                    <th style={styles.th}>Vị trí & GPS EXIF</th>
                    <th style={styles.th}>Kết quả AI</th>
                    <th style={styles.th}>Trạng thái & Điều phối</th>
                    <th style={{ ...styles.th, textAlign: 'right' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((report) => {
                    const normalizedStatus = String(report.status || '').toLowerCase();
                    const isTerminal = normalizedStatus === 'repaired' || normalizedStatus === 'rejected';
                    const canManageReport = canAccessProvince(report.province);
                    const coords = formatCoordinate(report.latitude, report.longitude);
                    const accuracy = formatAccuracy(report.gps_accuracy);
                    const imageUrl = getReportImageUrl(report.image_url);
                    const thumbUrl = getReportImageUrl(report.thumbnail_url || report.image_url);

                    return (
                      <tr key={report.id} style={styles.trBody}>
                        <td style={styles.td}>
                          <div
                            style={styles.thumbnailWrapper}
                            onClick={() => imageUrl && setLightboxImageUrl(imageUrl)}
                            title="Bấm để xem ảnh phóng to"
                          >
                            {thumbUrl ? (
                              <img
                                src={thumbUrl}
                                alt="Ảnh hiện trường"
                                style={styles.thumbnail}
                                loading="lazy"
                                decoding="async"
                                onError={(e) => {
                                  e.currentTarget.style.display = 'none';
                                  const fallback = e.currentTarget.nextElementSibling;
                                  if (fallback) fallback.style.display = 'flex';
                                }}
                              />
                            ) : null}
                            <div
                              style={{
                                ...styles.noThumbnail,
                                display: imageUrl ? 'none' : 'flex',
                              }}
                            >
                              Không có ảnh
                            </div>
                          </div>
                        </td>

                        <td style={styles.td}>
                          <div style={styles.reportId} title={report.id}>
                            #{report.id.slice(0, 8)}
                          </div>
                          <div style={styles.timeText}>
                            <FiClock size={12} style={{ marginRight: 4 }} />
                            {formatDateTime(report.created_at)}
                          </div>
                          {report.note ? (
                            <div style={styles.noteSnippet} title={report.note}>
                              💬 {report.note}
                            </div>
                          ) : null}
                        </td>

                        <td style={styles.td}>
                          {report.province ? (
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
                          <div style={styles.addressLine}>
                            <FiMapPin size={14} color="#0284C7" style={{ flexShrink: 0, marginTop: 2 }} />
                            <span>
                              {report.formatted_address ||
                                [report.road_name, report.ward, report.district].filter(Boolean).join(', ') ||
                                coords}
                            </span>
                          </div>
                          <div style={styles.gpsLine}>
                            <FiCompass size={12} color="#64748B" style={{ flexShrink: 0 }} />
                            <span>
                              {coords} ({accuracy})
                              {report.location_source === 'camera_exif' ? (
                                <span style={styles.exifBadge}>EXIF GPS</span>
                              ) : null}
                            </span>
                          </div>
                        </td>

                        <td style={styles.td}>
                          <span style={styles.noDamageAiTag}>
                            0 hư hại phát hiện
                          </span>
                          <div style={styles.aiMessageText}>
                            {report.ai_result?.message || 'Không tìm thấy điểm hư hỏng.'}
                          </div>
                        </td>

                        <td style={styles.td}>
                          <div style={{ display: 'grid', gap: 6, justifyItems: 'start' }}>
                            <StatusBadge status={report.status ?? 'new'} size="sm" />
                            {report.field_status === 'survey_completed' ? (
                              <span style={styles.approvedTag}>
                                <FiCheckCircle size={13} style={{ marginRight: 4 }} />
                                Đã khảo sát hiện trường
                              </span>
                            ) : report.assigned_engineer_name ? (
                              <span style={styles.assignedTag}>
                                <FiUserCheck size={13} style={{ marginRight: 4 }} />
                                Phân công: {report.assigned_engineer_name}
                              </span>
                            ) : !isTerminal ? (
                              <span style={styles.selfCheckTag}>
                                <FiAlertCircle size={13} style={{ marginRight: 4 }} />
                                KS tự kiểm tra / Chờ xử lý
                              </span>
                            ) : null}
                          </div>
                        </td>

                        <td style={{ ...styles.td, textAlign: 'right' }}>
                          <div style={styles.actionsWrap}>
                            {!report.assigned_engineer_id && !isTerminal && canManageReport ? (
                              <WebButton
                                size="sm"
                                style={styles.approveBtn}
                                onClick={() => navigate(`/reports/${report.id}`)}
                              >
                                <FiUserCheck size={14} style={{ marginRight: 4 }} />
                                Phân công KS
                              </WebButton>
                            ) : null}

                            <WebButton
                              variant="secondary"
                              size="sm"
                              onClick={() => navigate(`/reports/${report.id}`)}
                            >
                              <FiEye size={14} style={{ marginRight: 4 }} />
                              Chi tiết
                            </WebButton>

                            {(isSuperAdmin || isProvinceOfficer) && canManageReport ? (
                              <WebButton
                                variant="secondary"
                                size="sm"
                                style={{
                                  color: '#DC2626',
                                  borderColor: '#FECACA',
                                  background: '#FEF2F2',
                                }}
                                onClick={() => setPendingDeleteReport(report)}
                                title="Xóa vĩnh viễn phản ánh này"
                              >
                                <FiTrash2 size={14} style={{ marginRight: 4 }} />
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
            </div>

            {/* Phân trang */}
            <div style={styles.pagination}>
              <span style={styles.paginationText}>
                Trang {page} / {totalPages} (Tổng {total} báo cáo)
              </span>
              <div style={styles.paginationButtons}>
                <WebButton
                  variant="secondary"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Trang trước
                </WebButton>
                <WebButton
                  variant="secondary"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Trang sau
                </WebButton>
              </div>
            </div>
          </>
        )}
      </Panel>

      <ConfirmDialog
        isOpen={Boolean(pendingDeleteReport)}
        title="Xác nhận xóa phản ánh"
        message={
          pendingDeleteReport
            ? `Bạn có chắc chắn muốn xóa vĩnh viễn phản ánh #${String(pendingDeleteReport.id || '').slice(0, 8)}${pendingDeleteReport.formatted_address ? ` (${pendingDeleteReport.formatted_address})` : ''}? Toàn bộ ảnh hiện trường và lịch sử khảo sát liên quan sẽ bị xóa và không thể khôi phục.`
            : ''
        }
        confirmLabel="Xóa phản ánh"
        cancelLabel="Hủy"
        tone="danger"
        isProcessing={isDeletingReport}
        onConfirm={handleConfirmDeleteReport}
        onCancel={() => {
          if (!isDeletingReport) {
            setPendingDeleteReport(null);
          }
        }}
      />

      {/* Lightbox phóng to ảnh */}
      {lightboxImageUrl ? (
        <div style={styles.modalOverlay} onClick={() => setLightboxImageUrl(null)}>
          <div style={styles.lightboxContent} onClick={(e) => e.stopPropagation()}>
            <img
              src={lightboxImageUrl}
              alt="Ảnh phóng to"
              style={styles.lightboxImage}
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
            />
            <button
              type="button"
              style={styles.lightboxCloseBtn}
              onClick={() => setLightboxImageUrl(null)}
            >
              <FiX size={24} color="#FFF" />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
    minWidth: 0,
    width: '100%',
    boxSizing: 'border-box',
  },
  noticeBanner: {
    display: 'flex',
    gap: 14,
    padding: '16px 20px',
    backgroundColor: '#FEF3C7',
    border: '1px solid #FDE68A',
    borderRadius: 14,
    alignItems: 'flex-start',
  },
  noticeIcon: {
    flexShrink: 0,
    marginTop: 2,
  },
  noticeContent: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  noticeTitle: {
    fontSize: 15,
    fontWeight: 800,
    color: '#92400E',
  },
  noticeDesc: {
    fontSize: 13,
    color: '#78350F',
    lineHeight: 1.5,
  },
  tableHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
    flexWrap: 'wrap',
    marginBottom: 16,
  },
  headerTitles: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  tableTitle: {
    margin: 0,
    fontSize: 16,
    fontWeight: 800,
    color: UI_COLORS.text,
  },
  tableSubtitle: {
    fontSize: 13,
    color: UI_COLORS.textMuted,
  },
  filterRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
    maxWidth: '100%',
  },
  searchForm: {
    display: 'flex',
    gap: 8,
    flex: '1 1 260px',
    minWidth: 0,
    maxWidth: '100%',
  },
  searchBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    border: '1px solid #E2E8F0',
    borderRadius: 8,
    padding: '0 10px',
    backgroundColor: '#FFF',
    flex: '1 1 180px',
    minWidth: 0,
    height: 38,
  },
  searchInput: {
    border: 'none',
    outline: 'none',
    fontSize: 13,
    width: '100%',
    minWidth: 0,
  },
  searchBtn: {
    height: 38,
    minHeight: 38,
    padding: '0 14px',
  },
  select: {
    minHeight: 38,
    height: 'auto',
    lineHeight: '20px',
    maxWidth: '100%',
    borderRadius: 8,
    border: '1px solid #E2E8F0',
    backgroundColor: '#FFF',
    padding: '8px 10px',
    boxSizing: 'border-box',
    fontSize: 13,
    color: UI_COLORS.text,
    outline: 'none',
  },
  tableScroll: {
    overflowX: 'auto',
    width: '100%',
    maxWidth: '100%',
  },
  table: {
    width: '100%',
    minWidth: 840,
    borderCollapse: 'collapse',
    textAlign: 'left',
  },
  trHead: {
    borderBottom: '2px solid #E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  th: {
    padding: '12px 12px',
    fontSize: 12,
    fontWeight: 700,
    color: '#64748B',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    whiteSpace: 'nowrap',
  },
  trBody: {
    borderBottom: '1px solid #F1F5F9',
    transition: 'background 0.15s ease',
  },
  td: {
    padding: '14px',
    fontSize: 13,
    verticalAlign: 'middle',
  },
  thumbnailWrapper: {
    width: 64,
    height: 64,
    borderRadius: 8,
    overflow: 'hidden',
    backgroundColor: '#F1F5F9',
    cursor: 'pointer',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
  },
  thumbnail: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  noThumbnail: {
    width: '100%',
    height: '100%',
    display: 'grid',
    placeItems: 'center',
    fontSize: 10,
    color: '#94A3B8',
    textAlign: 'center',
  },
  reportId: {
    fontWeight: 800,
    color: UI_COLORS.text,
    fontSize: 13,
  },
  timeText: {
    display: 'flex',
    alignItems: 'center',
    fontSize: 12,
    color: '#64748B',
    marginTop: 3,
  },
  noteSnippet: {
    fontSize: 12,
    color: '#334155',
    marginTop: 4,
    fontStyle: 'italic',
    maxWidth: 220,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  addressLine: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 6,
    fontWeight: 600,
    color: UI_COLORS.text,
    maxWidth: 320,
  },
  gpsLine: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: '#64748B',
    marginTop: 4,
  },
  exifBadge: {
    marginLeft: 6,
    backgroundColor: '#E0F2FE',
    color: '#0369A1',
    fontSize: 10,
    fontWeight: 700,
    padding: '2px 6px',
    borderRadius: 4,
  },
  noDamageAiTag: {
    display: 'inline-block',
    backgroundColor: '#F1F5F9',
    color: '#475569',
    fontWeight: 700,
    fontSize: 12,
    padding: '3px 8px',
    borderRadius: 6,
    border: '1px solid #CBD5E1',
  },
  aiMessageText: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 3,
  },
  approvedTag: {
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: '#DCFCE7',
    color: '#15803D',
    fontWeight: 700,
    fontSize: 12,
    padding: '4px 10px',
    borderRadius: 12,
    whiteSpace: 'nowrap',
  },
  assignedTag: {
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: '#EFF6FF',
    color: '#1D4ED8',
    fontWeight: 700,
    fontSize: 12,
    padding: '4px 10px',
    borderRadius: 12,
    whiteSpace: 'nowrap',
  },
  selfCheckTag: {
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    color: '#475569',
    fontWeight: 700,
    fontSize: 12,
    padding: '4px 10px',
    borderRadius: 12,
    whiteSpace: 'nowrap',
  },
  unapprovedTag: {
    display: 'inline-flex',
    alignItems: 'center',
    backgroundColor: '#FEF3C7',
    color: '#B45309',
    fontWeight: 700,
    fontSize: 12,
    padding: '4px 10px',
    borderRadius: 12,
    whiteSpace: 'nowrap',
  },
  actionsWrap: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  approveBtn: {
    backgroundColor: '#1D4ED8',
    color: '#FFF',
    border: 'none',
    whiteSpace: 'nowrap',
  },
  pagination: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 16,
    borderTop: '1px solid #E2E8F0',
    marginTop: 14,
  },
  paginationText: {
    fontSize: 13,
    color: '#64748B',
    fontWeight: 600,
  },
  paginationButtons: {
    display: 'flex',
    gap: 8,
  },
  modalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
    display: 'grid',
    placeItems: 'center',
    zIndex: 9999,
    padding: 16,
  },
  modalContent: {
    backgroundColor: '#FFF',
    borderRadius: 16,
    width: '100%',
    maxWidth: 480,
    boxShadow: '0 20px 25px -5px rgba(0,0,0,0.2)',
    overflow: 'hidden',
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '16px 20px',
    borderBottom: '1px solid #E2E8F0',
  },
  modalTitle: {
    margin: 0,
    fontSize: 16,
    fontWeight: 800,
    color: UI_COLORS.text,
  },
  modalCloseBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: '#64748B',
    display: 'grid',
    placeItems: 'center',
  },
  modalBody: {
    padding: '18px 20px',
  },
  modalWarningBox: {
    backgroundColor: '#EFF6FF',
    border: '1px solid #BFDBFE',
    borderRadius: 8,
    padding: '10px 14px',
    fontSize: 13,
    color: '#1E40AF',
    lineHeight: 1.5,
    marginBottom: 16,
  },
  modalLabel: {
    display: 'grid',
    gap: 6,
    fontSize: 13,
    fontWeight: 600,
    color: '#475569',
  },
  modalTextarea: {
    width: '100%',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    padding: '10px',
    fontSize: 13,
    outline: 'none',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
  },
  modalFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    padding: '14px 20px',
    borderTop: '1px solid #E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  confirmApproveBtn: {
    backgroundColor: '#059669',
    color: '#FFF',
    border: 'none',
  },
  lightboxContent: {
    position: 'relative',
    maxWidth: '90vw',
    maxHeight: '90vh',
    display: 'grid',
    placeItems: 'center',
  },
  lightboxImage: {
    maxWidth: '100%',
    maxHeight: '85vh',
    borderRadius: 12,
    boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
    objectFit: 'contain',
  },
  lightboxCloseBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    background: '#1E293B',
    border: '2px solid #FFF',
    borderRadius: '50%',
    width: 36,
    height: 36,
    display: 'grid',
    placeItems: 'center',
    cursor: 'pointer',
  },
};
