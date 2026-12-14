import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog';
import PageHeader from '../../components/PageHeader';
import ReportTable from '../../components/ReportTable';
import { useToast } from '../../components/ToastProvider';
import AdministrativeFilterBar from '../../components/gis/AdministrativeFilterBar';
import { UI_COLORS } from '../../constants/statusColors';
import useAsyncData from '../../hooks/useAsyncData';
import { useAuth } from '../../hooks/useAuth';
import {
  deleteAdminReport,
  fetchAdminReports,
  getReportDeleteErrorMessage,
  getReportListErrorMessage,
} from '../../services/reportAdminService';

const DEFAULT_FILTERS = {
  search: '',
  status: '',
  damageType: '',
  priorityLevel: '',
};

const PAGE_SIZE = 10;

export default function ReportsPage({ mode = 'all' }) {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const isManualReviewMode = mode === 'manual-review';
  const { managedProvince, managedDistrict, isSuperAdmin, isProvinceOfficer, canAccessProvince } = useAuth();
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState(DEFAULT_FILTERS);
  const [adminFilters, setAdminFilters] = useState(() => ({
    province: managedProvince || '',
    district: managedDistrict || '',
    ward: '',
    roadName: '',
  }));
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [pendingDeleteReport, setPendingDeleteReport] = useState(null);
  const [isDeletingReport, setIsDeletingReport] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [mode]);

  useEffect(() => {
    if (managedProvince && adminFilters.province !== managedProvince) {
      setAdminFilters((current) => ({
        ...current,
        province: managedProvince,
      }));
    }
  }, [managedProvince, adminFilters.province]);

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
      status: appliedFilters.status,
      damageType: appliedFilters.damageType,
      priorityLevel: appliedFilters.priorityLevel,
      search: appliedFilters.search,
      province: adminFilters.province,
      district: adminFilters.district,
      ward: adminFilters.ward,
      roadName: adminFilters.roadName,
      hasDamageDetected: isManualReviewMode ? true : undefined,
      reloadKey,
    }),
    [appliedFilters, adminFilters, isManualReviewMode, page, reloadKey],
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
    queryState.status,
    queryState.damageType,
    queryState.priorityLevel,
    queryState.search,
    queryState.province,
    queryState.district,
    queryState.ward,
    queryState.roadName,
    queryState.hasDamageDetected,
    queryState.reloadKey,
  ]);

  const reportItems = useMemo(() => {
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    const isRepaired = (item) => {
      const s = String(item?.status || '').trim().toLowerCase();
      return s === 'repaired' || s === 'resolved' || s === 'done';
    };
    return [...rawItems].sort((a, b) => Number(isRepaired(a)) - Number(isRepaired(b)));
  }, [data?.items]);

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    setPage(1);
    setAppliedFilters((current) => ({
      ...current,
      search: filters.search.trim(),
    }));
  };

  const handleStatusChange = (value) => {
    setFilters((current) => ({ ...current, status: value }));
    setPage(1);
    setAppliedFilters((current) => ({ ...current, status: value }));
  };

  const handleDamageTypeChange = (value) => {
    setFilters((current) => ({ ...current, damageType: value }));
    setPage(1);
    setAppliedFilters((current) => ({ ...current, damageType: value }));
  };

  const handlePriorityLevelChange = (value) => {
    setFilters((current) => ({ ...current, priorityLevel: value }));
    setPage(1);
    setAppliedFilters((current) => ({ ...current, priorityLevel: value }));
  };

  const handleAdminFiltersChange = (newFilters) => {
    setAdminFilters(newFilters);
    setPage(1);
  };

  const handleResetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setAppliedFilters(DEFAULT_FILTERS);
    setAdminFilters({
      province: managedProvince || '',
      district: managedDistrict || '',
      ward: '',
      roadName: '',
    });
    setPage(1);
    setReloadKey((value) => value + 1);
  };

  const handleRetry = () => {
    void reload('refresh');
  };

  const canDeleteReport = (report) =>
    Boolean((isSuperAdmin || isProvinceOfficer) && canAccessProvince(report?.province));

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
      if (reportItems.length <= 1 && page > 1) {
        setPage((current) => Math.max(1, current - 1));
      } else {
        setReloadKey((value) => value + 1);
      }
    } catch (requestError) {
      showToast(getReportDeleteErrorMessage(requestError), 'error');
      if (requestError?.status === 404) {
        setPendingDeleteReport(null);
        setReloadKey((value) => value + 1);
      }
    } finally {
      setIsDeletingReport(false);
    }
  };

  const regionScopeLabel = managedProvince
    ? managedDistrict
      ? `${managedDistrict}, ${managedProvince}`
      : managedProvince
    : adminFilters.province
      ? adminFilters.province
      : 'Toàn quốc (34 Tỉnh/TP)';

  return (
    <section style={styles.page}>
      <PageHeader
        title={isManualReviewMode ? 'AI phát hiện hư hỏng' : 'Tất cả phản ánh'}
        subtitle={
          isManualReviewMode
            ? 'Danh sách phản ánh AI đã phát hiện hư hỏng mặt đường.'
            : 'Danh sách phản ánh hư hỏng mặt đường đã tiếp nhận.'
        }
        action={(
          <div style={managedProvince || adminFilters.province ? styles.scopeBadgeProvince : styles.scopeBadgeNational}>
            <span>{managedProvince || adminFilters.province ? '📍' : '🌐'}</span>
            <span>
              {managedProvince
                ? 'Vùng quản lý:'
                : adminFilters.province
                  ? 'Đang lọc vùng:'
                  : 'Phạm vi:'}{' '}
              <strong>{regionScopeLabel}</strong>
            </span>
          </div>
        )}
      />

      <AdministrativeFilterBar
        filters={adminFilters}
        values={adminFilters}
        onChange={handleAdminFiltersChange}
        fixedProvince={managedProvince}
        fixedDistrict={managedDistrict}
        totalResults={Number(data?.total) || 0}
        isLoadingResults={isLoading}
      />

      <ReportTable
        title={isManualReviewMode ? 'Danh sách phản ánh AI phát hiện hư hỏng' : 'Danh sách phản ánh hư hỏng mặt đường'}
        items={reportItems}
        total={Number(data?.total) || 0}
        page={Number(data?.page) || page}
        pageSize={Number(data?.pageSize) || PAGE_SIZE}
        totalPages={Number(data?.totalPages) || 1}
        loading={isLoading}
        error={isError ? error : ''}
        filters={filters}
        onSearchChange={(value) => setFilters((current) => ({ ...current, search: value }))}
        onSearchSubmit={handleSearchSubmit}
        onStatusChange={handleStatusChange}
        onDamageTypeChange={handleDamageTypeChange}
        onPriorityLevelChange={handlePriorityLevelChange}
        onResetFilters={handleResetFilters}
        onPageChange={setPage}
        onRetry={handleRetry}
        onViewDetail={(reportId) => {
          if (!reportId) {
            return;
          }

          navigate(`/reports/${reportId}`);
        }}
        canApproveReport={(report) => canAccessProvince(report?.province)}
        canDeleteReport={canDeleteReport}
        onDeleteReport={(report) => setPendingDeleteReport(report)}
        manualReviewMode={isManualReviewMode}
      />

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
    </section>
  );
}

const styles = {
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
  },
  scopeBadgeProvince: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 14px',
    borderRadius: 999,
    background: UI_COLORS.primarySoft,
    border: `1px solid #BFDBFE`,
    color: UI_COLORS.primaryDark,
    fontSize: 13,
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
  scopeBadgeNational: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 14px',
    borderRadius: 999,
    background: '#ECFDF5',
    border: '1px solid #A7F3D0',
    color: '#065F46',
    fontSize: 13,
    fontWeight: 700,
    whiteSpace: 'nowrap',
  },
};
