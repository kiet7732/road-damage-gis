import type { BottomTabScreenProps } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps } from '@react-navigation/native';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import * as Location from 'expo-location';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, damageTypeTheme, spacing } from '../../constants/theme';
import { getAsyncDataCache } from '../../hooks/useAsyncData';
import {
  fetchActiveRoadRestrictions,
  fetchUnrepairedReportMapPoints,
  getReportHistoryErrorMessage,
  type ReportMapData,
  type RoadRestrictionMapItem,
} from '../../services/reportService';
import {
  ensureLocationReady,
  getCachedUserLocation,
  isValidGpsCoordinates,
  setCachedUserLocation,
} from '../../services/locationService';
import type { BottomTabParamList, RootStackParamList } from '../../types/navigation';
import type { Report } from '../../types/roadDamage';
import RoadDamageMapView from './components/RoadDamageMapView';
import type { MapRegion, RoadDamageMapHandle } from './components/RoadDamageMapView.types';
import {
  DEFAULT_REGION,
  USER_REGION_DELTA,
  SELECTED_REPORT_REGION_DELTA,
  VIEWPORT_FETCH_DEBOUNCE_MS,
  MAP_LOAD_TIMEOUT_MS,
  LOCATION_LOAD_TIMEOUT_MS,
  MAP_VIEWPORT_LIMIT,
  regionToBoundingBox,
  isSameRegion,
  type StatusFilterValue,
  type DamageTypeFilterValue,
} from './constants/mapScreenConstants';
import MapTopFilterPanel from './components/MapTopFilterPanel';
import MapSelectedReportCard from './components/MapSelectedReportCard';
import MapStatusOverlays from './components/MapStatusOverlays';

type MapScreenProps = CompositeScreenProps<
  BottomTabScreenProps<BottomTabParamList, 'Map'>,
  NativeStackScreenProps<RootStackParamList>
>;

export default function MapScreen({ navigation }: MapScreenProps) {
  const initialCachedLocation = getCachedUserLocation();
  const initialRegion = initialCachedLocation
    ? {
        latitude: initialCachedLocation.latitude,
        longitude: initialCachedLocation.longitude,
        ...USER_REGION_DELTA,
      }
    : DEFAULT_REGION;
  const insets = useSafeAreaInsets();
  const mapRef = useRef<RoadDamageMapHandle | null>(null);
  const isMountedRef = useRef(true);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestReportRequestIdRef = useRef(0);
  const mapDataCacheRef = useRef<Map<string, { data: ReportMapData; timestamp: number }>>(new Map());
  const reportsRef = useRef<Report[]>([]);
  const hasHandledInitialFocusRef = useRef(false);
  const [activeRestrictions, setActiveRestrictions] = useState<RoadRestrictionMapItem[]>([]);

  const loadActiveRestrictions = useCallback(async () => {
    try {
      const items = await fetchActiveRoadRestrictions();
      if (isMountedRef.current) {
        setActiveRestrictions(items);
      }
    } catch {
      // Non-blocking map overlay fetch.
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void loadActiveRestrictions();
    }, [loadActiveRestrictions]),
  );
  const userLocationRef = useRef<{ latitude: number; longitude: number } | null>(initialCachedLocation);
  const currentRegionRef = useRef<MapRegion>(initialRegion);
  const [currentRegion, setCurrentRegion] = useState<MapRegion>(initialRegion);
  const [userLocation, setUserLocation] = useState<{ latitude: number; longitude: number } | null>(initialCachedLocation);
  const [reports, setReports] = useState<Report[]>([]);
  reportsRef.current = reports;
  const [mapData, setMapData] = useState<ReportMapData | null>(null);
  const [isLoadingLocation, setIsLoadingLocation] = useState(true);
  const [isLoadingReports, setIsLoadingReports] = useState(true);
  const [locationError, setLocationError] = useState('');
  const [reportsError, setReportsError] = useState('');
  const [selectedStatus, setSelectedStatus] = useState<StatusFilterValue>('all');
  const [selectedDamageType, setSelectedDamageType] = useState<DamageTypeFilterValue>('all');
  const [selectedReport, setSelectedReport] = useState<Report | null>(null);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [topPanelHeight, setTopPanelHeight] = useState(0);
  const bottomOverlayOffset = Math.max(116, insets.bottom + 104);
  const overlayTop = spacing.lg + topPanelHeight + spacing.sm;

  const hasActiveFilters = selectedStatus !== 'all' || selectedDamageType !== 'all';
  const topDamageLabel = useMemo(() => {
    if (!mapData?.topDamageType) {
      return null;
    }

    return mapData.topDamageLabel || damageTypeTheme[mapData.topDamageType]?.label || mapData.topDamageType;
  }, [mapData]);

  const getViewportCacheKey = useCallback(
    (region: MapRegion) => [
      region.latitude.toFixed(4),
      region.longitude.toFixed(4),
      region.latitudeDelta.toFixed(4),
      region.longitudeDelta.toFixed(4),
      selectedStatus,
      selectedDamageType,
    ].join('|'),
    [selectedDamageType, selectedStatus],
  );

  const withTimeout = useCallback(
    async <T,>(promise: Promise<T>, timeoutMs: number, timeoutMessage: string): Promise<T> => {
      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => {
          reject(new Error(timeoutMessage));
        }, timeoutMs);
      });

      try {
        return await Promise.race([promise, timeoutPromise]);
      } finally {
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
      }
    },
    [],
  );

  const loadReportsForRegion = useCallback(async (region: MapRegion, forceRefresh = false) => {
    const requestId = latestReportRequestIdRef.current + 1;
    latestReportRequestIdRef.current = requestId;
    const cacheKey = getViewportCacheKey(region);
    const cachedEntry = !forceRefresh ? mapDataCacheRef.current.get(cacheKey) : undefined;
    const isCacheFresh = cachedEntry && Date.now() - cachedEntry.timestamp < 30_000;

    setIsLoadingReports(true);
    setReportsError('');

    if (isCacheFresh && cachedEntry) {
      setMapData(cachedEntry.data);
      setReports(cachedEntry.data.reports);
      setIsLoadingReports(false);
      return;
    }

    try {
      let nextMapData = await withTimeout(
        fetchUnrepairedReportMapPoints({
          ...regionToBoundingBox(region),
          limit: MAP_VIEWPORT_LIMIT,
          status: selectedStatus,
          damageType: selectedDamageType,
        }),
        MAP_LOAD_TIMEOUT_MS,
        'Tải dữ liệu bản đồ quá lâu. Hãy thử lại.',
      );

      if (!isMountedRef.current || latestReportRequestIdRef.current !== requestId) {
        return;
      }

      if (mapDataCacheRef.current.size >= 30) {
        const oldestKey = mapDataCacheRef.current.keys().next().value;
        if (oldestKey !== undefined) {
          mapDataCacheRef.current.delete(oldestKey);
        }
      }
      mapDataCacheRef.current.set(cacheKey, { data: nextMapData, timestamp: Date.now() });
      setMapData(nextMapData);
      setReports(nextMapData.reports);
    } catch (error) {
      if (!isMountedRef.current || latestReportRequestIdRef.current !== requestId) {
        return;
      }

      const errorMessage = error instanceof Error ? error.message : getReportHistoryErrorMessage(error);
      setReportsError(errorMessage);
      if (reportsRef.current.length === 0) {
        setMapData(null);
        setReports([]);
      }
    } finally {
      if (isMountedRef.current && latestReportRequestIdRef.current === requestId) {
        setIsLoadingReports(false);
      }
    }
  }, [getViewportCacheKey, selectedDamageType, selectedStatus, withTimeout]);

  useEffect(() => {
    if (selectedReport == null) {
      return;
    }

    const stillExists = reports.some((report) => report.id === selectedReport.id);
    if (!stillExists) {
      setSelectedReport(null);
    }
  }, [reports, selectedReport]);

  const lastLocationLoadedAtRef = useRef<number>(0);
  const locationRequestIdRef = useRef<number>(0);
  const hasAnimatedToUserRef = useRef<boolean>(Boolean(initialCachedLocation));
  const hasUserPannedRef = useRef<boolean>(false);

  const loadCurrentLocation = useCallback(
    async (force = false) => {
      const now = Date.now();
      if (!force && lastLocationLoadedAtRef.current > 0 && now - lastLocationLoadedAtRef.current < 30_000) {
        return;
      }

      const requestId = ++locationRequestIdRef.current;
      setIsLoadingLocation(true);
      setLocationError('');

      let gotValidPositionThisRun = false;

      try {
        const readiness = await ensureLocationReady({
          requestPermission: true,
          promptAlert: force,
        });

        if (!isMountedRef.current || requestId !== locationRequestIdRef.current) {
          return;
        }

        if (!readiness.permissionGranted) {
          setLocationError('Ứng dụng cần quyền vị trí để hiển thị khu vực xung quanh bạn.');
          if (!userLocationRef.current && !isSameRegion(currentRegionRef.current, DEFAULT_REGION)) {
            currentRegionRef.current = DEFAULT_REGION;
            setCurrentRegion(DEFAULT_REGION);
          }
          return;
        }

        if (!readiness.servicesEnabled) {
          setLocationError('Thiết bị chưa bật định vị GPS. Vui lòng bật định vị rồi thử lại.');
          if (!userLocationRef.current && !isSameRegion(currentRegionRef.current, DEFAULT_REGION)) {
            currentRegionRef.current = DEFAULT_REGION;
            setCurrentRegion(DEFAULT_REGION);
          }
          return;
        }

        const lastKnownLocation = await Location.getLastKnownPositionAsync().catch(() => null);
        if (!isMountedRef.current || requestId !== locationRequestIdRef.current) {
          return;
        }
        const lastKnownAgeMs =
          typeof lastKnownLocation?.timestamp === 'number'
            ? Date.now() - lastKnownLocation.timestamp
            : Number.POSITIVE_INFINITY;

        if (
          lastKnownLocation?.coords &&
          isValidGpsCoordinates(lastKnownLocation.coords.latitude, lastKnownLocation.coords.longitude) &&
          lastKnownAgeMs >= -30_000 &&
          lastKnownAgeMs <= 120_000
        ) {
          gotValidPositionThisRun = true;
          const quickRegion: MapRegion = {
            latitude: lastKnownLocation.coords.latitude,
            longitude: lastKnownLocation.coords.longitude,
            ...USER_REGION_DELTA,
          };
          const quickUserLocation = {
            latitude: lastKnownLocation.coords.latitude,
            longitude: lastKnownLocation.coords.longitude,
          };

          userLocationRef.current = quickUserLocation;
          setUserLocation(quickUserLocation);
          setCachedUserLocation(quickUserLocation);

          if (force || (!hasAnimatedToUserRef.current && !hasUserPannedRef.current)) {
            hasAnimatedToUserRef.current = true;
            if (!isSameRegion(currentRegionRef.current, quickRegion)) {
              currentRegionRef.current = quickRegion;
              setCurrentRegion(quickRegion);
            }
            mapRef.current?.animateToRegion(quickRegion, 550);
          }
        }

        const location = await withTimeout(
          Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          }),
          LOCATION_LOAD_TIMEOUT_MS,
          'Không lấy được vị trí hiện tại. Hãy thử lại.',
        );

        if (!isMountedRef.current || requestId !== locationRequestIdRef.current) {
          return;
        }

        if (!isValidGpsCoordinates(location.coords.latitude, location.coords.longitude)) {
          throw new Error('Tọa độ GPS không hợp lệ.');
        }

        gotValidPositionThisRun = true;
        const nextRegion: MapRegion = {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
          ...USER_REGION_DELTA,
        };
        const nextUserLocation = {
          latitude: location.coords.latitude,
          longitude: location.coords.longitude,
        };

        userLocationRef.current = nextUserLocation;
        setUserLocation(nextUserLocation);
        setCachedUserLocation(nextUserLocation);
        lastLocationLoadedAtRef.current = Date.now();

        if (force || !hasAnimatedToUserRef.current || !hasUserPannedRef.current) {
          hasAnimatedToUserRef.current = true;
          if (!isSameRegion(currentRegionRef.current, nextRegion)) {
            currentRegionRef.current = nextRegion;
            setCurrentRegion(nextRegion);
          }
          mapRef.current?.animateToRegion(nextRegion, 650);
        }
      } catch {
        if (!isMountedRef.current || requestId !== locationRequestIdRef.current) {
          return;
        }

        if (!gotValidPositionThisRun && !userLocationRef.current) {
          setLocationError('Không lấy được vị trí hiện tại. Hãy bật định vị rồi thử lại.');
          if (!isSameRegion(currentRegionRef.current, DEFAULT_REGION)) {
            currentRegionRef.current = DEFAULT_REGION;
            setCurrentRegion(DEFAULT_REGION);
          }
        } else if (force && !gotValidPositionThisRun) {
          setLocationError('Không cập nhật được GPS mới. Đang hiển thị vị trí gần nhất.');
        }
      } finally {
        if (isMountedRef.current && requestId === locationRequestIdRef.current) {
          setIsLoadingLocation(false);
        }
      }
    },
    [withTimeout],
  );

  useEffect(() => {
    return () => {
      isMountedRef.current = false;
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      loadReportsForRegion(currentRegionRef.current);
    }, VIEWPORT_FETCH_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [currentRegion, loadReportsForRegion]);

  useFocusEffect(
    useCallback(() => {
      void loadCurrentLocation(false);
      if (hasHandledInitialFocusRef.current) {
        if (getAsyncDataCache('report_history', 60_000) === null) {
          mapDataCacheRef.current.clear();
          void loadReportsForRegion(currentRegionRef.current, true);
        }
      } else {
        hasHandledInitialFocusRef.current = true;
      }
    }, [loadCurrentLocation, loadReportsForRegion]),
  );

  const handleRegionChangeComplete = (region: MapRegion) => {
    if (isSameRegion(currentRegionRef.current, region)) {
      return;
    }

    currentRegionRef.current = region;
    setCurrentRegion(region);
  };

  const handleFocusCurrentLocation = () => {
    hasUserPannedRef.current = false;

    if (userLocationRef.current != null) {
      const focusRegion = {
        latitude: userLocationRef.current.latitude,
        longitude: userLocationRef.current.longitude,
        ...USER_REGION_DELTA,
      };
      currentRegionRef.current = focusRegion;
      setCurrentRegion(focusRegion);
      mapRef.current?.animateToRegion(focusRegion, 550);
    }

    void loadCurrentLocation(true);
  };

  const handleSelectReport = useCallback((report: Report) => {
    const focusRegion: MapRegion = {
      latitude: report.gps.latitude - SELECTED_REPORT_REGION_DELTA.latitudeDelta * 0.20,
      longitude: report.gps.longitude,
      ...SELECTED_REPORT_REGION_DELTA,
    };

    setSelectedReport(report);
    if (isFilterOpen) {
      setIsFilterOpen(false);
    }

    currentRegionRef.current = focusRegion;
    setCurrentRegion(focusRegion);
    mapRef.current?.animateToRegion(focusRegion, 450);
  }, [isFilterOpen]);

  return (
    <SafeAreaView edges={['top']} style={styles.safeArea}>
      <View style={styles.container}>
        <RoadDamageMapView
          ref={mapRef}
          reports={reports}
          restrictions={activeRestrictions}
          region={currentRegion}
          selectedReportId={selectedReport?.id ?? null}
          showsUserLocation={Boolean(userLocation)}
          userLocation={userLocation}
          onRegionChangeComplete={handleRegionChangeComplete}
          onSelectReport={handleSelectReport}
          onMapPanDrag={() => {
            hasUserPannedRef.current = true;
            if (isFilterOpen) {
              setIsFilterOpen(false);
            }
          }}
        />

        <MapTopFilterPanel
          isLoadingReports={isLoadingReports}
          reportsCount={reports.length}
          matchedTotal={mapData?.matchedTotal}
          topDamageLabel={topDamageLabel}
          reportsError={reportsError}
          isFilterOpen={isFilterOpen}
          setIsFilterOpen={setIsFilterOpen}
          onClearSelectedReport={() => {
            if (selectedReport) {
              setSelectedReport(null);
            }
          }}
          selectedStatus={selectedStatus}
          setSelectedStatus={setSelectedStatus}
          selectedDamageType={selectedDamageType}
          setSelectedDamageType={setSelectedDamageType}
          onLayout={(event) => {
            const nextHeight = Math.ceil(event.nativeEvent.layout.height);
            setTopPanelHeight((currentHeight) => (currentHeight === nextHeight ? currentHeight : nextHeight));
          }}
        />

        {selectedReport ? (
          <MapSelectedReportCard
            selectedReport={selectedReport}
            onClose={() => setSelectedReport(null)}
            onOpenDetail={(reportId) =>
              navigation.navigate('ReportDetailScreen', { reportId, accessScope: 'community' })
            }
            bottomOffset={bottomOverlayOffset}
          />
        ) : null}

        <MapStatusOverlays
          overlayTop={overlayTop}
          bottomOverlayOffset={bottomOverlayOffset}
          isLoadingReports={isLoadingReports}
          reportsError={reportsError}
          onRetryReports={() => loadReportsForRegion(currentRegionRef.current)}
          matchedTotal={mapData?.matchedTotal}
          reportsCount={reports.length}
          hasActiveFilters={hasActiveFilters}
          onClearFilters={() => {
            setSelectedStatus('all');
            setSelectedDamageType('all');
          }}
          locationError={locationError}
          isLoadingLocation={isLoadingLocation}
          hasSelectedReport={Boolean(selectedReport)}
          onFocusCurrentLocation={handleFocusCurrentLocation}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
});
