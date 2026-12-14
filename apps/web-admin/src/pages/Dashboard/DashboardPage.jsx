import { useCallback, useEffect, useMemo, useState } from 'react';
import { FiFilter, FiGlobe, FiMapPin, FiRotateCcw } from 'react-icons/fi';

import DashboardBarChart from '../../components/DashboardBarChart';
import DashboardLineChart from '../../components/DashboardLineChart';
import EmptyState from '../../components/EmptyState';
import KpiCard from '../../components/KpiCard';
import PageHeader from '../../components/PageHeader';
import Panel from '../../components/Panel';
import { DashboardSkeleton } from '../../components/Skeleton';
import AdministrativeDistributionChart from '../../components/dashboard/AdministrativeDistributionChart';
import TopDamagedRoadsChart from '../../components/dashboard/TopDamagedRoadsChart';
import WardProgressTable from '../../components/dashboard/WardProgressTable';
import { UI_COLORS } from '../../constants/statusColors';
import { PROVINCE_DISTRICTS } from '../../constants/statisticsConstants';
import { PROVINCE_OPTIONS } from '../../constants/userConstants';
import useAsyncData from '../../hooks/useAsyncData';
import { useAuth } from '../../hooks/useAuth';
import {
  fetchAdminDashboard,
  fetchAdministrativeStats,
  getDashboardErrorMessage,
} from '../../services/dashboardService';

export default function DashboardPage() {
  const { managedProvince, managedDistrict } = useAuth();
  const isSystemAdmin = !managedProvince && !managedDistrict;
  const [selectedProvince, setSelectedProvince] = useState(managedProvince || '');
  const [selectedDistrict, setSelectedDistrict] = useState(managedDistrict || '');
  const [dynamicProvinceDistricts, setDynamicProvinceDistricts] = useState([]);

  useEffect(() => {
    setSelectedProvince(managedProvince || '');
    setDynamicProvinceDistricts([]);
  }, [managedProvince]);

  useEffect(() => {
    setSelectedDistrict(managedDistrict || '');
  }, [managedDistrict]);

  const activeProvince = managedProvince || (isSystemAdmin ? selectedProvince || null : null);
  const activeDistrict = isSystemAdmin ? null : (managedDistrict || selectedDistrict || null);

  const loadAllDashboardData = useCallback(async () => {
    try {
      const [dash, admin] = await Promise.all([
        fetchAdminDashboard({ province: activeProvince, district: activeDistrict }),
        fetchAdministrativeStats({ province: activeProvince, district: activeDistrict }),
      ]);
      return { dashboard: dash, adminStats: admin };
    } catch (requestError) {
      throw new Error(getDashboardErrorMessage(requestError));
    }
  }, [activeProvince, activeDistrict]);

  const {
    data: dataBundle,
    isLoading,
    isRefreshing,
    isError,
    isSuccess,
    error,
    reload,
  } = useAsyncData(loadAllDashboardData, [activeProvince, activeDistrict]);

  const dashboard = dataBundle?.dashboard;
  const adminStats = dataBundle?.adminStats;

  const kpis = Array.isArray(dashboard?.kpis) ? dashboard.kpis : [];
  const statusSummary = Array.isArray(dashboard?.status_summary) ? dashboard.status_summary : [];
  const damageTypeSummary = Array.isArray(dashboard?.damage_type_summary) ? dashboard.damage_type_summary : [];
  const timeline = Array.isArray(dashboard?.timeline) ? dashboard.timeline : [];

  const districtStats = Array.isArray(adminStats?.district_stats) ? adminStats.district_stats : [];
  const wardStats = Array.isArray(adminStats?.ward_stats) ? adminStats.ward_stats : [];
  const topRoads = Array.isArray(adminStats?.top_roads) ? adminStats.top_roads : [];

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

  const isDistrictSpecific = Boolean(activeDistrict);
  const scopeSuffix = activeDistrict
    ? ` (${activeDistrict})`
    : activeProvince
    ? ` (${activeProvince})`
    : '';
  const distributionData = isDistrictSpecific ? wardStats : districtStats;
  const distributionTitle = isDistrictSpecific
    ? `Tỷ trọng phân bổ sự cố theo Phường (${activeDistrict})`
    : activeProvince
    ? `Tỷ trọng phân bổ sự cố theo Quận/Huyện (${activeProvince})`
    : 'Tỷ trọng phân bổ sự cố giữa các địa bàn';

  const headerAction = isSystemAdmin ? (
    <div style={styles.filterToolbar}>
      <div style={styles.districtFilterWrap}>
        <FiGlobe size={15} color={UI_COLORS.primary} style={{ flexShrink: 0 }} />
        <span style={styles.filterLabel}>Vùng / Tỉnh-TP:</span>
        <select
          value={selectedProvince}
          onChange={(e) => setSelectedProvince(e.target.value)}
          style={styles.districtSelect}
          aria-label="Lọc tổng quan theo Tỉnh hoặc Thành phố"
        >
          <option value="">Toàn quốc (34 Tỉnh/TP)</option>
          {PROVINCE_OPTIONS.map((prov) => (
            <option key={prov} value={prov}>
              {prov}
            </option>
          ))}
        </select>
        {selectedProvince ? (
          <button
            type="button"
            onClick={() => setSelectedProvince('')}
            style={styles.resetFilterBtn}
            title="Quay về toàn quốc"
            aria-label="Quay về toàn quốc"
          >
            <FiRotateCcw size={13} />
            <span>Toàn quốc</span>
          </button>
        ) : null}
      </div>
    </div>
  ) : !managedDistrict ? (
    <div style={styles.filterToolbar}>
      <div style={styles.lockedDistrictBadge}>
        <FiMapPin size={15} color={UI_COLORS.primary} />
        <span>Vùng: <strong>{managedProvince}</strong></span>
      </div>
      <div style={styles.districtFilterWrap}>
        <FiFilter size={15} color={UI_COLORS.primary} style={{ flexShrink: 0 }} />
        <span style={styles.filterLabel}>Quận/Huyện:</span>
        <select
          value={selectedDistrict}
          onChange={(e) => setSelectedDistrict(e.target.value)}
          disabled={districtOptions.length === 0}
          style={{
            ...styles.districtSelect,
            ...(districtOptions.length === 0 ? { opacity: 0.7, cursor: 'not-allowed' } : null),
          }}
          aria-label="Lọc theo Quận hoặc Huyện"
        >
          <option value="">
            {districtOptions.length > 0
              ? `Toàn tỉnh/TP ${managedProvince}`
              : `Toàn tỉnh/TP ${managedProvince} (Chưa có dữ liệu quận/huyện)`}
          </option>
          {districtOptions.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      </div>
    </div>
  ) : (
    <div style={styles.lockedDistrictBadge}>
      <FiMapPin size={15} color={UI_COLORS.primary} />
      <span>Địa bàn: <strong>{managedDistrict}</strong></span>
    </div>
  );

  return (
    <section style={styles.page}>
      <PageHeader
        title="Tổng quan hệ thống"
        subtitle={
          managedDistrict
            ? `Theo dõi tình hình tiếp nhận và xử lý sự cố hạ tầng giao thông trên địa bàn ${managedDistrict}.`
            : managedProvince
            ? `Theo dõi tình hình tiếp nhận và xử lý sự cố hạ tầng giao thông trong vùng quản lý ${managedProvince}.`
            : activeProvince
            ? `Theo dõi tình hình tiếp nhận và xử lý phản ánh hư hỏng mặt đường tại khu vực ${activeProvince}.`
            : 'Theo dõi nhanh tình hình tiếp nhận và xử lý phản ánh hư hỏng mặt đường trên toàn quốc (34 Tỉnh/TP).'
        }
        action={headerAction}
      />

      {isLoading ? <DashboardSkeleton /> : null}

      {!isLoading && isError ? (
        <DashboardState
          title="Không tải được thống kê"
          description={error || 'Không thể tải dữ liệu tổng quan.'}
          tone="error"
          actionLabel={isRefreshing ? 'Đang tải lại...' : 'Tải lại'}
          onAction={() => {
            void reload('refresh');
          }}
        />
      ) : null}

      {!isLoading && isSuccess && kpis.length === 0 && (!adminStats || adminStats.total_reports === 0) ? (
        <EmptyState
          title="Chưa có số liệu tổng quan"
          description="Hệ thống chưa có đủ dữ liệu để hiển thị thống kê."
        />
      ) : null}

      {!isLoading && isSuccess && (kpis.length > 0 || (adminStats && adminStats.total_reports > 0)) ? (
        <>
          {/* 1. Hàng Thẻ KPI */}
          <div style={styles.kpiGrid}>
            {kpis.map((item) => (
              <KpiCard
                key={item?.key ?? item?.label ?? 'unknown-kpi'}
                label={item?.label ?? 'N/A'}
                value={item?.value ?? 0}
                description={item?.description ?? 'N/A'}
                status={item?.status ?? item?.key ?? 'new'}
              />
            ))}
          </div>

          {/* 2. Hàng Biểu đồ Phân bổ Trạng thái & Loại Hư hại */}
          <div className="road-dashboard-content-grid" style={styles.grid}>
            <Panel title="Phân bổ theo trạng thái">
              <DashboardBarChart
                data={statusSummary}
                emptyText="Chưa có dữ liệu trạng thái xử lý."
              />
            </Panel>

            <Panel title="Phân loại theo loại hư hỏng">
              <DashboardBarChart
                data={damageTypeSummary}
                emptyText="Chưa có dữ liệu loại hư hỏng."
              />
            </Panel>
          </div>

          {/* 3. Ticket 10: Hàng Biểu đồ Địa giới Hành chính & Top 10 Tuyến đường */}
          <div className="road-dashboard-content-grid" style={styles.grid}>
            <Panel title={distributionTitle}>
              <AdministrativeDistributionChart
                data={distributionData}
                emptyText={
                  isDistrictSpecific
                    ? `Chưa có dữ liệu phân bổ theo phường tại ${activeDistrict}.`
                    : 'Chưa có số liệu phân bổ giữa các quận/huyện.'
                }
              />
            </Panel>

            <Panel title={`Top 10 Tuyến đường có nhiều sự cố nhất${scopeSuffix}`}>
              <TopDamagedRoadsChart
                data={topRoads}
                emptyText="Chưa có dữ liệu thống kê tuyến đường."
              />
            </Panel>
          </div>

          {/* 4. Ticket 10: Bảng Thống kê Tiến độ Sửa chữa theo Phường */}
          <Panel title={`Tiến độ sửa chữa theo từng Phường${scopeSuffix}`}>
            <WardProgressTable
              data={wardStats}
              showDistrict={!isDistrictSpecific}
              emptyText="Chưa có dữ liệu tiến độ của các phường."
            />
          </Panel>

          {/* 5. Biến động theo thời gian */}
          <Panel title="Biến động theo thời gian">
            <DashboardLineChart data={timeline} />
          </Panel>
        </>
      ) : null}
    </section>
  );
}

function DashboardState({ title, description = '', tone = 'default', actionLabel, onAction }) {
  return (
    <Panel>
      <div style={styles.stateBox}>
        <strong style={{ color: tone === 'error' ? UI_COLORS.danger : UI_COLORS.text }}>
          {title ?? 'N/A'}
        </strong>
        {description ? <span style={styles.stateDescription}>{description}</span> : null}
        {actionLabel && onAction ? (
          <button type="button" onClick={onAction} style={styles.retryButton}>
            {actionLabel}
          </button>
        ) : null}
      </div>
    </Panel>
  );
}

const styles = {
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
  },
  filterToolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 10,
    maxWidth: '100%',
  },
  districtFilterWrap: {
    display: 'inline-flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    padding: '6px 12px',
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    border: `1px solid ${UI_COLORS.border}`,
    boxShadow: '0 2px 8px rgba(15, 23, 42, 0.05)',
    maxWidth: '100%',
    boxSizing: 'border-box',
  },
  filterLabel: {
    fontSize: 13,
    fontWeight: 700,
    color: UI_COLORS.textNavy,
    whiteSpace: 'nowrap',
  },
  districtSelect: {
    minHeight: 34,
    height: 'auto',
    lineHeight: '16px',
    maxWidth: '100%',
    minWidth: 210,
    padding: '7px 10px',
    boxSizing: 'border-box',
    fontSize: 13,
    fontWeight: 600,
    color: UI_COLORS.text,
    backgroundColor: '#F8FAFC',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 8,
    outline: 'none',
    cursor: 'pointer',
  },
  resetFilterBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    padding: '0 10px',
    borderRadius: 8,
    border: `1px solid ${UI_COLORS.border}`,
    backgroundColor: '#F8FAFC',
    color: UI_COLORS.primary,
    fontSize: 12.5,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  lockedDistrictBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 14px',
    backgroundColor: '#EFF6FF',
    color: UI_COLORS.primary,
    borderRadius: 12,
    border: '1px solid #BFDBFE',
    fontSize: 13,
    fontWeight: 600,
    maxWidth: '100%',
  },
  kpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 230px), 1fr))',
    gap: 18,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))',
    gap: 18,
  },
  stateBox: {
    minHeight: 120,
    display: 'grid',
    placeItems: 'center',
    alignContent: 'center',
    gap: 8,
  },
  stateDescription: {
    color: UI_COLORS.textMuted,
    fontSize: 14,
  },
  retryButton: {
    minHeight: 40,
    padding: '0 16px',
    borderRadius: 10,
    border: `1px solid ${UI_COLORS.primary}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.primary,
    fontSize: 14,
    fontWeight: 800,
    cursor: 'pointer',
  },
};
