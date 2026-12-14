import 'leaflet/dist/leaflet.css';
import turfBbox from '@turf/bbox';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MapContainer, TileLayer, ZoomControl, useMap, useMapEvents } from 'react-leaflet';
import { useSearchParams } from 'react-router-dom';
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiEdit2,
  FiEye,
  FiLock,
  FiMapPin,
  FiMaximize2,
  FiNavigation,
  FiPauseCircle,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiSlash,
  FiTrash2,
  FiX,
} from 'react-icons/fi';
import {
  ProvinceBoundaryBadge,
  ProvinceBoundaryLayers,
} from '../../components/gis/ProvinceBoundaryOverlay';
import ConfirmDialog from '../../components/ConfirmDialog';
import RoadRestrictionModal from '../../components/gis/RoadRestrictionModal';
import {
  RESTRICTION_SEVERITY_META,
  RESTRICTION_TYPE_META,
  RoadRestrictionsLayer,
  computeRestrictionBounds,
  formatDistanceMeters,
} from '../../components/gis/RoadRestrictionsLayer';
import { PROVINCE_BOUNDARIES_FALLBACK, PROVINCE_CENTERS } from '../../constants/mapConstants';
import { PROVINCE_OPTIONS } from '../../constants/userConstants';
import { useAuth } from '../../hooks/useAuth';
import useRoadRestrictionPicker from '../../hooks/useRoadRestrictionPicker';
import { getRestrictionScheduleStatus, getRestrictionStatusMeta } from '../../utils/restrictionSchedule';
import {
  DEFAULT_GIS_CENTER,
  createRoadRestriction,
  deleteRoadRestriction,
  fetchProvinceBoundaryGis,
  fetchRoadRestrictions,
  fetchWardBoundariesGis,
  getMapErrorMessage,
  updateRoadRestriction,
  updateRoadRestrictionStatus,
} from '../../services/mapAdminService';

function RestrictionMapBridge({
  mapRef,
  isPickingPoint,
  onPickPoint,
  fitTargetBounds,
}) {
  const map = useMap();

  useEffect(() => {
    mapRef.current = map;
    const timer = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
    return () => window.clearTimeout(timer);
  }, [map, mapRef]);

  useEffect(() => {
    const container = map.getContainer();
    if (!container) return undefined;
    container.style.cursor = isPickingPoint ? 'crosshair' : '';
    return () => {
      container.style.cursor = '';
    };
  }, [map, isPickingPoint]);

  useEffect(() => {
    if (
      Array.isArray(fitTargetBounds) &&
      fitTargetBounds.length === 2 &&
      Array.isArray(fitTargetBounds[0]) &&
      Array.isArray(fitTargetBounds[1]) &&
      fitTargetBounds.every((pair) => pair.length >= 2 && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1])))
    ) {
      map.fitBounds(fitTargetBounds, { padding: [36, 36], maxZoom: 16, animate: true });
    }
  }, [map, fitTargetBounds]);

  useMapEvents({
    click(e) {
      if (isPickingPoint && onPickPoint) {
        onPickPoint({ latitude: e.latlng.lat, longitude: e.latlng.lng });
      }
    },
  });

  return null;
}

export default function RestrictionsManagementPage() {
  const { isProvinceOfficer, managedProvince } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSelectedId = searchParams.get('restrictionId') || null;

  const [restrictions, setRestrictions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [feedbackMessage, setFeedbackMessage] = useState('');

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('all'); // 'all' | 'active' | 'inactive'
  const [typeFilter, setTypeFilter] = useState('all');
  const [provinceFilter, setProvinceFilter] = useState(() =>
    isProvinceOfficer && managedProvince ? managedProvince : ''
  );
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [fitBounds, setFitBounds] = useState(null);
  const [provinceBoundary, setProvinceBoundary] = useState(null);
  const [wardBoundaries, setWardBoundaries] = useState(null);
  const [showWardBoundaries, setShowWardBoundaries] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);

  const mapRef = useRef(null);
  const loadReqSeqRef = useRef(0);
  const lastAutoFittedProvinceRef = useRef('');
  const didFocusInitialItemRef = useRef(false);
  const picker = useRoadRestrictionPicker();

  useEffect(() => {
    if (isProvinceOfficer && managedProvince) {
      setProvinceFilter(managedProvince);
    }
  }, [isProvinceOfficer, managedProvince]);

  const loadRestrictions = useCallback(async () => {
    const seq = ++loadReqSeqRef.current;
    setLoading(true);
    setErrorMessage('');
    try {
      const effectiveProvince = isProvinceOfficer ? managedProvince : provinceFilter;
      const result = await fetchRoadRestrictions({
        province: effectiveProvince || undefined,
      });
      if (seq !== loadReqSeqRef.current) return;
      setRestrictions(result.items || []);
    } catch (err) {
      if (seq !== loadReqSeqRef.current) return;
      setErrorMessage(getMapErrorMessage(err));
    } finally {
      if (seq === loadReqSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isProvinceOfficer, managedProvince, provinceFilter]);

  useEffect(() => {
    loadRestrictions();
  }, [loadRestrictions]);

  const activeBoundaryProvince = isProvinceOfficer ? managedProvince : provinceFilter;

  const getBoundaryFitBox = useCallback((boundaryData, fallbackProvince) => {
    let computedBbox =
      boundaryData?.bbox ||
      (fallbackProvince ? PROVINCE_CENTERS[fallbackProvince]?.bbox : null) ||
      (fallbackProvince ? PROVINCE_BOUNDARIES_FALLBACK[fallbackProvince]?.bbox : null) ||
      null;
    if (!computedBbox && boundaryData?.features?.length) {
      try {
        computedBbox = turfBbox(boundaryData);
      } catch {
        computedBbox = null;
      }
    }
    if (Array.isArray(computedBbox) && computedBbox.length === 4) {
      const [minLng, minLat, maxLng, maxLat] = computedBbox;
      return [
        [minLat, minLng],
        [maxLat, maxLng],
      ];
    }
    return null;
  }, []);

  const handleFitProvinceBoundary = useCallback(
    (boundaryData = provinceBoundary) => {
      const box = getBoundaryFitBox(boundaryData, activeBoundaryProvince);
      if (box) {
        setFitBounds(box);
      }
    },
    [provinceBoundary, activeBoundaryProvince, getBoundaryFitBox],
  );

  useEffect(() => {
    let active = true;
    setShowWardBoundaries(false);
    setWardBoundaries(null);

    if (!activeBoundaryProvince) {
      setProvinceBoundary(null);
      lastAutoFittedProvinceRef.current = '';
      return undefined;
    }

    const fallback = PROVINCE_BOUNDARIES_FALLBACK[activeBoundaryProvince] || null;
    if (fallback) {
      setProvinceBoundary(fallback);
    }

    (async () => {
      try {
        const res = await fetchProvinceBoundaryGis(activeBoundaryProvince);
        if (!active) return;
        const resolved =
          res && Array.isArray(res.features) && res.features.length > 0 ? res : fallback;
        setProvinceBoundary(resolved);
        if (
          resolved &&
          !didFocusInitialItemRef.current &&
          lastAutoFittedProvinceRef.current !== `${activeBoundaryProvince}:full`
        ) {
          const box = getBoundaryFitBox(resolved, activeBoundaryProvince);
          if (box) {
            setFitBounds(box);
            lastAutoFittedProvinceRef.current = `${activeBoundaryProvince}:full`;
          }
        }
      } catch {
        if (!active) return;
        setProvinceBoundary(fallback);
        if (
          fallback &&
          !didFocusInitialItemRef.current &&
          lastAutoFittedProvinceRef.current !== `${activeBoundaryProvince}:fallback`
        ) {
          const box = getBoundaryFitBox(fallback, activeBoundaryProvince);
          if (box) {
            setFitBounds(box);
            lastAutoFittedProvinceRef.current = `${activeBoundaryProvince}:fallback`;
          }
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [activeBoundaryProvince, getBoundaryFitBox]);

  useEffect(() => {
    let active = true;
    if (!activeBoundaryProvince || !provinceBoundary?.wards_available || !showWardBoundaries) {
      setWardBoundaries(null);
      return undefined;
    }
    (async () => {
      try {
        const res = await fetchWardBoundariesGis(activeBoundaryProvince);
        if (active && res && Array.isArray(res.features) && res.features.length > 0) {
          setWardBoundaries(res);
        }
      } catch {
        if (active) setWardBoundaries(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [activeBoundaryProvince, provinceBoundary?.wards_available, showWardBoundaries]);

  const filteredRestrictions = useMemo(() => {
    return restrictions.filter((item) => {
      const scheduleStatus = getRestrictionScheduleStatus(item, nowMs);
      if (statusFilter === 'active' && scheduleStatus !== 'active') return false;
      if (statusFilter === 'scheduled' && scheduleStatus !== 'scheduled') return false;
      if (statusFilter === 'expired' && scheduleStatus !== 'expired') return false;
      if (statusFilter === 'inactive' && scheduleStatus !== 'inactive' && scheduleStatus !== 'expired') return false;
      if (typeFilter !== 'all' && item.restriction_type !== typeFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        const hay = [
          item.road_name,
          item.province,
          item.district,
          item.ward,
          item.reason,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [restrictions, statusFilter, typeFilter, searchTerm, nowMs]);

  const stats = useMemo(() => {
    const total = restrictions.length;
    const activeItems = restrictions.filter((r) => getRestrictionScheduleStatus(r, nowMs) === 'active');
    const scheduledCount = restrictions.filter((r) => getRestrictionScheduleStatus(r, nowMs) === 'scheduled').length;
    const expiredCount = restrictions.filter((r) => getRestrictionScheduleStatus(r, nowMs) === 'expired').length;
    const manualInactiveCount = restrictions.filter((r) => getRestrictionScheduleStatus(r, nowMs) === 'inactive').length;
    const activeCount = activeItems.length;
    const inactiveCount = manualInactiveCount + expiredCount;
    const activeDistanceMeters = activeItems.reduce(
      (sum, item) => sum + (Number(item.route_distance_meters) || 0),
      0
    );
    return {
      total,
      activeCount,
      scheduledCount,
      expiredCount,
      manualInactiveCount,
      inactiveCount,
      activeDistanceMeters,
    };
  }, [restrictions, nowMs]);

  const focusOnRestriction = useCallback((restr) => {
    if (!restr) return;
    setSelectedId(restr.id);
    const bounds = computeRestrictionBounds(restr);
    if (bounds) {
      setFitBounds(bounds);
    }
  }, []);

  const computeMultiRestrictionEnvelope = useCallback((items) => {
    const allPts = (Array.isArray(items) ? items : [])
      .map(computeRestrictionBounds)
      .filter(Boolean)
      .flat();
    if (!allPts.length) return null;
    let minLat = allPts[0][0];
    let maxLat = allPts[0][0];
    let minLng = allPts[0][1];
    let maxLng = allPts[0][1];
    for (const [lat, lng] of allPts) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
    }
    return [
      [minLat, minLng],
      [maxLat, maxLng],
    ];
  }, []);

  // Auto-focus when ?restrictionId=... is present or fit to restrictions when no boundary is active
  useEffect(() => {
    if (loading) return;
    if (initialSelectedId && restrictions.length > 0 && !didFocusInitialItemRef.current) {
      const target = restrictions.find((r) => r.id === initialSelectedId);
      if (target) {
        didFocusInitialItemRef.current = true;
        focusOnRestriction(target);
        return;
      }
    }
    if (!activeBoundaryProvince && !didFocusInitialItemRef.current && restrictions.length > 0) {
      const envelope = computeMultiRestrictionEnvelope(restrictions);
      if (envelope) {
        didFocusInitialItemRef.current = true;
        setFitBounds(envelope);
      }
    }
  }, [loading, initialSelectedId, restrictions, activeBoundaryProvince, focusOnRestriction, computeMultiRestrictionEnvelope]);

  const handleFitOverview = useCallback(() => {
    if (filteredRestrictions.length > 0) {
      const envelope = computeMultiRestrictionEnvelope(filteredRestrictions);
      if (envelope) {
        setFitBounds(envelope);
        return;
      }
    }
    if (provinceBoundary) {
      try {
        const [minLng, minLat, maxLng, maxLat] = turfBbox(provinceBoundary);
        setFitBounds([
          [minLat, minLng],
          [maxLat, maxLng],
        ]);
        return;
      } catch {
        // ignore
      }
    }
    const provCenter = activeBoundaryProvince ? PROVINCE_CENTERS[activeBoundaryProvince] : null;
    if (provCenter?.bbox) {
      setFitBounds([
        [provCenter.bbox[1], provCenter.bbox[0]],
        [provCenter.bbox[3], provCenter.bbox[2]],
      ]);
    }
  }, [filteredRestrictions, provinceBoundary, activeBoundaryProvince]);

  const handleSaveRestriction = async (payload) => {
    setFeedbackMessage('');
    if (payload.id) {
      const { id, ...updateBody } = payload;
      const updated = await updateRoadRestriction(id, updateBody);
      picker.resetPicker();
      await loadRestrictions();
      if (updated) {
        focusOnRestriction(updated);
      }
      setFeedbackMessage(`Đã cập nhật đoạn đường hạn chế "${payload.road_name}".`);
    } else {
      const created = await createRoadRestriction(payload);
      picker.resetPicker();
      await loadRestrictions();
      if (created) {
        focusOnRestriction(created);
      }
      setFeedbackMessage(`Đã thêm đoạn đường hạn chế "${payload.road_name}".`);
    }
  };

  const handleToggleStatus = async (restrictionId, nextStatus) => {
    try {
      const updated = await updateRoadRestrictionStatus(restrictionId, nextStatus);
      setRestrictions((prev) =>
        prev.map((item) =>
          item.id === restrictionId
            ? updated || { ...item, is_active: nextStatus }
            : item
        )
      );
      setFeedbackMessage(
        nextStatus ? 'Đã kích hoạt lại đoạn đường hạn chế.' : 'Đã tạm dừng áp dụng đoạn đường hạn chế.'
      );
    } catch (err) {
      setErrorMessage(getMapErrorMessage(err));
    }
  };

  const [pendingDeleteRestrictionId, setPendingDeleteRestrictionId] = useState(null);
  const [isDeletingRestriction, setIsDeletingRestriction] = useState(false);

  const handleDeleteRestriction = (restrictionId) => {
    setPendingDeleteRestrictionId(restrictionId);
  };

  const handleConfirmDeleteRestriction = async () => {
    if (!pendingDeleteRestrictionId || isDeletingRestriction) return;
    const restrictionId = pendingDeleteRestrictionId;
    setIsDeletingRestriction(true);
    try {
      await deleteRoadRestriction(restrictionId);
      setRestrictions((prev) => prev.filter((item) => item.id !== restrictionId));
      if (selectedId === restrictionId) {
        setSelectedId(null);
        if (searchParams.has('restrictionId')) {
          setSearchParams({});
        }
      }
      setPendingDeleteRestrictionId(null);
      setFeedbackMessage('Đã xóa đoạn đường hạn chế.');
    } catch (err) {
      setErrorMessage(getMapErrorMessage(err));
    } finally {
      setIsDeletingRestriction(false);
    }
  };

  const initialCenter = useMemo(() => {
    const prov = activeBoundaryProvince ? PROVINCE_CENTERS[activeBoundaryProvince] : null;
    return prov
      ? [prov.latitude, prov.longitude]
      : [DEFAULT_GIS_CENTER.latitude, DEFAULT_GIS_CENTER.longitude];
  }, [activeBoundaryProvince]);

  return (
    <div style={styles.page}>
      {/* Page Header */}
      <div style={styles.headerRow}>
        <div>
          <div style={styles.titleLine}>
            <div style={styles.titleIcon}>
              <FiSlash size={20} color="#DC2626" />
            </div>
            <h1 style={styles.title}>Quản lý danh sách hạn chế lưu thông</h1>
            {isProvinceOfficer && managedProvince ? (
              <span style={styles.scopeBadge}>
                <FiLock size={12} />
                <span>Phạm vi: {managedProvince}</span>
              </span>
            ) : null}
          </div>
          <p style={styles.subtitle}>
            Chọn điểm đầu (A) và điểm cuối (B) trực tiếp trên bản đồ để tự động khít tim đường, tô viền lộ trình phù hợp nhất và quản lý danh sách hạn chế.
          </p>
        </div>

        <div style={styles.headerActions}>
          <button
            type="button"
            onClick={loadRestrictions}
            style={styles.refreshBtn}
            disabled={loading}
          >
            <FiRefreshCw size={15} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setFeedbackMessage('');
              picker.startNewSelection();
            }}
            style={styles.createBtn}
          >
            <FiPlus size={16} />
            <span>Chọn điểm A → B tạo hạn chế</span>
          </button>
        </div>
      </div>

      {/* Feedback / Error banners */}
      {errorMessage ? (
        <div style={styles.errorBanner}>
          <FiAlertTriangle size={16} />
          <span style={{ flex: 1 }}>{errorMessage}</span>
          <button type="button" onClick={() => setErrorMessage('')} style={styles.bannerClose}>
            <FiX size={15} />
          </button>
        </div>
      ) : null}
      {feedbackMessage ? (
        <div style={styles.successBanner}>
          <FiCheckCircle size={16} />
          <span style={{ flex: 1 }}>{feedbackMessage}</span>
          <button type="button" onClick={() => setFeedbackMessage('')} style={styles.bannerClose}>
            <FiX size={15} />
          </button>
        </div>
      ) : null}

      {/* KPI Summary Cards */}
      <div style={styles.kpiGrid}>
        <div style={styles.kpiCard}>
          <span style={styles.kpiLabel}>Tổng đoạn hạn chế</span>
          <strong style={styles.kpiValue}>{stats.total}</strong>
        </div>
        <div style={{ ...styles.kpiCard, borderColor: '#BBF7D0', backgroundColor: '#F0FDF4' }}>
          <span style={{ ...styles.kpiLabel, color: '#15803D' }}>Đang áp dụng</span>
          <strong style={{ ...styles.kpiValue, color: '#166534' }}>{stats.activeCount}</strong>
        </div>
        <div style={styles.kpiCard}>
          <span style={styles.kpiLabel}>Tạm dừng / Đã gỡ</span>
          <strong style={{ ...styles.kpiValue, color: '#475569' }}>{stats.inactiveCount}</strong>
        </div>
        <div style={{ ...styles.kpiCard, borderColor: '#BFDBFE', backgroundColor: '#EFF6FF' }}>
          <span style={{ ...styles.kpiLabel, color: '#1D4ED8' }}>Tổng chiều dài đang hạn chế</span>
          <strong style={{ ...styles.kpiValue, color: '#1E3A8A' }}>
            {stats.activeDistanceMeters > 0 ? formatDistanceMeters(stats.activeDistanceMeters) : '0 m'}
          </strong>
        </div>
      </div>

      {/* Filter Bar */}
      <div style={styles.filterBar}>
        <div style={styles.searchBox}>
          <FiSearch size={15} color="#64748B" />
          <input
            type="text"
            placeholder="Tìm theo tên đường, phường/xã, quận/huyện, lý do..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            style={styles.searchInput}
          />
          {searchTerm ? (
            <button type="button" onClick={() => setSearchTerm('')} style={styles.clearBtn}>
              <FiX size={13} />
            </button>
          ) : null}
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={styles.filterSelect}
        >
          <option value="all">Tất cả trạng thái ({stats.total})</option>
          <option value="active">Đang áp dụng ({stats.activeCount})</option>
          <option value="scheduled">Chờ áp dụng ({stats.scheduledCount})</option>
          <option value="expired">Đã hết hạn ({stats.expiredCount})</option>
          <option value="inactive">Tạm dừng / Ngừng áp dụng ({stats.inactiveCount})</option>
        </select>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          style={styles.filterSelect}
        >
          <option value="all">Mọi hình thức hạn chế</option>
          {Object.entries(RESTRICTION_TYPE_META).map(([key, meta]) => (
            <option key={key} value={key}>
              {meta.label}
            </option>
          ))}
        </select>

        {isProvinceOfficer ? (
          <div style={styles.lockedSelect} title="Khóa theo phạm vi tỉnh quản lý">
            <FiLock size={13} color="#1D4ED8" />
            <span>{managedProvince || 'TP. Hồ Chí Minh'}</span>
          </div>
        ) : (
          <select
            value={provinceFilter}
            onChange={(e) => setProvinceFilter(e.target.value)}
            style={styles.filterSelect}
          >
            <option value="">Toàn quốc (34 tỉnh/TP)</option>
            {PROVINCE_OPTIONS.map((prov) => (
              <option key={prov} value={prov}>
                {prov}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Main Split Workspace: List + Interactive Snapping Map */}
      <div style={styles.splitGrid}>
        {/* Left: List & Actions */}
        <div style={styles.listPanel}>
          <div style={styles.listHeader}>
            <span style={styles.listTitle}>
              Danh sách đoạn đường ({filteredRestrictions.length})
            </span>
            <span style={styles.listHint}>Nhấp vào tuyến để định vị & tô nổi trên bản đồ</span>
          </div>

          <div style={styles.listBody}>
            {loading ? (
              <div style={styles.emptyBox}>Đang tải danh sách đoạn đường hạn chế...</div>
            ) : filteredRestrictions.length === 0 ? (
              <div style={styles.emptyBox}>
                <FiMapPin size={28} color="#CBD5E1" />
                <div style={styles.emptyTitle}>Chưa có đoạn đường hạn chế nào phù hợp</div>
                <div style={styles.emptySub}>
                  Nhấn &ldquo;Chọn điểm A → B tạo hạn chế&rdquo; để nhấp chọn trực tiếp trên bản đồ bên cạnh.
                </div>
              </div>
            ) : (
              filteredRestrictions.map((item) => {
                const isSelected = selectedId === item.id;
                const sevMeta =
                  RESTRICTION_SEVERITY_META[item.severity] || RESTRICTION_SEVERITY_META.warning;
                const typeMeta = RESTRICTION_TYPE_META[item.restriction_type] || {
                  label: item.restriction_type,
                };
                const vertexCount = Array.isArray(item.coordinates) ? item.coordinates.length : 2;
                const statusMeta = getRestrictionStatusMeta(item, nowMs);

                return (
                  <div
                    key={item.id}
                    onClick={() => focusOnRestriction(item)}
                    style={{
                      ...styles.itemCard,
                      ...(isSelected ? styles.itemCardSelected : {}),
                    }}
                  >
                    <div style={styles.itemTop}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={styles.itemRoad}>{item.road_name}</div>
                        <div style={styles.itemLocation}>
                          {[item.ward, item.district, item.province].filter(Boolean).join(', ')}
                        </div>
                      </div>
                      <span
                        style={{
                          ...styles.statusPill,
                          backgroundColor: statusMeta.bg,
                          color: statusMeta.color,
                        }}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <div style={styles.metaRow}>
                      <span
                        style={{
                          ...styles.metaPill,
                          backgroundColor: '#FFF7ED',
                          color: sevMeta.color,
                          borderColor: '#FED7AA',
                        }}
                      >
                        {typeMeta.shortLabel || typeMeta.label}
                      </span>
                      <span style={styles.distancePill}>
                        <FiNavigation size={11} />
                        <span>{formatDistanceMeters(item.route_distance_meters)}</span>
                      </span>
                      <span style={styles.vertexPill}>{vertexCount} nút tuyến</span>
                    </div>

                    <p style={styles.itemReason}>{item.reason}</p>

                    <div style={styles.itemBottom} onClick={(e) => e.stopPropagation()}>
                      <span style={styles.dateInfo}>
                        {item.start_date
                          ? new Date(item.start_date).toLocaleDateString('vi-VN')
                          : '—'}
                        {item.end_date
                          ? ` → ${new Date(item.end_date).toLocaleDateString('vi-VN')}`
                          : ''}
                      </span>

                      <div style={styles.rowActions}>
                        <button
                          type="button"
                          onClick={() => focusOnRestriction(item)}
                          style={styles.iconBtn}
                          title="Xem vị trí trên bản đồ"
                        >
                          <FiEye size={14} color="#2563EB" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            focusOnRestriction(item);
                            picker.startRerouteEditing(item);
                          }}
                          style={styles.iconBtn}
                          title="Chỉnh sửa điểm A / B trên bản đồ"
                        >
                          <FiMapPin size={14} color="#0D9488" />
                        </button>
                        <button
                          type="button"
                          onClick={() => picker.startEditing(item)}
                          style={styles.iconBtn}
                          title="Sửa thông tin đoạn đường"
                        >
                          <FiEdit2 size={14} color="#0F172A" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (statusMeta.status === 'expired') {
                              setFeedbackMessage('Tuyến đường đã tự tắt do hết hạn. Hãy gia hạn thời gian kết thúc để kích hoạt lại.');
                              picker.startEditing(item);
                            } else {
                              handleToggleStatus(item.id, !item.is_active);
                            }
                          }}
                          style={styles.iconBtn}
                          title={
                            statusMeta.status === 'expired'
                              ? 'Gia hạn thời gian để kích hoạt lại'
                              : item.is_active
                              ? 'Tạm dừng áp dụng'
                              : 'Kích hoạt lại'
                          }
                        >
                          {item.is_active ? (
                            <FiPauseCircle size={14} color="#D97706" />
                          ) : (
                            <FiCheckCircle size={14} color={statusMeta.status === 'expired' ? '#B45309' : '#16A34A'} />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteRestriction(item.id)}
                          style={styles.iconBtn}
                          title="Xóa đoạn đường"
                        >
                          <FiTrash2 size={14} color="#DC2626" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Interactive Snapping Map */}
        <div style={styles.mapPanel}>
          {/* Top Floating Interactive Picker Bar */}
          {picker.isPickingActive && (
            <div style={styles.pickerBanner}>
              <div style={styles.pickerHint}>
                <FiNavigation size={15} color="#1D4ED8" />
                <span>{picker.snapHint}</span>
              </div>
              <div style={styles.pickerBtns}>
                {picker.pickingStage === 'ready' && (
                  <button
                    type="button"
                    onClick={picker.openModalForSelection}
                    disabled={picker.isPreviewLoading}
                    style={styles.confirmRouteBtn}
                  >
                    <FiCheckCircle size={14} />
                    <span>Lưu đoạn đường này</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={picker.startNewSelection}
                  style={styles.rePickBtn}
                >
                  Chọn lại A-B
                </button>
                <button
                  type="button"
                  onClick={picker.resetPicker}
                  style={styles.cancelPickBtn}
                >
                  Hủy
                </button>
              </div>
            </div>
          )}

          {/* Fit Overview Button */}
          <button
            type="button"
            onClick={handleFitOverview}
            style={styles.fitOverviewBtn}
            title="Cân toàn bộ danh sách hạn chế"
          >
            <FiMaximize2 size={14} />
            <span>Cân toàn bộ</span>
          </button>

          <MapContainer
            center={initialCenter}
            zoom={12}
            style={styles.mapCanvas}
            zoomControl={false}
          >
            <ZoomControl position="bottomright" />
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <RestrictionMapBridge
              mapRef={mapRef}
              isPickingPoint={picker.pickingStage === 'start' || picker.pickingStage === 'end'}
              onPickPoint={picker.handleMapClickPoint}
              fitTargetBounds={fitBounds}
            />

            <ProvinceBoundaryLayers
              provinceBoundary={provinceBoundary}
              wardBoundaries={wardBoundaries}
              showWardBoundaries={showWardBoundaries}
              disableWardInteraction={picker.isPickingActive}
            />

            <RoadRestrictionsLayer
              roadRestrictions={filteredRestrictions}
              selectedRestrictionId={selectedId}
              onSelectRestriction={focusOnRestriction}
              onEditRestriction={(restr) => picker.startEditing(restr)}
              onToggleRestrictionStatus={handleToggleStatus}
              onDeleteRestriction={handleDeleteRestriction}
              startPoint={picker.isPickingActive ? picker.startPoint : null}
              endPoint={picker.isPickingActive ? picker.endPoint : null}
              routePreview={picker.isPickingActive ? picker.routePreview : null}
              isPreviewLoading={picker.isSnapping || picker.isPreviewLoading}
              onUpdateStartPoint={picker.isPickingActive ? picker.updateStartPoint : null}
              onUpdateEndPoint={picker.isPickingActive ? picker.updateEndPoint : null}
            />
          </MapContainer>

          {provinceBoundary && Array.isArray(provinceBoundary.features) && provinceBoundary.features.length > 0 ? (
            <div style={styles.bottomBoundaryWrap}>
              <ProvinceBoundaryBadge
                provinceBoundary={provinceBoundary}
                managedProvince={isProvinceOfficer ? managedProvince : null}
                showWardBoundaries={showWardBoundaries}
                onToggleWardBoundaries={() => setShowWardBoundaries((v) => !v)}
                onFitProvinceBoundary={() => handleFitProvinceBoundary(provinceBoundary)}
              />
            </div>
          ) : null}
        </div>
      </div>

      {/* Create / Edit Modal */}
      <RoadRestrictionModal
        isOpen={picker.isModalOpen}
        onClose={picker.closeModal}
        startPoint={picker.startPoint}
        endPoint={picker.endPoint}
        routePreview={picker.routePreview}
        editingRestriction={picker.editingRestriction}
        defaultProvince={isProvinceOfficer ? managedProvince : provinceFilter}
        isProvinceOfficer={isProvinceOfficer}
        onSave={handleSaveRestriction}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingDeleteRestrictionId)}
        title="Xóa đoạn đường hạn chế"
        message="Bạn có chắc chắn muốn xóa vĩnh viễn đoạn đường hạn chế này?"
        confirmLabel="Xóa vĩnh viễn"
        tone="danger"
        isProcessing={isDeletingRestriction}
        onConfirm={handleConfirmDeleteRestriction}
        onCancel={() => setPendingDeleteRestrictionId(null)}
      />
    </div>
  );
}

const styles = {
  page: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    paddingBottom: 24,
  },
  headerRow: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 16,
    flexWrap: 'wrap',
  },
  titleLine: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  titleIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    backgroundColor: '#FEE2E2',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    margin: 0,
    fontSize: 22,
    fontWeight: 800,
    color: '#0F172A',
  },
  scopeBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '4px 10px',
    borderRadius: 999,
    backgroundColor: '#EFF6FF',
    border: '1px solid #BFDBFE',
    color: '#1D4ED8',
    fontSize: 12,
    fontWeight: 700,
  },
  subtitle: {
    margin: '6px 0 0 0',
    fontSize: 13.5,
    color: '#475569',
    maxWidth: 820,
  },
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  refreshBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    padding: '9px 14px',
    borderRadius: 10,
    border: '1px solid #CBD5E1',
    backgroundColor: '#FFFFFF',
    color: '#334155',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
  },
  createBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 7,
    padding: '9px 16px',
    borderRadius: 10,
    border: 'none',
    backgroundColor: '#DC2626',
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.24)',
  },
  errorBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 14px',
    borderRadius: 10,
    backgroundColor: '#FEF2F2',
    border: '1px solid #FECACA',
    color: '#B91C1C',
    fontSize: 13,
    fontWeight: 600,
  },
  successBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 14px',
    borderRadius: 10,
    backgroundColor: '#F0FDF4',
    border: '1px solid #BBF7D0',
    color: '#15803D',
    fontSize: 13,
    fontWeight: 600,
  },
  bannerClose: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: 'inherit',
    padding: 4,
  },
  kpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
    gap: 12,
  },
  kpiCard: {
    backgroundColor: '#FFFFFF',
    border: '1px solid #E2E8F0',
    borderRadius: 14,
    padding: '14px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  kpiLabel: {
    fontSize: 12,
    fontWeight: 600,
    color: '#64748B',
  },
  kpiValue: {
    fontSize: 22,
    fontWeight: 800,
    color: '#0F172A',
  },
  filterBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    backgroundColor: '#FFFFFF',
    border: '1px solid #E2E8F0',
    borderRadius: 14,
    padding: '10px 12px',
  },
  searchBox: {
    flex: '1 1 260px',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    borderRadius: 10,
    border: '1px solid #E2E8F0',
    backgroundColor: '#F8FAFC',
  },
  searchInput: {
    flex: 1,
    border: 'none',
    background: 'transparent',
    outline: 'none',
    fontSize: 13,
    color: '#0F172A',
  },
  clearBtn: {
    background: 'none',
    border: 'none',
    color: '#64748B',
    cursor: 'pointer',
  },
  filterSelect: {
    padding: '8px 12px',
    borderRadius: 10,
    border: '1px solid #CBD5E1',
    backgroundColor: '#FFFFFF',
    fontSize: 13,
    fontWeight: 600,
    color: '#1E293B',
  },
  lockedSelect: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 12px',
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    border: '1px solid #BFDBFE',
    color: '#1E40AF',
    fontSize: 13,
    fontWeight: 700,
  },
  splitGrid: {
    display: 'grid',
    gridTemplateColumns: 'minmax(340px, 460px) 1fr',
    gap: 16,
    alignItems: 'stretch',
    minHeight: 590,
  },
  listPanel: {
    backgroundColor: '#FFFFFF',
    border: '1px solid #E2E8F0',
    borderRadius: 16,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    maxHeight: 640,
  },
  listHeader: {
    padding: '12px 16px',
    borderBottom: '1px solid #F1F5F9',
    display: 'flex',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: 8,
  },
  listTitle: {
    fontSize: 14,
    fontWeight: 800,
    color: '#0F172A',
  },
  listHint: {
    fontSize: 11.5,
    color: '#64748B',
  },
  listBody: {
    flex: 1,
    overflowY: 'auto',
    padding: 12,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  emptyBox: {
    padding: '44px 18px',
    textAlign: 'center',
    color: '#64748B',
    fontSize: 13,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 8,
  },
  emptyTitle: {
    fontWeight: 700,
    color: '#334155',
  },
  emptySub: {
    fontSize: 12,
    color: '#64748B',
    maxWidth: 300,
  },
  itemCard: {
    padding: 12,
    borderRadius: 12,
    border: '1.5px solid #E2E8F0',
    backgroundColor: '#FFFFFF',
    cursor: 'pointer',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    transition: 'all 0.15s ease',
  },
  itemCardSelected: {
    borderColor: '#2563EB',
    backgroundColor: '#EFF6FF',
    boxShadow: '0 4px 12px rgba(37, 99, 235, 0.12)',
  },
  itemTop: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemRoad: {
    fontSize: 14,
    fontWeight: 800,
    color: '#0F172A',
  },
  itemLocation: {
    fontSize: 11.5,
    color: '#64748B',
    marginTop: 2,
  },
  statusPill: {
    fontSize: 11,
    fontWeight: 700,
    padding: '3px 8px',
    borderRadius: 999,
    flexShrink: 0,
  },
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  metaPill: {
    fontSize: 11,
    fontWeight: 700,
    padding: '2px 8px',
    borderRadius: 6,
    border: '1px solid #FED7AA',
  },
  distancePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 11,
    fontWeight: 700,
    padding: '2px 8px',
    borderRadius: 6,
    backgroundColor: '#EFF6FF',
    color: '#1D4ED8',
  },
  vertexPill: {
    fontSize: 11,
    fontWeight: 600,
    color: '#64748B',
    padding: '2px 6px',
    borderRadius: 6,
    backgroundColor: '#F1F5F9',
  },
  itemReason: {
    margin: 0,
    fontSize: 12.5,
    color: '#475569',
    lineHeight: 1.4,
  },
  itemBottom: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    borderTop: '1px solid #F1F5F9',
    gap: 8,
  },
  dateInfo: {
    fontSize: 11,
    color: '#64748B',
  },
  rowActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  },
  iconBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    border: '1px solid #E2E8F0',
    backgroundColor: '#FFFFFF',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  mapPanel: {
    position: 'relative',
    borderRadius: 16,
    overflow: 'hidden',
    border: '1px solid #E2E8F0',
    minHeight: 590,
    height: 640,
    backgroundColor: '#E2E8F0',
  },
  mapCanvas: {
    width: '100%',
    height: '100%',
  },
  pickerBanner: {
    position: 'absolute',
    top: 12,
    left: 12,
    right: 118,
    zIndex: 900,
    backgroundColor: 'rgba(255, 255, 255, 0.96)',
    backdropFilter: 'blur(6px)',
    border: '1.5px solid #93C5FD',
    borderRadius: 12,
    padding: '10px 14px',
    boxShadow: '0 10px 25px rgba(15, 23, 42, 0.16)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  bottomBoundaryWrap: {
    position: 'absolute',
    bottom: 18,
    left: 16,
    right: 68,
    zIndex: 660,
    display: 'flex',
    alignItems: 'flex-end',
    pointerEvents: 'none',
  },
  pickerHint: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12.5,
    fontWeight: 700,
    color: '#1E3A8A',
    flex: '1 1 260px',
  },
  pickerBtns: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  confirmRouteBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 12px',
    borderRadius: 8,
    border: 'none',
    backgroundColor: '#16A34A',
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
  },
  rePickBtn: {
    padding: '7px 10px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    backgroundColor: '#FFFFFF',
    color: '#334155',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
  },
  cancelPickBtn: {
    padding: '7px 10px',
    borderRadius: 8,
    border: '1px solid #FECACA',
    backgroundColor: '#FEF2F2',
    color: '#B91C1C',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
  },
  fitOverviewBtn: {
    position: 'absolute',
    top: 12,
    right: 12,
    zIndex: 900,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 11px',
    borderRadius: 10,
    border: '1px solid #CBD5E1',
    backgroundColor: 'rgba(255,255,255,0.95)',
    color: '#0F172A',
    fontSize: 12,
    fontWeight: 700,
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.14)',
  },
};
