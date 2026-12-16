import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import turfBbox from '@turf/bbox';
import MapFilterPanel from '../../components/MapFilterPanel';
import ConfirmDialog from '../../components/ConfirmDialog';
import WebGisMap from '../../components/WebGisMap';
import useAsyncData from '../../hooks/useAsyncData';
import { UI_COLORS } from '../../constants/statusColors';
import {
  isRealtimeReportEventRelevant,
  normalizeRealtimeReportEvent,
  ROADGIS_REPORT_EVENT,
} from '../../utils/realtimeEvents';
import {
  DEFAULT_GIS_CENTER,
  createRoadRestriction,
  deleteRoadRestriction,
  fetchAdminReportsGis,
  fetchProvinceBoundaryGis,
  fetchWardBoundariesGis,
  fetchReportClustersGis,
  fetchRoadRestrictions,
  getMapErrorMessage,
  updateRoadRestriction,
  updateRoadRestrictionStatus,
} from '../../services/mapAdminService';
import AdministrativeFilterBar from '../../components/gis/AdministrativeFilterBar';
import MapReportListOverlay from '../../components/gis/MapReportListOverlay';
import RoadRestrictionModal from '../../components/gis/RoadRestrictionModal';
import RoadRestrictionsOverlay from '../../components/gis/RoadRestrictionsOverlay';
import { computeRestrictionBounds } from '../../components/gis/RoadRestrictionsLayer';
import MapToolbar from '../../components/gis/MapToolbar';
import { useAuth } from '../../hooks/useAuth';
import useRoadRestrictionPicker from '../../hooks/useRoadRestrictionPicker';
import { getRestrictionStatusMeta } from '../../utils/restrictionSchedule';
import {
  DISTRICT_CENTERS,
  PROVINCE_CENTERS,
  PROVINCE_BOUNDARIES_FALLBACK,
  DEFAULT_FILTERS,
  SELECTED_REPORT_FOCUS_ZOOM,
  MAP_REALTIME_REFRESH_DEBOUNCE_MS,
  zoomToBounds,
  normalizeBounds,
  areBoundsEffectivelyEqual,
} from '../../constants/mapConstants';

export default function DamageMapPage() {
  const navigate = useNavigate();
  const { managedProvince, managedDistrict, isProvinceOfficer } = useAuth();
  const [filters, setFilters] = useState(DEFAULT_FILTERS);
  const [adminFilters, setAdminFilters] = useState(() => ({
    province: managedProvince || '',
    district: managedDistrict || '',
    ward: '',
    roadName: '',
  }));
  const [provinceBoundaryGeoJson, setProvinceBoundaryGeoJson] = useState(null);
  const [wardBoundariesGeoJson, setWardBoundariesGeoJson] = useState(null);
  const [showWardBoundaries, setShowWardBoundaries] = useState(false);
  const [selectedReport, setSelectedReport] = useState(null);
  const [explicitFocusTarget, setExplicitFocusTarget] = useState(null);
  const [fitResultsNonce, setFitResultsNonce] = useState(() => (managedProvince ? 0 : 1));
  const [fitBoundsRequest, setFitBoundsRequest] = useState(null);
  const [isReportListOpen, setIsReportListOpen] = useState(false);

  // Tuyến đường hạn chế lưu thông (Road restrictions & Start/End Selection)
  const [roadRestrictions, setRoadRestrictions] = useState([]);
  const [selectedRestrictionId, setSelectedRestrictionId] = useState(null);
  const [isRestrictionsOverlayOpen, setIsRestrictionsOverlayOpen] = useState(false);
  const [loadingRestrictions, setLoadingRestrictions] = useState(false);
  const [restrictionNotice, setRestrictionNotice] = useState(null);
  const [restrictionNowMs, setRestrictionNowMs] = useState(() => Date.now());
  const restrictionPicker = useRoadRestrictionPicker();

  useEffect(() => {
    const timer = window.setInterval(() => setRestrictionNowMs(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const [layoutMode, setLayoutMode] = useState(() => {
    if (typeof window === 'undefined') {
      return 'desktop';
    }

    if (window.innerWidth <= 768) {
      return 'mobile';
    }

    if (window.innerWidth <= 1180) {
      return 'tablet';
    }

    return 'desktop';
  });
  const [isMapPanelOpen, setIsMapPanelOpen] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const refreshTimerRef = useRef(null);
  const lastHandledRealtimeEventIdRef = useRef('');
  const isSoftRefreshingRef = useRef(false);
  const [queryBounds, setQueryBounds] = useState(
    zoomToBounds(
      {
        latitude: DEFAULT_GIS_CENTER.latitude,
        longitude: DEFAULT_GIS_CENTER.longitude,
      },
      DEFAULT_GIS_CENTER.zoom,
    ),
  );

  const handleDistrictSelect = useCallback((districtName) => {
    if (!districtName) {
      return;
    }

    const center = DISTRICT_CENTERS[districtName];
    if (center) {
      const step = 0.025;
      setFitBoundsRequest({
        bounds: {
          southWest: {
            lat: center.latitude - step,
            lng: center.longitude - step,
          },
          northEast: {
            lat: center.latitude + step,
            lng: center.longitude + step,
          },
        },
        nonce: Date.now(),
      });
    }
  }, []);

  const activeProvinceForBoundary = managedProvince || adminFilters.province || '';

  const handleFitProvinceBoundary = useCallback((targetProvince, boundaryData) => {
    let computedBbox = boundaryData?.bbox || PROVINCE_CENTERS[targetProvince]?.bbox || PROVINCE_BOUNDARIES_FALLBACK[targetProvince]?.bbox;
    if (!computedBbox && boundaryData?.features?.length) {
      try {
        computedBbox = turfBbox(boundaryData);
      } catch {
        computedBbox = null;
      }
    }
    const normalized = normalizeBounds(computedBbox);
    if (normalized) {
      setFitBoundsRequest({
        bounds: normalized,
        nonce: Date.now(),
      });
    }
  }, []);

  useEffect(() => {
    if (managedProvince && adminFilters.province !== managedProvince) {
      setAdminFilters((current) => ({
        ...current,
        province: managedProvince,
      }));
    }
  }, [managedProvince, adminFilters.province]);

  useEffect(() => {
    if (!activeProvinceForBoundary) {
      setProvinceBoundaryGeoJson(null);
      return undefined;
    }

    let isCancelled = false;
    const fallback = PROVINCE_BOUNDARIES_FALLBACK[activeProvinceForBoundary] || null;
    if (fallback) {
      setProvinceBoundaryGeoJson(fallback);
    }

    fetchProvinceBoundaryGis(activeProvinceForBoundary)
      .then((res) => {
        if (!isCancelled && res && Array.isArray(res.features) && res.features.length > 0) {
          setProvinceBoundaryGeoJson(res);
          if (!adminFilters.district && !adminFilters.ward && !adminFilters.roadName) {
            handleFitProvinceBoundary(activeProvinceForBoundary, res);
          }
        }
      })
      .catch(() => {
        if (!isCancelled && fallback) {
          setProvinceBoundaryGeoJson(fallback);
        }
      });

    if (fallback && !adminFilters.district && !adminFilters.ward && !adminFilters.roadName) {
      handleFitProvinceBoundary(activeProvinceForBoundary, fallback);
    }

    return () => {
      isCancelled = true;
    };
  }, [
    activeProvinceForBoundary,
    adminFilters.district,
    adminFilters.ward,
    adminFilters.roadName,
    handleFitProvinceBoundary,
  ]);

  useEffect(() => {
    const shouldFetchWards =
      Boolean(activeProvinceForBoundary) &&
      Boolean(provinceBoundaryGeoJson?.wards_available) &&
      (showWardBoundaries || Boolean(adminFilters.ward));

    if (!shouldFetchWards) {
      if (!activeProvinceForBoundary || !provinceBoundaryGeoJson?.wards_available) {
        setWardBoundariesGeoJson(null);
      }
      return undefined;
    }

    let isCancelled = false;
    fetchWardBoundariesGis(activeProvinceForBoundary)
      .then((res) => {
        if (!isCancelled && res && Array.isArray(res.features)) {
          setWardBoundariesGeoJson(res);
        }
      })
      .catch(() => {
        if (!isCancelled) {
          setWardBoundariesGeoJson(null);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [activeProvinceForBoundary, provinceBoundaryGeoJson?.wards_available, showWardBoundaries, adminFilters.ward]);

  useEffect(() => {
    if (managedDistrict && adminFilters.district !== managedDistrict) {
      setAdminFilters((current) => ({
        ...current,
        district: managedDistrict,
      }));
    }
  }, [managedDistrict, adminFilters.district]);

  useEffect(() => {
    if (managedDistrict && DISTRICT_CENTERS[managedDistrict]) {
      handleDistrictSelect(managedDistrict);
    }
  }, [managedDistrict, handleDistrictSelect]);

  const queryState = useMemo(
    () => ({
      status: filters.status,
      damageType: filters.damageType,
      periodDays: filters.periodDays,
      province: adminFilters.province,
      district: adminFilters.district,
      ward: adminFilters.ward,
      roadName: adminFilters.roadName,
      limit: 1500,
    }),
    [filters, adminFilters],
  );

  const { data, isLoading, isRefreshing, error, isError, reload } = useAsyncData(async () => {
    try {
      return await fetchAdminReportsGis(queryState);
    } catch (requestError) {
      throw new Error(getMapErrorMessage(requestError));
    }
  }, [
    queryState.status,
    queryState.damageType,
    queryState.periodDays,
    queryState.province,
    queryState.district,
    queryState.ward,
    queryState.roadName,
  ]);

  const isRepairedStatus = useCallback((status) => {
    const s = String(status || '').trim().toLowerCase();
    return s === 'repaired' || s === 'resolved' || s === 'done';
  }, []);

  const mapItems = useMemo(() => {
    const rawItems = Array.isArray(data?.items) ? data.items : [];
    return rawItems.filter((item) => !isRepairedStatus(item?.status));
  }, [data?.items, isRepairedStatus]);
  const [useServerDBSCAN, setUseServerDBSCAN] = useState(false);
  const [serverClusters, setServerClusters] = useState(null);
  const [dbscanRefreshNonce, setDbscanRefreshNonce] = useState(0);
  const [showDamageMarkers, setShowDamageMarkers] = useState(true);
  const [showRoadRestrictions, setShowRoadRestrictions] = useState(true);
  const restrictionsReqSeqRef = useRef(0);

  const visibleServerClusters = useMemo(() => {
    if (!Array.isArray(serverClusters)) {
      return null;
    }
    return serverClusters
      .map((cluster) => {
        if (Array.isArray(cluster?.noise_points)) {
          const activeNoise = cluster.noise_points.filter((np) => !isRepairedStatus(np?.status));
          if (activeNoise.length === 0) return null;
          return { ...cluster, count: activeNoise.length, noise_points: activeNoise };
        }
        if (Array.isArray(cluster?.items)) {
          const activeItems = cluster.items.filter((it) => !isRepairedStatus(it?.status));
          if (activeItems.length === 0) return null;
          return { ...cluster, count: activeItems.length, items: activeItems };
        }
        return cluster;
      })
      .filter(Boolean);
  }, [serverClusters, isRepairedStatus]);

  useEffect(() => {
    if (!useServerDBSCAN || !showDamageMarkers) {
      setServerClusters(null);
      return;
    }

    let isCancelled = false;
    async function loadClusters() {
      try {
        const clusters = await fetchReportClustersGis({
          eps: 0.003,
          minPoints: 2,
          status: filters.status,
          damageType: filters.damageType,
          periodDays: filters.periodDays,
          province: adminFilters.province,
          district: adminFilters.district,
          ward: adminFilters.ward,
          roadName: adminFilters.roadName,
        });
        if (!isCancelled) {
          setServerClusters(clusters);
        }
      } catch (err) {
        if (!isCancelled) {
          setServerClusters(null);
          setUseServerDBSCAN(false);
          setRestrictionNotice({
            type: 'error',
            message: getMapErrorMessage(err) || 'Không thể tải cụm điểm DBSCAN, đã chuyển về gom cụm cục bộ.',
          });
        }
      }
    }

    loadClusters();
    return () => {
      isCancelled = true;
    };
  }, [
    useServerDBSCAN,
    showDamageMarkers,
    dbscanRefreshNonce,
    filters.status,
    filters.damageType,
    filters.periodDays,
    adminFilters.province,
    adminFilters.district,
    adminFilters.ward,
    adminFilters.roadName,
  ]);

  // Tải danh sách các đoạn tuyến đường hạn chế lưu thông
  const loadRoadRestrictions = useCallback(async () => {
    const seq = ++restrictionsReqSeqRef.current;
    try {
      setLoadingRestrictions(true);
      const res = await fetchRoadRestrictions({
        province: adminFilters.province || managedProvince || undefined,
      });
      if (seq !== restrictionsReqSeqRef.current) return;
      setRoadRestrictions(res.items || []);
    } catch (e) {
      if (seq !== restrictionsReqSeqRef.current) return;
      console.error('Failed to load road restrictions:', e);
    } finally {
      if (seq === restrictionsReqSeqRef.current) {
        setLoadingRestrictions(false);
      }
    }
  }, [adminFilters.province, managedProvince]);

  useEffect(() => {
    void loadRoadRestrictions();
  }, [loadRoadRestrictions]);

  // Các thao tác chọn điểm và thiết lập hạn chế đường
  const handleStartCreateRestriction = useCallback(() => {
    setShowRoadRestrictions(true);
    restrictionPicker.startNewSelection();
    setIsRestrictionsOverlayOpen(false);
  }, [restrictionPicker]);

  const handleCancelRoadSelection = useCallback(() => {
    restrictionPicker.resetPicker();
  }, [restrictionPicker]);

  const handleSaveRestriction = useCallback(async (payload) => {
    if (payload.id) {
      const { id, ...updateBody } = payload;
      await updateRoadRestriction(id, updateBody);
    } else {
      await createRoadRestriction(payload);
    }
    await loadRoadRestrictions();
    restrictionPicker.resetPicker();
  }, [loadRoadRestrictions, restrictionPicker]);

  const handleToggleRestrictionStatus = useCallback(async (id, nextStatus) => {
    try {
      setRestrictionNotice(null);
      const updated = await updateRoadRestrictionStatus(id, nextStatus);
      setRoadRestrictions((prev) =>
        prev.map((r) => (r.id === id ? updated || { ...r, is_active: nextStatus } : r))
      );
    } catch (e) {
      const message = getMapErrorMessage(e);
      setRestrictionNotice({ type: 'error', message });
      if (e?.status === 422 && nextStatus) {
        const target = roadRestrictions.find((r) => r.id === id);
        if (target) {
          setIsRestrictionsOverlayOpen(false);
          restrictionPicker.startEditing(target);
        }
      }
    }
  }, [roadRestrictions, restrictionPicker]);

  const [pendingDeleteRestrictionId, setPendingDeleteRestrictionId] = useState(null);
  const [isDeletingRestriction, setIsDeletingRestriction] = useState(false);

  const handleDeleteRestriction = useCallback((id) => {
    setPendingDeleteRestrictionId(id);
  }, []);

  const handleConfirmDeleteRestriction = useCallback(async () => {
    if (!pendingDeleteRestrictionId || isDeletingRestriction) return;
    const id = pendingDeleteRestrictionId;
    setIsDeletingRestriction(true);
    try {
      setRestrictionNotice(null);
      await deleteRoadRestriction(id);
      setRoadRestrictions((prev) => prev.filter((r) => r.id !== id));
      if (selectedRestrictionId === id) {
        setSelectedRestrictionId(null);
      }
      setPendingDeleteRestrictionId(null);
    } catch (e) {
      setRestrictionNotice({ type: 'error', message: getMapErrorMessage(e) });
    } finally {
      setIsDeletingRestriction(false);
    }
  }, [pendingDeleteRestrictionId, isDeletingRestriction, selectedRestrictionId]);

  const handleSelectRestrictionOnMap = useCallback((item) => {
    if (!item) return;
    setShowRoadRestrictions(true);
    setSelectedRestrictionId(item.id);
    const bounds = computeRestrictionBounds(item);
    if (!bounds) return;
    const [[minLat, minLng], [maxLat, maxLng]] = bounds;
    const pad = 0.004;

    setFitBoundsRequest({
      bounds: {
        southWest: { lat: minLat - pad, lng: minLng - pad },
        northEast: { lat: maxLat + pad, lng: maxLng + pad },
      },
      nonce: Date.now(),
    });
  }, []);

  const selectedReportDetail = useMemo(() => {
    if (!selectedReport?.id) {
      return null;
    }

    return mapItems.find((item) => item.id === selectedReport.id) || null;
  }, [mapItems, selectedReport]);

  const activeSelectedReport = selectedReportDetail || selectedReport || null;
  const viewportSummary = useMemo(() => {
    const rawTotal = Number.isFinite(data?.total) ? data.total : 0;
    const rawRepaired = Number.isFinite(data?.repairedCount) ? data.repairedCount : 0;
    const pendingCount = Number.isFinite(data?.pendingCount) ? data.pendingCount : 0;
    const processingCount = Number.isFinite(data?.processingCount) ? data.processingCount : 0;
    const unrepairedTotal = Math.max(rawTotal - rawRepaired, mapItems.length);
    const newCount = mapItems.filter((item) => String(item?.status || '').trim().toLowerCase() === 'new').length;
    return {
      total: unrepairedTotal,
      pending: pendingCount,
      processing: processingCount,
      newCount,
      topDamageLabel: data?.topDamageLabel || 'Chưa xác định',
    };
  }, [data, mapItems]);
  const resultBounds = useMemo(() => normalizeBounds(data?.bbox), [data?.bbox]);
  const canFitResults = Boolean(resultBounds && viewportSummary.total > 0);
  const isCompactMapLayout = layoutMode === 'mobile' || layoutMode === 'tablet';

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.status) count++;
    if (filters.damageType) count++;
    if (filters.periodDays) count++;
    if (adminFilters.province && adminFilters.province !== (managedProvince || '')) count++;
    if (adminFilters.district && adminFilters.district !== (managedDistrict || '')) count++;
    if (adminFilters.ward) count++;
    if (adminFilters.roadName?.trim()) count++;
    return count;
  }, [filters, adminFilters, managedProvince, managedDistrict]);
  const hasActiveFilters = activeFilterCount > 0;

  useEffect(() => {
    if (selectedReport && !selectedReportDetail) {
      setSelectedReport(null);
      setExplicitFocusTarget(null);
    }
  }, [selectedReport, selectedReportDetail]);

  // Tự động zoom và định vị bao quát kết quả khi người dùng lọc địa giới hoặc tìm tên đường
  const lastAutoFitSignatureRef = useRef('');
  useEffect(() => {
    const hasAdminFilter = Boolean(
      (adminFilters.province && adminFilters.province !== (managedProvince || '')) ||
      adminFilters.district ||
      adminFilters.ward ||
      adminFilters.roadName
    );

    if (!hasAdminFilter) {
      return;
    }

    const filterKey = `${adminFilters.province || ''}:${adminFilters.district || ''}:${adminFilters.ward || ''}:${adminFilters.roadName || ''}`;

    if (mapItems.length > 0 && resultBounds) {
      const signature = `${filterKey}:${mapItems.length}:${data?.bbox?.join(',')}`;
      if (lastAutoFitSignatureRef.current !== signature) {
        lastAutoFitSignatureRef.current = signature;
        if (mapItems.length === 1) {
          const single = mapItems[0];
          const sLat = Number(single?.latitude);
          const sLng = Number(single?.longitude);
          setSelectedReport(single);
          if (Number.isFinite(sLat) && Number.isFinite(sLng)) {
            setFitBoundsRequest({
              bounds: {
                southWest: { lat: sLat - 0.003, lng: sLng - 0.003 },
                northEast: { lat: sLat + 0.003, lng: sLng + 0.003 },
              },
              nonce: Date.now(),
            });
          }
        } else {
          setFitBoundsRequest({
            bounds: resultBounds,
            nonce: Date.now(),
          });
        }
      }
    } else if (data?.items && mapItems.length === 0 && adminFilters.district) {
      const center = DISTRICT_CENTERS[adminFilters.district];
      if (center) {
        const step = 0.025;
        const districtSig = `empty-district:${adminFilters.district}`;
        if (lastAutoFitSignatureRef.current !== districtSig) {
          lastAutoFitSignatureRef.current = districtSig;
          setFitBoundsRequest({
            bounds: {
              southWest: { lat: center.latitude - step, lng: center.longitude - step },
              northEast: { lat: center.latitude + step, lng: center.longitude + step },
            },
            nonce: Date.now(),
          });
        }
      }
    }
  }, [adminFilters, data, mapItems, resultBounds, managedProvince]);

  const handleResetAllFilters = useCallback(() => {
    setFilters(DEFAULT_FILTERS);
    setAdminFilters({
      province: managedProvince || '',
      district: managedDistrict || '',
      ward: '',
      roadName: '',
    });
    setShowDamageMarkers(true);
    setShowRoadRestrictions(true);
    setSelectedReport(null);
    if (managedProvince) {
      handleFitProvinceBoundary(managedProvince, provinceBoundaryGeoJson);
    } else {
      setFitBoundsRequest({
        bounds: zoomToBounds(
          { latitude: DEFAULT_GIS_CENTER.latitude, longitude: DEFAULT_GIS_CENTER.longitude },
          DEFAULT_GIS_CENTER.zoom,
        ),
        nonce: Date.now(),
      });
    }
    setFitResultsNonce((value) => value + 1);
  }, [managedProvince, managedDistrict, handleFitProvinceBoundary, provinceBoundaryGeoJson]);

  const handleResetAdminFilters = useCallback(() => {
    setAdminFilters({
      province: managedProvince || '',
      district: managedDistrict || '',
      ward: '',
      roadName: '',
    });
    setSelectedReport(null);
    if (managedProvince) {
      handleFitProvinceBoundary(managedProvince, provinceBoundaryGeoJson);
    } else {
      setFitBoundsRequest({
        bounds: zoomToBounds(
          { latitude: DEFAULT_GIS_CENTER.latitude, longitude: DEFAULT_GIS_CENTER.longitude },
          DEFAULT_GIS_CENTER.zoom,
        ),
        nonce: Date.now(),
      });
    }
  }, [managedProvince, managedDistrict, handleFitProvinceBoundary, provinceBoundaryGeoJson]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const syncResponsiveMode = () => {
      if (window.innerWidth <= 768) {
        setLayoutMode('mobile');
        return;
      }

      if (window.innerWidth <= 1180) {
        setLayoutMode('tablet');
        return;
      }

      setLayoutMode('desktop');
    };

    syncResponsiveMode();
    window.addEventListener('resize', syncResponsiveMode);

    return () => {
      window.removeEventListener('resize', syncResponsiveMode);
    };
  }, []);

  useEffect(() => {
    if (!isCompactMapLayout) {
      setIsMapPanelOpen(false);
    }
  }, [isCompactMapLayout]);

  useEffect(() => {
    if (!isCompactMapLayout) {
      setIsReportListOpen(false);
    }
  }, [isCompactMapLayout]);

  useEffect(() => {
    if (fitResultsNonce <= 0) {
      return;
    }

    if (!resultBounds) {
      setFitBoundsRequest(null);
      setFitResultsNonce(0);
      return;
    }

    setFitBoundsRequest({ bounds: resultBounds, nonce: Date.now() });
    setFitResultsNonce(0);
  }, [fitResultsNonce, resultBounds]);

  const focusReportOnMap = useCallback((report) => {
    const lat = Number(report?.latitude);
    const lng = Number(report?.longitude);
    if (!report?.id || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return;
    }

    setShowDamageMarkers(true);
    const nextReport = { ...report, latitude: lat, longitude: lng };
    setSelectedReport(nextReport);
    setExplicitFocusTarget({ ...nextReport, minZoom: SELECTED_REPORT_FOCUS_ZOOM, nonce: Date.now() });
  }, []);

  const handleViewportChange = useCallback(
    (nextViewport) => {
      if (areBoundsEffectivelyEqual(nextViewport?.bounds, queryBounds)) {
        return;
      }

      setQueryBounds(nextViewport.bounds);
    },
    [queryBounds],
  );

  const handleSelectPoint = useCallback((point) => {
    setSelectedReport(point);
  }, []);

  const handleOpenDetail = useCallback(
    (reportId) => {
      if (!reportId) {
        return;
      }

      navigate(`/reports/${reportId}`);
    },
    [navigate],
  );

  const scheduleSoftRefresh = useCallback(
    () => {
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current);
      }

      refreshTimerRef.current = window.setTimeout(async () => {
        if (isSoftRefreshingRef.current) {
          return;
        }

        isSoftRefreshingRef.current = true;

        try {
          await Promise.all([
            reload('refresh'),
            loadRoadRestrictions(),
          ]);
          if (useServerDBSCAN) {
            setDbscanRefreshNonce((n) => n + 1);
          }
        } finally {
          isSoftRefreshingRef.current = false;
        }
      }, MAP_REALTIME_REFRESH_DEBOUNCE_MS);
    },
    [reload, loadRoadRestrictions, useServerDBSCAN],
  );

  useEffect(
    () => () => {
      if (refreshTimerRef.current) {
        window.clearTimeout(refreshTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }

    const handleRealtimeEvent = (browserEvent) => {
      const nextEvent = normalizeRealtimeReportEvent(browserEvent?.detail);

      if (!nextEvent || !isRealtimeReportEventRelevant(nextEvent.eventType)) {
        return;
      }

      if (lastHandledRealtimeEventIdRef.current === nextEvent.eventId) {
        return;
      }

      lastHandledRealtimeEventIdRef.current = nextEvent.eventId;

      if (activeSelectedReport?.id && nextEvent.reportId && activeSelectedReport.id === nextEvent.reportId) {
        setSelectedReport((current) =>
          current?.id === nextEvent.reportId
            ? {
                ...current,
                status: nextEvent.status ?? current.status,
                corrected_damage_type: nextEvent.correctedDamageType ?? current.corrected_damage_type,
                ai_status: nextEvent.aiStatus ?? current.ai_status,
                updated_at: nextEvent.updatedAt ?? current.updated_at,
              }
            : current,
        );
      }

      scheduleSoftRefresh();
    };

    window.addEventListener(ROADGIS_REPORT_EVENT, handleRealtimeEvent);

    return () => {
      window.removeEventListener(ROADGIS_REPORT_EVENT, handleRealtimeEvent);
    };
  }, [activeSelectedReport?.id, scheduleSoftRefresh]);

  const latestSidebarFitContextRef = useRef(null);
  latestSidebarFitContextRef.current = {
    selectedReport,
    district: adminFilters.district,
    ward: adminFilters.ward,
    roadName: adminFilters.roadName,
    canFitResults,
    resultBounds,
    activeProvinceForBoundary,
    provinceBoundaryGeoJson,
    handleFitProvinceBoundary,
  };

  const prevSidebarLayoutKeyRef = useRef(`${isSidebarOpen}:${isCompactMapLayout}`);
  useEffect(() => {
    const nextLayoutKey = `${isSidebarOpen}:${isCompactMapLayout}`;
    if (prevSidebarLayoutKeyRef.current === nextLayoutKey) {
      return undefined;
    }
    prevSidebarLayoutKeyRef.current = nextLayoutKey;

    const timerId = window.setTimeout(() => {
      const ctx = latestSidebarFitContextRef.current;
      if (!ctx || ctx.selectedReport) {
        return;
      }

      const hasGranularAdminFilter = Boolean(
        ctx.district || ctx.ward || ctx.roadName?.trim(),
      );
      if (hasGranularAdminFilter && ctx.canFitResults && ctx.resultBounds) {
        setFitBoundsRequest({ bounds: ctx.resultBounds, nonce: Date.now() });
      } else if (ctx.activeProvinceForBoundary && ctx.provinceBoundaryGeoJson) {
        ctx.handleFitProvinceBoundary(ctx.activeProvinceForBoundary, ctx.provinceBoundaryGeoJson);
      } else if (ctx.canFitResults && ctx.resultBounds) {
        setFitBoundsRequest({ bounds: ctx.resultBounds, nonce: Date.now() });
      }
    }, 80);

    return () => window.clearTimeout(timerId);
  }, [isSidebarOpen, isCompactMapLayout]);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (restrictionPicker.isModalOpen || pendingDeleteRestrictionId) {
          return;
        }
        if (restrictionPicker.isPickingActive) {
          handleCancelRoadSelection();
        } else if (isRestrictionsOverlayOpen) {
          setIsRestrictionsOverlayOpen(false);
        } else if (selectedReport) {
          setSelectedReport(null);
          setExplicitFocusTarget(null);
        } else if (isReportListOpen) {
          setIsReportListOpen(false);
        } else if (isMapPanelOpen) {
          setIsMapPanelOpen(false);
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    isMapPanelOpen,
    isReportListOpen,
    selectedReport,
    pendingDeleteRestrictionId,
    restrictionPicker.isPickingActive,
    restrictionPicker.isModalOpen,
    isRestrictionsOverlayOpen,
    handleCancelRoadSelection,
  ]);

  return (
    <section style={styles.page}>
      <div className="road-map-top-controls" style={styles.mapTopControls}>
        <div className="road-map-admin-filter-slot" style={styles.adminFilterSlot}>
          <AdministrativeFilterBar
            filters={adminFilters}
            values={adminFilters}
            onChange={setAdminFilters}
            onDistrictSelect={handleDistrictSelect}
            fixedProvince={managedProvince}
            fixedDistrict={managedDistrict}
            totalResults={mapItems.length}
            isLoadingResults={isLoading || isRefreshing}
            onReset={handleResetAdminFilters}
            isCompact={isCompactMapLayout}
            compactToolbar={!isCompactMapLayout}
            hideResetButton
          />
        </div>
        <div className="road-map-toolbar-slot" style={styles.toolbarSlot}>
          <MapToolbar
            onToggleReportList={() => {
              setIsReportListOpen((value) => !value);
              setIsRestrictionsOverlayOpen(false);
              setIsMapPanelOpen(false);
            }}
            isReportListOpen={isReportListOpen}
            onToggleRestrictionOverlay={() => {
              setIsRestrictionsOverlayOpen((value) => !value);
              setIsReportListOpen(false);
              setIsMapPanelOpen(false);
            }}
            isRestrictionsOverlayOpen={isRestrictionsOverlayOpen}
            restrictionsCount={roadRestrictions.filter((r) => getRestrictionStatusMeta(r, restrictionNowMs).isEffective).length}
            onFitAll={() => {
              if (canFitResults) {
                setFitBoundsRequest({ bounds: resultBounds, nonce: Date.now() });
              }
            }}
            canFitResults={canFitResults}
            useServerDBSCAN={useServerDBSCAN}
            onToggleDBSCAN={() => {
              setUseServerDBSCAN((v) => {
                if (!v) setShowDamageMarkers(true);
                return !v;
              });
            }}
            onRefresh={scheduleSoftRefresh}
            onToggleMapPanel={() => {
              if (isCompactMapLayout) {
                setIsMapPanelOpen((value) => !value);
                setIsReportListOpen(false);
                setIsRestrictionsOverlayOpen(false);
              } else {
                setIsSidebarOpen((value) => !value);
              }
            }}
            isPanelActive={isCompactMapLayout ? isMapPanelOpen : isSidebarOpen}
            isCompact={isCompactMapLayout}
            hasActiveFilters={hasActiveFilters}
            activeFilterCount={activeFilterCount}
            onResetAllFilters={handleResetAllFilters}
          />
        </div>
      </div>

      <div style={styles.mapStage}>
        <div style={styles.mapViewportWrap}>
          <WebGisMap
            items={mapItems}
            showDamageMarkers={showDamageMarkers}
            serverClusters={useServerDBSCAN ? visibleServerClusters : null}
            provinceBoundary={provinceBoundaryGeoJson}
            wardBoundaries={wardBoundariesGeoJson}
            showWardBoundaries={showWardBoundaries}
            onToggleWardBoundaries={() => setShowWardBoundaries((v) => !v)}
            activeWardFilter={adminFilters.ward}
            managedProvince={managedProvince}
            onFitProvinceBoundary={() => {
              if (activeProvinceForBoundary) {
                handleFitProvinceBoundary(activeProvinceForBoundary, provinceBoundaryGeoJson);
              }
            }}
            initialLoading={isLoading}
            refreshing={isRefreshing}
            error={isError ? error : ''}
            center={DEFAULT_GIS_CENTER}
            zoom={DEFAULT_GIS_CENTER.zoom}
            selectedReportId={showDamageMarkers ? (activeSelectedReport?.id ?? null) : null}
            fitBoundsTarget={fitBoundsRequest}
            focusTarget={showDamageMarkers ? explicitFocusTarget : null}
            selectedReport={showDamageMarkers ? activeSelectedReport : null}
            onViewportChange={handleViewportChange}
            onSelectPoint={handleSelectPoint}
            onOpenDetail={handleOpenDetail}
            onCloseDetail={() => {
              setSelectedReport(null);
              setExplicitFocusTarget(null);
            }}
            roadRestrictions={showRoadRestrictions ? roadRestrictions : []}
            selectedRestrictionId={selectedRestrictionId}
            isSelectingRoad={restrictionPicker.isPickingActive}
            startPoint={restrictionPicker.isPickingActive ? restrictionPicker.startPoint : null}
            endPoint={restrictionPicker.isPickingActive ? restrictionPicker.endPoint : null}
            routePreview={restrictionPicker.isPickingActive ? restrictionPicker.routePreview : null}
            isPreviewLoading={restrictionPicker.isSnapping || restrictionPicker.isPreviewLoading}
            snapHint={restrictionPicker.snapHint}
            onRoadPointSelected={restrictionPicker.handleMapClickPoint}
            onUpdateStartPoint={restrictionPicker.updateStartPoint}
            onUpdateEndPoint={restrictionPicker.updateEndPoint}
            onConfirmRoadSelection={restrictionPicker.openModalForSelection}
            onRestartRoadSelection={restrictionPicker.startNewSelection}
            onCancelRoadSelection={handleCancelRoadSelection}
            onSelectRestriction={handleSelectRestrictionOnMap}
            onEditRestriction={(restr) => restrictionPicker.startEditing(restr)}
            onToggleRestrictionStatus={handleToggleRestrictionStatus}
            onDeleteRestriction={handleDeleteRestriction}
            layoutTrigger={`${isSidebarOpen}:${isCompactMapLayout}:${isMapPanelOpen}`}
          />

          <div style={styles.mapHudOverlay}>
            {restrictionNotice ? (
              <div
                style={{
                  pointerEvents: 'auto',
                  alignSelf: 'center',
                  maxWidth: 560,
                  backgroundColor: '#FEF2F2',
                  color: '#991B1B',
                  border: '1px solid #FECACA',
                  borderRadius: 12,
                  padding: '8px 14px',
                  fontSize: 13,
                  fontWeight: 600,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.14)',
                }}
              >
                <span>{restrictionNotice.message}</span>
                <button
                  type="button"
                  onClick={() => setRestrictionNotice(null)}
                  style={{
                    border: 'none',
                    background: 'transparent',
                    color: '#991B1B',
                    cursor: 'pointer',
                    fontWeight: 800,
                    fontSize: 14,
                    padding: '0 4px',
                  }}
                  aria-label="Đóng thông báo"
                >
                  ×
                </button>
              </div>
            ) : null}
            <div style={styles.mapOverlayBody}>
              <MapReportListOverlay
                isOpen={isReportListOpen}
                onClose={() => setIsReportListOpen(false)}
                totalCount={viewportSummary.total}
                mapItems={mapItems}
                activeSelectedReport={activeSelectedReport}
                onFocusReport={focusReportOnMap}
              />

              <RoadRestrictionsOverlay
                isOpen={isRestrictionsOverlayOpen}
                onClose={() => setIsRestrictionsOverlayOpen(false)}
                restrictions={roadRestrictions}
                loading={loadingRestrictions}
                nowMs={restrictionNowMs}
                onSelectRestriction={handleSelectRestrictionOnMap}
                onEditRestriction={(restr) => {
                  setIsRestrictionsOverlayOpen(false);
                  restrictionPicker.startEditing(restr);
                }}
                onToggleStatus={handleToggleRestrictionStatus}
                onDeleteRestriction={handleDeleteRestriction}
                onStartCreateRestriction={handleStartCreateRestriction}
              />
            </div>
          </div>

          <RoadRestrictionModal
            isOpen={restrictionPicker.isModalOpen}
            onClose={restrictionPicker.closeModal}
            startPoint={restrictionPicker.startPoint}
            endPoint={restrictionPicker.endPoint}
            routePreview={restrictionPicker.routePreview}
            editingRestriction={restrictionPicker.editingRestriction}
            defaultProvince={managedProvince || adminFilters.province || 'TP. Hồ Chí Minh'}
            isProvinceOfficer={isProvinceOfficer}
            onSave={handleSaveRestriction}
          />

          <ConfirmDialog
            isOpen={Boolean(pendingDeleteRestrictionId)}
            title="Xóa đoạn đường hạn chế"
            message="Bạn có chắc chắn muốn xóa đoạn đường hạn chế này không? Hành động này không thể hoàn tác."
            confirmLabel="Xóa đoạn đường"
            tone="danger"
            isProcessing={isDeletingRestriction}
            onConfirm={handleConfirmDeleteRestriction}
            onCancel={() => setPendingDeleteRestrictionId(null)}
          />
        </div>

        {/* Mobile / Tablet Slide-in Modal Drawer */}
        {isCompactMapLayout && isMapPanelOpen ? (
          <div style={styles.modalOverlay} role="presentation">
            <button
              type="button"
              style={styles.modalBackdrop}
              onClick={() => setIsMapPanelOpen(false)}
              aria-label="Đóng bảng lọc bản đồ"
            />
            <div style={styles.modalDrawer}>
              <MapFilterPanel
                filters={filters}
                summary={viewportSummary}
                totalResults={mapItems.length}
                canFitResults={canFitResults}
                showDamageMarkers={showDamageMarkers}
                onToggleDamageMarkers={() => {
                  setShowDamageMarkers((prev) => {
                    if (prev) {
                      setSelectedReport(null);
                      setExplicitFocusTarget(null);
                    }
                    return !prev;
                  });
                }}
                showRoadRestrictions={showRoadRestrictions}
                onToggleRoadRestrictions={() => setShowRoadRestrictions((prev) => !prev)}
                isCompact
                layoutMode={layoutMode}
                onChange={setFilters}
                onStatusChange={(status) => setFilters((f) => ({ ...f, status }))}
                onDamageTypeChange={(damageType) => setFilters((f) => ({ ...f, damageType }))}
                onPeriodChange={(periodDays) => setFilters((f) => ({ ...f, periodDays }))}
                onReset={handleResetAllFilters}
                onFitResults={() => setFitResultsNonce((value) => value + 1)}
                onReload={scheduleSoftRefresh}
                onClose={() => setIsMapPanelOpen(false)}
              />
            </div>
          </div>
        ) : null}

        {/* Desktop Collapsible Sidebar */}
        {!isCompactMapLayout && isSidebarOpen ? (
          <aside className="road-admin-map-sidebar" style={styles.mapSidebar}>
            <MapFilterPanel
              filters={filters}
              summary={viewportSummary}
              totalResults={mapItems.length}
              canFitResults={canFitResults}
              showDamageMarkers={showDamageMarkers}
              onToggleDamageMarkers={() => {
                setShowDamageMarkers((prev) => {
                  if (prev) {
                    setSelectedReport(null);
                    setExplicitFocusTarget(null);
                  }
                  return !prev;
                });
              }}
              showRoadRestrictions={showRoadRestrictions}
              onToggleRoadRestrictions={() => setShowRoadRestrictions((prev) => !prev)}
              onChange={setFilters}
              onStatusChange={(status) => setFilters((f) => ({ ...f, status }))}
              onDamageTypeChange={(damageType) => setFilters((f) => ({ ...f, damageType }))}
              onPeriodChange={(periodDays) => setFilters((f) => ({ ...f, periodDays }))}
              onReset={handleResetAllFilters}
              onFitResults={() => setFitResultsNonce((value) => value + 1)}
              onReload={scheduleSoftRefresh}
              onClose={() => setIsSidebarOpen(false)}
            />
          </aside>
        ) : null}
      </div>
    </section>
  );
}

const styles = {
  page: {
    height: '100%',
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  mapStage: {
    display: 'flex',
    flex: 1,
    gap: 16,
    minHeight: 0,
    position: 'relative',
  },
  mapViewportWrap: {
    position: 'relative',
    display: 'flex',
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    height: '100%',
    borderRadius: 18,
    overflow: 'hidden',
  },
  mapHudOverlay: {
    position: 'absolute',
    inset: 10,
    zIndex: 650,
    pointerEvents: 'none',
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    minWidth: 0,
    minHeight: 0,
  },
  mapTopControls: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    flexShrink: 0,
    width: '100%',
    minWidth: 0,
  },
  mapOverlayBody: {
    position: 'relative',
    flex: 1,
    minHeight: 0,
    minWidth: 0,
    pointerEvents: 'none',
  },
  adminFilterSlot: {
    flex: '1 1 430px',
    minWidth: 0,
    maxWidth: '100%',
  },
  toolbarSlot: {
    flex: '0 0 auto',
    marginLeft: 'auto',
    maxWidth: '100%',
    display: 'flex',
    alignItems: 'center',
  },
  mapSidebar: {
    width: 320,
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    transition: 'all 0.2s ease',
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1050,
    display: 'flex',
    justifyContent: 'flex-end',
  },
  modalBackdrop: {
    position: 'absolute',
    inset: 0,
    border: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    backdropFilter: 'blur(3px)',
    cursor: 'pointer',
  },
  modalDrawer: {
    position: 'relative',
    zIndex: 1,
    width: 'min(90vw, 360px)',
    height: '100%',
    backgroundColor: '#FFFFFF',
    boxShadow: '-8px 0 32px rgba(15, 23, 42, 0.25)',
    display: 'flex',
    flexDirection: 'column',
  },
};
