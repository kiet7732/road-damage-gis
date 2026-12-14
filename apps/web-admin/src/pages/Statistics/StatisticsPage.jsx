import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FiAlertTriangle, FiBarChart2, FiTrendingUp } from 'react-icons/fi';
import DashboardLineChart from '../../components/DashboardLineChart';
import EmptyState from '../../components/EmptyState';
import PageHeader from '../../components/PageHeader';
import Panel from '../../components/Panel';
import { DashboardSkeleton } from '../../components/Skeleton';
import { UI_COLORS } from '../../constants/statusColors';
import useAsyncData from '../../hooks/useAsyncData';
import { useAuth } from '../../hooks/useAuth';
import {
  fetchAdminDashboard,
  fetchAdministrativeStats,
  getDashboardErrorMessage,
} from '../../services/dashboardService';
import { exportReports, fetchAdminReports } from '../../services/reportAdminService';
import ExportModal from '../../components/ExportModal';
import { PRESETS, PROVINCE_DISTRICTS, formatLocalDateYmd, getPresetDates } from '../../constants/statisticsConstants';
import StatisticsFilterBar from '../../components/statistics/StatisticsFilterBar';
import StatisticsKpiCards from '../../components/statistics/StatisticsKpiCards';
import DamageTypeDistributionCard from '../../components/statistics/DamageTypeDistributionCard';
import StatisticsRankingsPanel from '../../components/statistics/StatisticsRankingsPanel';
import NoDamageReportsView from '../../components/statistics/NoDamageReportsView';

export default function StatisticsPage() {
  const { managedProvince, managedDistrict } = useAuth();
  const [viewMode, setViewMode] = useState('no-damage-reports'); // 'no-damage-reports' | 'analytics'
  const [selectedProvince, setSelectedProvince] = useState(managedProvince || '');
  const [selectedDistrict, setSelectedDistrict] = useState(managedDistrict || '');
  const [selectedPreset, setSelectedPreset] = useState('30days');
  const [customFromDate, setCustomFromDate] = useState(() => {
    const d = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    return formatLocalDateYmd(d);
  });
  const [customToDate, setCustomToDate] = useState(() => formatLocalDateYmd());
  const [activeTab, setActiveTab] = useState('roads'); // 'roads' | 'wards'
  const [isExporting, setIsExporting] = useState(false);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState('');
  const [exportNoticeTone, setExportNoticeTone] = useState('success');
  const exportNoticeTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (exportNoticeTimerRef.current) {
        clearTimeout(exportNoticeTimerRef.current);
        exportNoticeTimerRef.current = null;
      }
    };
  }, []);

  const [dynamicProvinceDistricts, setDynamicProvinceDistricts] = useState([]);

  // Đồng bộ managedProvince / managedDistrict nếu tài khoản bị khóa theo vùng hoặc đổi phiên
  useEffect(() => {
    setSelectedProvince(managedProvince || '');
    setDynamicProvinceDistricts([]);
  }, [managedProvince]);

  useEffect(() => {
    setSelectedDistrict(managedDistrict || '');
  }, [managedDistrict]);

  const isSystemAdmin = !managedProvince && !managedDistrict;
  const activeProvince = managedProvince || selectedProvince || null;
  const activeDistrict = isSystemAdmin ? null : (managedDistrict || selectedDistrict || null);
  const districtOptions = useMemo(() => {
    if (!managedProvince) {
      return [];
    }
    const base = PROVINCE_DISTRICTS[managedProvince] || [];
    const merged = [...base];
    for (const d of dynamicProvinceDistricts) {
      if (!merged.includes(d)) {
        merged.push(d);
      }
    }
    return merged;
  }, [managedProvince, dynamicProvinceDistricts]);

  const handleProvinceChange = useCallback((nextProvince) => {
    if (managedProvince) return;
    setSelectedProvince(nextProvince || '');
    if (!managedDistrict) {
      setSelectedDistrict('');
    }
  }, [managedProvince, managedDistrict]);

  // Xác định khoảng ngày hiệu lực
  const { effectiveFromDate, effectiveToDate, dateRangeError } = useMemo(() => {
    if (selectedPreset === 'custom') {
      const fromVal = customFromDate || '';
      const toVal = customToDate || '';
      if (fromVal && toVal && fromVal > toVal) {
        return {
          effectiveFromDate: fromVal,
          effectiveToDate: toVal,
          dateRangeError: 'Ngày bắt đầu không được lớn hơn ngày kết thúc. Vui lòng chọn lại khoảng thời gian hợp lệ.',
        };
      }
      return {
        effectiveFromDate: fromVal,
        effectiveToDate: toVal,
        dateRangeError: '',
      };
    }
    const dates = getPresetDates(selectedPreset);
    return {
      effectiveFromDate: dates?.fromDate || '',
      effectiveToDate: dates?.toDate || '',
      dateRangeError: '',
    };
  }, [selectedPreset, customFromDate, customToDate]);

  // Chỉ tải dữ liệu thống kê khi đang mở tab 'analytics' và khoảng ngày hợp lệ
  const loadStatsData = useCallback(async () => {
    if (viewMode !== 'analytics' || dateRangeError) {
      return null;
    }
    try {
      const [dash, admin] = await Promise.all([
        fetchAdminDashboard({
          province: activeProvince || undefined,
          district: activeDistrict,
          from_date: effectiveFromDate || undefined,
          to_date: effectiveToDate || undefined,
        }),
        fetchAdministrativeStats({
          province: activeProvince || undefined,
          district: activeDistrict,
          from_date: effectiveFromDate || undefined,
          to_date: effectiveToDate || undefined,
        }),
      ]);
      return { dashboard: dash, adminStats: admin };
    } catch (err) {
      throw new Error(getDashboardErrorMessage(err));
    }
  }, [viewMode, dateRangeError, activeProvince, activeDistrict, effectiveFromDate, effectiveToDate]);

  const {
    data: bundle,
    isLoading,
    isRefreshing,
    isError,
    error,
    reload,
  } = useAsyncData(loadStatsData, [viewMode, dateRangeError, activeProvince, activeDistrict, effectiveFromDate, effectiveToDate]);

  const dashboard = bundle?.dashboard;
  const adminStats = bundle?.adminStats;

  const totalReports = dashboard?.total_reports ?? 0;
  const statusSummary = dashboard?.status_summary ?? [];
  const damageTypeSummary = dashboard?.damage_type_summary ?? [];
  const timeline = dashboard?.timeline ?? [];

  const pendingCount = statusSummary.find((s) => s.key === 'pending')?.value ?? 0;
  const processingCount = statusSummary.find((s) => s.key === 'processing')?.value ?? 0;
  const repairedCount = statusSummary.find((s) => s.key === 'repaired')?.value ?? 0;
  const completionRate = totalReports > 0 ? Math.round((repairedCount / totalReports) * 100) : 0;

  const topRoads = Array.isArray(adminStats?.top_roads) ? adminStats.top_roads : [];
  const wardStats = Array.isArray(adminStats?.ward_stats) ? adminStats.ward_stats : [];
  const districtStats = Array.isArray(adminStats?.district_stats) ? adminStats.district_stats : [];

  useEffect(() => {
    if (!managedProvince || activeDistrict) {
      return;
    }
    const discovered = districtStats
      .map((item) => String(item?.name || item?.district || '').trim())
      .filter((name) => name && !name.toLowerCase().includes('chưa xác định'));
    if (discovered.length > 0) {
      setDynamicProvinceDistricts(discovered);
    }
  }, [managedProvince, activeDistrict, districtStats]);

  const showTimedExportNotice = (message, tone = 'success') => {
    setExportNotice(message);
    setExportNoticeTone(tone);
    if (exportNoticeTimerRef.current) {
      clearTimeout(exportNoticeTimerRef.current);
    }
    exportNoticeTimerRef.current = setTimeout(() => {
      setExportNotice('');
    }, 5000);
  };

  // Xử lý xuất file báo cáo Excel (.xlsx) / CSV (.csv)
  const handleExport = async ({ format = 'xlsx', includeImage = false } = {}) => {
    if (isExporting) return;
    if (dateRangeError) {
      showTimedExportNotice(dateRangeError, 'error');
      return;
    }
    try {
      setIsExporting(true);
      setExportNotice('');

      const res = await fetchAdminReports({
        page: 1,
        pageSize: 2000,
        province: activeProvince || '',
        district: activeDistrict || '',
        fromDate: effectiveFromDate || '',
        toDate: effectiveToDate || '',
      });

      const reports = res?.items || [];
      if (reports.length === 0) {
        showTimedExportNotice('Không có sự cố nào trong khoảng thời gian đã chọn để xuất file.', 'warning');
        setIsExportModalOpen(false);
        return;
      }

      const regionTag = activeDistrict
        ? `-${activeDistrict.replace(/\s+/g, '_')}`
        : activeProvince
          ? `-${activeProvince.replace(/\s+/g, '_')}`
          : '';
      const dateTag = effectiveFromDate && effectiveToDate
        ? `-${effectiveFromDate}_den_${effectiveToDate}`
        : `-${formatLocalDateYmd()}`;
      const ext = format === 'csv' ? 'csv' : 'xlsx';
      const filename = `Bao_cao_thong_ke_hu_hong_mat_duong${regionTag}${dateTag}.${ext}`;
      const reportScopeTitle = activeDistrict
        ? activeProvince
          ? `${activeDistrict}, ${activeProvince}`
          : activeDistrict
        : activeProvince || '';
      const reportTitle = `BÁO CÁO THỐNG KÊ HƯ HỎNG MẶT ĐƯỜNG${reportScopeTitle ? ` - ${reportScopeTitle.toUpperCase()}` : ''}`;

      await exportReports({
        reports,
        format,
        includeImage,
        customFilename: filename,
        title: reportTitle,
      });

      setIsExportModalOpen(false);
      const totalMatched = Number(res?.total || reports.length);
      if (totalMatched > reports.length) {
        showTimedExportNotice(
          `Đã xuất ${reports.length}/${totalMatched} bản ghi ra file "${filename}" (giới hạn tối đa 2.000 dòng/lần xuất). Vui lòng thu hẹp khoảng thời gian để xuất đầy đủ.`,
          'warning'
        );
      } else {
        showTimedExportNotice(`Đã xuất thành công ${reports.length} bản ghi ra file "${filename}"!`, 'success');
      }
    } catch (err) {
      console.error('Lỗi khi xuất báo cáo thống kê:', err);
      showTimedExportNotice('Có lỗi xảy ra khi tải dữ liệu xuất báo cáo. Vui lòng thử lại.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const regionScopeLabel = managedProvince
    ? managedDistrict
      ? `${managedDistrict}, ${managedProvince}`
      : managedProvince
    : activeProvince
      ? activeProvince
      : 'Toàn quốc (34 Tỉnh/TP)';

  return (
    <section style={styles.page}>
      {/* 1. Tiêu đề trang */}
      <PageHeader
        title={
          viewMode === 'no-damage-reports'
            ? 'AI không phát hiện hư hỏng'
            : 'Thống kê & Phân tích tổng hợp'
        }
        subtitle={
          viewMode === 'no-damage-reports'
            ? `Danh sách phản ánh AI không nhận diện được điểm hư hại${activeProvince ? ` trong vùng ${regionScopeLabel}` : ''}. Kỹ sư cùng vùng có thể tự kiểm tra trực tiếp hoặc Quản lý phân công từ trang chi tiết.`
            : 'Tổng hợp số liệu hư hỏng mặt đường, phân tích cơ cấu hư hại và xuất báo cáo quản lý theo chu kỳ.'
        }
        action={(
          <div style={managedProvince || activeProvince ? styles.scopeBadgeProvince : styles.scopeBadgeNational}>
            <span>{managedProvince || activeProvince ? '📍' : '🌐'}</span>
            <span>
              {managedProvince
                ? 'Vùng quản lý:'
                : activeProvince
                  ? 'Đang lọc vùng:'
                  : 'Phạm vi:'}{' '}
              <strong>{regionScopeLabel}</strong>
            </span>
          </div>
        )}
      />

      {/* 2. Thanh tab chuyển chế độ xem */}
      <div style={styles.tabNavWrap}>
        <button
          type="button"
          onClick={() => setViewMode('no-damage-reports')}
          style={{
            ...styles.tabNavBtn,
            ...(viewMode === 'no-damage-reports' ? styles.tabNavBtnActive : null),
          }}
        >
          <FiAlertTriangle size={16} />
          <span>Báo cáo AI không phát hiện hư hỏng</span>
        </button>

        <button
          type="button"
          onClick={() => setViewMode('analytics')}
          style={{
            ...styles.tabNavBtn,
            ...(viewMode === 'analytics' ? styles.tabNavBtnActive : null),
          }}
        >
          <FiBarChart2 size={16} />
          <span>Thống kê & Biểu đồ phân tích</span>
        </button>
      </div>

      {viewMode === 'no-damage-reports' ? (
        <NoDamageReportsView
          selectedProvince={selectedProvince}
          onProvinceChange={handleProvinceChange}
        />
      ) : (
        <>
          {/* 3. Thanh bộ lọc thời gian & địa bàn tinh gọn */}
          <StatisticsFilterBar
            selectedPreset={selectedPreset}
            setSelectedPreset={setSelectedPreset}
            customFromDate={customFromDate}
            setCustomFromDate={setCustomFromDate}
            customToDate={customToDate}
            setCustomToDate={setCustomToDate}
            dateRangeError={dateRangeError}
            activeProvince={activeProvince || ''}
            onProvinceChange={handleProvinceChange}
            managedProvince={managedProvince || ''}
            districtOptions={districtOptions}
            activeDistrict={activeDistrict}
            setSelectedDistrict={setSelectedDistrict}
            managedDistrict={managedDistrict}
            onOpenExportModal={() => setIsExportModalOpen(true)}
            onExportCsv={() => handleExport({ format: 'csv', includeImage: false })}
            isExporting={isExporting}
            totalReports={totalReports}
            isLoading={isLoading}
            isRefreshing={isRefreshing}
            onReload={reload}
            exportNotice={exportNotice}
            exportNoticeTone={exportNoticeTone}
          />

          {/* Hộp thoại tùy chọn xuất báo cáo XLSX / CSV */}
          <ExportModal
            isOpen={isExportModalOpen}
            onClose={() => setIsExportModalOpen(false)}
            totalCount={totalReports}
            onExport={handleExport}
            isExporting={isExporting}
          />

          {/* Thông báo lỗi nếu có */}
          {isError ? (
            <EmptyState
              title="Không thể tải số liệu thống kê"
              description={error?.message || 'Có lỗi xảy ra khi kết nối máy chủ.'}
              actionLabel="Thử lại"
              onAction={reload}
            />
          ) : null}

          {/* Hiệu ứng tải dữ liệu */}
          {isLoading ? <DashboardSkeleton /> : null}

          {!isLoading && !isError ? (
            <>
              {/* Hàng thẻ KPIs chỉ số trong kỳ */}
              <StatisticsKpiCards
                totalReports={totalReports}
                pendingCount={pendingCount}
                processingCount={processingCount}
                repairedCount={repairedCount}
                completionRate={completionRate}
              />

              {/* Khu vực Biểu đồ & Cơ cấu hư hại */}
              <div style={styles.analyticsGrid}>
                <DamageTypeDistributionCard
                  totalReports={totalReports}
                  damageTypeSummary={damageTypeSummary}
                />

                {/* Diễn biến theo thời gian */}
                <Panel style={styles.analyticsPanel}>
                  <div style={styles.panelHeader}>
                    <div>
                      <h3 style={styles.panelTitle}>Diễn biến phát sinh theo thời gian</h3>
                      <div style={styles.panelSubtitle}>
                        Xu hướng số lượng sự cố phản ánh và trạng thái qua các mốc
                      </div>
                    </div>
                    <FiTrendingUp size={18} color="#0284c7" />
                  </div>

                  {timeline.length === 0 ? (
                    <div style={styles.emptyCardContent}>Chưa có đủ số liệu thời gian để vẽ biểu đồ.</div>
                  ) : (
                    <div style={styles.chartWrapper}>
                      <DashboardLineChart data={timeline} />
                    </div>
                  )}
                </Panel>
              </div>

              {/* Bảng xếp hạng Tuyến đường & Phường trọng điểm */}
              <StatisticsRankingsPanel
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                topRoads={topRoads}
                wardStats={wardStats}
              />
            </>
          ) : null}
        </>
      )}
    </section>
  );
}

const styles = {
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
    width: '100%',
    minWidth: 0,
    boxSizing: 'border-box',
  },
  tabNavWrap: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    backgroundColor: '#F1F5F9',
    padding: 6,
    borderRadius: 12,
    width: 'fit-content',
    maxWidth: '100%',
    boxSizing: 'border-box',
  },
  tabNavBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: '8px 16px',
    borderRadius: 8,
    border: 'none',
    backgroundColor: 'transparent',
    color: '#64748B',
    fontSize: 13,
    fontWeight: 700,
    lineHeight: 1.3,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    maxWidth: '100%',
    cursor: 'pointer',
    transition: 'background-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease',
  },
  tabNavBtnActive: {
    backgroundColor: '#FFFFFF',
    color: '#0F172A',
    boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
  },
  analyticsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))',
    gap: 16,
  },
  analyticsPanel: {
    padding: '18px 20px',
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    boxShadow: '0 2px 10px rgba(15, 23, 42, 0.04)',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    minWidth: 0,
  },
  panelHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
  },
  panelTitle: {
    margin: 0,
    fontSize: 15,
    fontWeight: 800,
    color: UI_COLORS.text,
  },
  panelSubtitle: {
    margin: '3px 0 0',
    fontSize: 12,
    color: UI_COLORS.textMuted,
  },
  chartWrapper: {
    width: '100%',
    minHeight: 240,
  },
  emptyCardContent: {
    padding: 30,
    textAlign: 'center',
    fontSize: 13,
    color: UI_COLORS.textMuted,
  },
  scopeBadgeProvince: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 14px',
    borderRadius: 999,
    background: UI_COLORS.primarySoft,
    border: '1px solid #BFDBFE',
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
