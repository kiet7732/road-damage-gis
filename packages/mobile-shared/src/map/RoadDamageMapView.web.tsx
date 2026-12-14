import 'leaflet/dist/leaflet.css';

import { Fragment, forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import L from 'leaflet';
import { CircleMarker, GeoJSON, MapContainer, Marker, Pane, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { StyleSheet, Text, View } from 'react-native';
import { colors, damageTypeTheme, radius, reportStatusTheme, spacing, UNKNOWN_DAMAGE_THEME } from '../theme';
import type {
  MapRegion,
  ProvinceBoundaryGeoJson,
  RoadDamageMapHandle,
  RoadDamageMarkerTone,
  RoadDamageMapViewProps,
} from './RoadDamageMapView.types';
import { buildProvinceMaskGeoJson, extractProvinceBounds } from './provinceBoundaryMask';

type LeafletMapInstance = L.Map;

const MIN_ZOOM = 5;
const MAX_ZOOM = 18;
const FALLBACK_ZOOM = 15;
const DETAIL_ZOOM = 16;

const hexToRgba = (hex: string, alpha: number) => {
  const cleaned = String(hex || '#2563EB').replace('#', '').trim();
  const full = cleaned.length === 3 ? cleaned.split('').map((c) => c + c).join('') : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(37, 99, 235, ${alpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

const projectToPixel = (lat: number, lng: number, zoom: number) => {
  const sinY = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.min(Math.max(sinY, -0.9999), 0.9999);
  const scale = 256 * Math.pow(2, zoom);
  return {
    x: ((lng + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale,
  };
};

const createWebClusterIcon = (count: number, primaryColor: string, hasSelected: boolean) => {
  const outerSize = count >= 50 ? 56 : count >= 10 ? 48 : 42;
  const innerSize = count >= 50 ? 40 : count >= 10 ? 34 : 30;
  const fontSize = count >= 50 ? 13 : count >= 10 ? 12 : 11;
  const label = count > 999 ? '999+' : String(count);
  const haloBg = hexToRgba(primaryColor, hasSelected ? 0.34 : 0.24);
  const haloBorder = hasSelected ? '2px solid #1D4ED8' : `1.5px solid ${hexToRgba(primaryColor, 0.38)}`;

  return L.divIcon({
    className: 'road-damage-map-cluster',
    html: `
      <div style="
        width: ${outerSize}px;
        height: ${outerSize}px;
        border-radius: 999px;
        background: ${haloBg};
        border: ${haloBorder};
        display: flex;
        align-items: center;
        justify-content: center;
        box-sizing: border-box;
      ">
        <div style="
          width: ${innerSize}px;
          height: ${innerSize}px;
          border-radius: 999px;
          background: ${primaryColor};
          border: 2.5px solid #ffffff;
          box-shadow: 0 5px 14px rgba(15, 23, 42, 0.28);
          display: flex;
          align-items: center;
          justify-content: center;
          color: #ffffff;
          font-size: ${fontSize}px;
          font-weight: 900;
          box-sizing: border-box;
        ">${label}</div>
      </div>
    `,
    iconSize: [outerSize, outerSize],
    iconAnchor: [outerSize / 2, outerSize / 2],
  });
};

const mapContainerStyle: CSSProperties = {
  width: '100%',
  height: '100%',
};

const popupButtonStyle: CSSProperties = {
  width: '100%',
  minHeight: 34,
  border: 'none',
  borderRadius: `${radius.sm}px`,
  backgroundColor: colors.primary,
  color: colors.surface,
  fontSize: '13px',
  fontWeight: 900,
  cursor: 'pointer',
};

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

const getZoomFromRegion = (region: MapRegion): number => {
  const normalizedDelta = Math.max(region.longitudeDelta, region.latitudeDelta, 0.0001);
  const zoom = Math.round(Math.log2(360 / normalizedDelta));
  return clamp(zoom, MIN_ZOOM, MAX_ZOOM);
};

const getRegionFromMap = (map: LeafletMapInstance): MapRegion => {
  const center = map.getCenter();
  const bounds = map.getBounds();

  return {
    latitude: center.lat,
    longitude: center.lng,
    latitudeDelta: Math.abs(bounds.getNorth() - bounds.getSouth()) || 0.01,
    longitudeDelta: Math.abs(bounds.getEast() - bounds.getWest()) || 0.01,
  };
};

const createMarkerIcon = (fillColor: string, accentColor = '#ffffff') =>
  L.divIcon({
    className: 'road-damage-map-marker',
    html: `
      <div style="
        width: 18px;
        height: 18px;
        border-radius: 999px;
        background: ${fillColor};
        border: 3px solid ${accentColor};
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.28);
      "></div>
    `,
    iconSize: [18, 18],
    iconAnchor: [9, 9],
    popupAnchor: [0, -12],
  });

const reporterIcon = createMarkerIcon(colors.primaryDark);

const resolveMarkerTone = (
  report: RoadDamageMapViewProps['reports'][number],
  getMarkerTone?: RoadDamageMapViewProps['getMarkerTone'],
): Required<RoadDamageMarkerTone> => {
  const statusTheme = reportStatusTheme[report.status] ?? reportStatusTheme.new;
  const customTone = getMarkerTone?.(report) ?? null;

  return {
    borderColor: customTone?.borderColor ?? statusTheme.color,
    accentColor: customTone?.accentColor ?? statusTheme.color,
    selectedBorderColor: customTone?.selectedBorderColor ?? colors.primaryDark,
    selectedAccentColor: customTone?.selectedAccentColor ?? colors.warning,
  };
};

function MapBridge({
  region,
  provinceBoundary,
  lockToProvinceBoundary,
  onRegionChangeComplete,
  onZoomChange,
  onMapReady,
}: {
  region: MapRegion;
  provinceBoundary?: ProvinceBoundaryGeoJson | null;
  lockToProvinceBoundary?: boolean;
  onRegionChangeComplete: (region: MapRegion) => void;
  onZoomChange: (zoom: number) => void;
  onMapReady: (map: LeafletMapInstance) => void;
}) {
  const map = useMap();
  const initializedRef = useRef(false);
  const fittedBoundaryRef = useRef(false);

  useEffect(() => {
    onMapReady(map);
    onZoomChange(map.getZoom());
  }, [map, onMapReady, onZoomChange]);

  useEffect(() => {
    const boundsArr = extractProvinceBounds(provinceBoundary);
    if (!boundsArr) {
      map.setMaxBounds(undefined as any);
      map.setMinZoom(MIN_ZOOM);
      fittedBoundaryRef.current = false;
      return;
    }

    const leafletBounds = L.latLngBounds(
      [boundsArr[1], boundsArr[0]],
      [boundsArr[3], boundsArr[2]],
    );

    if (lockToProvinceBoundary) {
      const paddedBounds = leafletBounds.pad(0.08);
      map.setMaxBounds(paddedBounds);
      map.options.maxBoundsViscosity = 0.9;
      const fitZoom = map.getBoundsZoom(paddedBounds, false);
      if (Number.isFinite(fitZoom)) {
        map.setMinZoom(Math.max(MIN_ZOOM, fitZoom - 1));
      }
    } else {
      map.setMaxBounds(undefined as any);
      map.setMinZoom(MIN_ZOOM);
    }

    if (!fittedBoundaryRef.current) {
      fittedBoundaryRef.current = true;
      map.fitBounds(leafletBounds.pad(0.05), { animate: false });
    }
  }, [map, provinceBoundary, lockToProvinceBoundary]);

  useEffect(() => {
    const nextZoom = getZoomFromRegion(region);
    const currentCenter = map.getCenter();
    const currentZoom = map.getZoom();

    const hasCenterChanged =
      Math.abs(currentCenter.lat - region.latitude) > 0.00001 ||
      Math.abs(currentCenter.lng - region.longitude) > 0.00001;

    if (!initializedRef.current) {
      map.setView([region.latitude, region.longitude], nextZoom, { animate: false });
      initializedRef.current = true;
      return;
    }

    if (hasCenterChanged || currentZoom !== nextZoom) {
      map.setView([region.latitude, region.longitude], nextZoom, { animate: true });
    }
  }, [map, region]);

  useMapEvents({
    moveend() {
      onZoomChange(map.getZoom());
      onRegionChangeComplete(getRegionFromMap(map));
    },
    zoomend() {
      onZoomChange(map.getZoom());
      onRegionChangeComplete(getRegionFromMap(map));
    },
  });

  return null;
}

const RoadDamageMapView = forwardRef<RoadDamageMapHandle, RoadDamageMapViewProps>(
  (
    {
      reports,
      restrictions = [],
      provinceBoundary = null,
      lockToProvinceBoundary = false,
      region,
      selectedReportId,
      showsUserLocation,
      userLocation,
      onRegionChangeComplete,
      onSelectReport,
      getMarkerTone,
      getPopupStatusLabel,
      popupActionLabel,
    },
    ref,
  ) => {
    const mapRef = useRef<LeafletMapInstance | null>(null);
    const [activeZoom, setActiveZoom] = useState<number>(() => getZoomFromRegion(region) || FALLBACK_ZOOM);

    useImperativeHandle(ref, () => ({
      animateToRegion: (nextRegion: MapRegion) => {
        if (mapRef.current) {
          mapRef.current.setView(
            [nextRegion.latitude, nextRegion.longitude],
            getZoomFromRegion(nextRegion),
            {
              animate: true,
              duration: 0.65,
            },
          );
        }
      },
    }));

    const svgBoundaryRenderer = useMemo(() => L.svg({ padding: 0.5 }), []);
    const provinceMaskGeoJson = useMemo(
      () => buildProvinceMaskGeoJson(provinceBoundary),
      [provinceBoundary],
    );

    const reportMarkers = useMemo(
      () =>
        reports
          .filter(
            (report) =>
              report &&
              Number.isFinite(report.gps?.latitude) &&
              Number.isFinite(report.gps?.longitude),
          )
          .map((report) => {
            const markerTone = resolveMarkerTone(report, getMarkerTone);
            const isSelected = selectedReportId === report.id;
            return {
              ...report,
              markerTone,
              icon: createMarkerIcon(
                (report.type ? damageTypeTheme[report.type]?.color : undefined) ?? UNKNOWN_DAMAGE_THEME.color,
                isSelected ? markerTone.selectedBorderColor : markerTone.borderColor,
              ),
            };
          }),
      [getMarkerTone, reports, selectedReportId],
    );

    const displayEntities = useMemo(() => {
      if (reportMarkers.length === 0) {
        return [] as Array<
          | {
              kind: 'point';
              report: (typeof reportMarkers)[number];
              lat: number;
              lng: number;
              originLat?: number;
              originLng?: number;
              isSpiderfied?: boolean;
            }
          | {
              kind: 'cluster';
              id: string;
              lat: number;
              lng: number;
              items: Array<(typeof reportMarkers)[number]>;
              primaryColor: string;
              hasSelected: boolean;
              bounds: [[number, number], [number, number]];
              isSpread: boolean;
            }
        >;
      }

      if (activeZoom >= DETAIL_ZOOM) {
        const buckets = new Map<string, Array<(typeof reportMarkers)[number]>>();
        for (const rm of reportMarkers) {
          const key = `${Math.round(rm.gps.latitude / 0.00005)}:${Math.round(rm.gps.longitude / 0.00005)}`;
          const group = buckets.get(key) || [];
          group.push(rm);
          buckets.set(key, group);
        }

        const expanded: Array<{
          kind: 'point';
          report: (typeof reportMarkers)[number];
          lat: number;
          lng: number;
          originLat?: number;
          originLng?: number;
          isSpiderfied?: boolean;
        }> = [];

        buckets.forEach((group) => {
          if (group.length === 1) {
            const single = group[0];
            expanded.push({
              kind: 'point',
              report: single,
              lat: single.gps.latitude,
              lng: single.gps.longitude,
            });
            return;
          }

          const originLat = group.reduce((sum, item) => sum + item.gps.latitude, 0) / group.length;
          const originLng = group.reduce((sum, item) => sum + item.gps.longitude, 0) / group.length;
          const lngScale = Math.max(0.35, Math.cos((originLat * Math.PI) / 180));

          group.forEach((item, idx) => {
            let ring = 0;
            let posInRing = idx;
            let cap = Math.min(group.length, 6);
            while (posInRing >= cap) {
              posInRing -= cap;
              ring += 1;
              cap = 6 + ring * 4;
            }
            const radiusDeg = 0.00006 * (ring + 1);
            const angleOffset = ring % 2 === 1 ? Math.PI / cap : 0;
            const angle = (posInRing * 2 * Math.PI) / cap + angleOffset;
            expanded.push({
              kind: 'point',
              report: item,
              lat: originLat + Math.sin(angle) * radiusDeg,
              lng: originLng + (Math.cos(angle) * radiusDeg) / lngScale,
              originLat,
              originLng,
              isSpiderfied: true,
            });
          });
        });

        return expanded;
      }

      const thresholdPx = activeZoom <= 10 ? 52 : activeZoom <= 13 ? 46 : 38;
      type RawCluster = {
        lat: number;
        lng: number;
        px: { x: number; y: number };
        items: Array<(typeof reportMarkers)[number]>;
      };
      let clusters: RawCluster[] = [];

      for (const rm of reportMarkers) {
        const px = projectToPixel(rm.gps.latitude, rm.gps.longitude, activeZoom);
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let i = 0; i < clusters.length; i += 1) {
          const dx = px.x - clusters[i].px.x;
          const dy = px.y - clusters[i].px.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist <= thresholdPx && dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        if (bestIdx >= 0) {
          const target = clusters[bestIdx];
          const n = target.items.length;
          target.lat = (target.lat * n + rm.gps.latitude) / (n + 1);
          target.lng = (target.lng * n + rm.gps.longitude) / (n + 1);
          target.px = projectToPixel(target.lat, target.lng, activeZoom);
          target.items.push(rm);
        } else {
          clusters.push({ lat: rm.gps.latitude, lng: rm.gps.longitude, px, items: [rm] });
        }
      }

      for (let pass = 0; pass < 2; pass += 1) {
        let merged = false;
        const next: RawCluster[] = [];
        const consumed = new Set<number>();
        for (let i = 0; i < clusters.length; i += 1) {
          if (consumed.has(i)) continue;
          const cur = clusters[i];
          for (let j = i + 1; j < clusters.length; j += 1) {
            if (consumed.has(j)) continue;
            const cand = clusters[j];
            const dist = Math.hypot(cur.px.x - cand.px.x, cur.px.y - cand.px.y);
            const limit = cur.items.length > 1 && cand.items.length > 1 ? thresholdPx * 1.12 : thresholdPx;
            if (dist <= limit) {
              consumed.add(j);
              merged = true;
              const total = cur.items.length + cand.items.length;
              cur.lat = (cur.lat * cur.items.length + cand.lat * cand.items.length) / total;
              cur.lng = (cur.lng * cur.items.length + cand.lng * cand.items.length) / total;
              cur.px = projectToPixel(cur.lat, cur.lng, activeZoom);
              cur.items = [...cur.items, ...cand.items];
            }
          }
          next.push(cur);
        }
        clusters = next;
        if (!merged) break;
      }

      return clusters.map((cl) => {
        if (cl.items.length === 1) {
          const single = cl.items[0];
          return {
            kind: 'point' as const,
            report: single,
            lat: single.gps.latitude,
            lng: single.gps.longitude,
          };
        }
        const colorCounts = new Map<string, number>();
        let primaryColor = '#D97706';
        let bestColorCount = -1;
        let minLat = Infinity;
        let maxLat = -Infinity;
        let minLng = Infinity;
        let maxLng = -Infinity;
        let hasSelected = false;

        for (const item of cl.items) {
          if (item.id === selectedReportId) hasSelected = true;
          const c = item.markerTone.borderColor || '#D97706';
          const nextCount = (colorCounts.get(c) || 0) + 1;
          colorCounts.set(c, nextCount);
          if (nextCount > bestColorCount) {
            bestColorCount = nextCount;
            primaryColor = c;
          }
          if (item.gps.latitude < minLat) minLat = item.gps.latitude;
          if (item.gps.latitude > maxLat) maxLat = item.gps.latitude;
          if (item.gps.longitude < minLng) minLng = item.gps.longitude;
          if (item.gps.longitude > maxLng) maxLng = item.gps.longitude;
        }

        return {
          kind: 'cluster' as const,
          id: `web-cluster-${cl.items[0].id}-${cl.items.length}`,
          lat: cl.lat,
          lng: cl.lng,
          items: cl.items,
          primaryColor,
          hasSelected,
          bounds: [
            [minLat, minLng],
            [maxLat, maxLng],
          ] as [[number, number], [number, number]],
          isSpread: maxLat - minLat > 0.00025 || maxLng - minLng > 0.00025,
        };
      });
    }, [activeZoom, reportMarkers, selectedReportId]);

    return (
      <View style={styles.webMap}>
        <MapContainer
          center={[region.latitude, region.longitude]}
          zoom={getZoomFromRegion(region) || FALLBACK_ZOOM}
          scrollWheelZoom
          style={mapContainerStyle}
          zoomControl={false}
        >
          <TileLayer
            attribution='&copy; OpenStreetMap contributors'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            subdomains="abc"
            maxZoom={19}
            keepBuffer={8}
          />

          <MapBridge
            region={region}
            provinceBoundary={provinceBoundary}
            lockToProvinceBoundary={lockToProvinceBoundary}
            onMapReady={(map) => {
              mapRef.current = map;
            }}
            onZoomChange={setActiveZoom}
            onRegionChangeComplete={onRegionChangeComplete}
          />

          {provinceMaskGeoJson ? (
            <Pane name="engineerProvinceMask" style={{ zIndex: 350 }}>
              <GeoJSON
                key={`mask-${provinceBoundary?.features?.length || 0}`}
                data={provinceMaskGeoJson as any}
                pathOptions={{
                  renderer: svgBoundaryRenderer,
                  stroke: false,
                  fillColor: '#0F172A',
                  fillOpacity: 0.22,
                  fillRule: 'evenodd',
                  interactive: false,
                }}
              />
            </Pane>
          ) : null}

          {provinceBoundary && Array.isArray(provinceBoundary.features) && provinceBoundary.features.length > 0 ? (
            <Pane name="engineerProvinceOutline" style={{ zIndex: 355 }}>
              <GeoJSON
                key={`halo-${provinceBoundary.features.length}`}
                data={provinceBoundary as any}
                pathOptions={{
                  renderer: svgBoundaryRenderer,
                  color: '#3B82F6',
                  weight: 8,
                  opacity: 0.22,
                  fill: false,
                  lineCap: 'round',
                  lineJoin: 'round',
                  interactive: false,
                }}
              />
              <GeoJSON
                key={`casing-${provinceBoundary.features.length}`}
                data={provinceBoundary as any}
                pathOptions={{
                  renderer: svgBoundaryRenderer,
                  color: '#FFFFFF',
                  weight: 4.5,
                  opacity: 0.9,
                  fill: false,
                  lineCap: 'round',
                  lineJoin: 'round',
                  interactive: false,
                }}
              />
              <GeoJSON
                key={`primary-${provinceBoundary.features.length}`}
                data={provinceBoundary as any}
                pathOptions={{
                  renderer: svgBoundaryRenderer,
                  color: '#1D4ED8',
                  weight: 2.5,
                  opacity: 0.96,
                  dashArray: '10, 6',
                  fill: false,
                  lineCap: 'round',
                  lineJoin: 'round',
                  interactive: false,
                }}
              />
            </Pane>
          ) : null}

          {restrictions.map((item) => {
            if (!Array.isArray(item.coordinates) || item.coordinates.length < 2) {
              return null;
            }
            const positions = item.coordinates.map(
              ([lng, lat]) => [lat, lng] as [number, number],
            );
            const strokeColor = item.severity === 'danger' ? '#DC2626' : '#EA580C';
            return (
              <Polyline
                key={`restriction-${item.id}`}
                positions={positions}
                pathOptions={{
                  color: strokeColor,
                  weight: 6,
                  opacity: 0.9,
                  dashArray: '8 6',
                }}
              >
                <Popup>
                  <div style={popupContentStyle}>
                    <strong style={popupTitleStyle}>Vùng hạn chế: {item.road_name}</strong>
                    {item.reason ? <span>{item.reason}</span> : null}
                    <span style={{ color: '#DC2626', fontWeight: 700 }}>
                      Không thể gửi báo cáo tại tuyến đường này
                    </span>
                  </div>
                </Popup>
              </Polyline>
            );
          })}

          {showsUserLocation ? (
            <Marker
              position={[
                userLocation?.latitude ?? region.latitude,
                userLocation?.longitude ?? region.longitude,
              ]}
              icon={reporterIcon}
            >
              <Popup>
                <div style={popupContentStyle}>
                  <strong>Vị trí hiện tại</strong>
                  <span>Vị trí lấy từ thiết bị của bạn.</span>
                </div>
              </Popup>
            </Marker>
          ) : null}

          {displayEntities.map((entity) => {
            if (entity.kind === 'cluster') {
              return (
                <Marker
                  key={entity.id}
                  position={[entity.lat, entity.lng]}
                  icon={createWebClusterIcon(entity.items.length, entity.primaryColor, entity.hasSelected)}
                  zIndexOffset={entity.hasSelected ? 900 : 200}
                  eventHandlers={{
                    click: () => {
                      if (!mapRef.current) return;
                      if (entity.isSpread) {
                        mapRef.current.fitBounds(entity.bounds, {
                          padding: [56, 56],
                          animate: true,
                          maxZoom: Math.max(mapRef.current.getZoom() + 2, 17),
                        });
                      } else {
                        mapRef.current.setView(
                          [entity.lat, entity.lng],
                          Math.min(Math.max(mapRef.current.getZoom() + 3, DETAIL_ZOOM), 17),
                          { animate: true },
                        );
                      }
                    },
                  }}
                />
              );
            }

            const { report, lat, lng, originLat, originLng, isSpiderfied } = entity;
            return (
              <Fragment key={report.id}>
                {isSpiderfied && originLat !== undefined && originLng !== undefined ? (
                  <Fragment>
                    <Polyline
                      positions={[
                        [originLat, originLng],
                        [lat, lng],
                      ]}
                      pathOptions={{
                        color: '#64748B',
                        weight: 1.5,
                        opacity: 0.72,
                        dashArray: '3 3',
                        interactive: false,
                      }}
                    />
                    <CircleMarker
                      center={[originLat, originLng]}
                      radius={3}
                      pathOptions={{
                        color: '#334155',
                        weight: 1,
                        fillColor: '#FFFFFF',
                        fillOpacity: 0.95,
                        interactive: false,
                      }}
                    />
                  </Fragment>
                ) : null}
                <Marker
                  position={[lat, lng]}
                  icon={report.icon}
                  zIndexOffset={selectedReportId === report.id ? 1000 : 10}
                >
                  <Popup minWidth={220}>
                    <div style={popupContentStyle}>
                      <strong style={popupTitleStyle}>
                        {(report.type ? damageTypeTheme[report.type]?.label : undefined) ?? report.title}
                      </strong>
                      <span style={popupStatusStyle}>
                        {getPopupStatusLabel?.(report) ?? reportStatusTheme[report.status]?.label ?? 'Chưa xác định'}
                      </span>
                      <span style={popupMetaStyle}>{report.createdAt}</span>
                      <span style={popupDescriptionStyle}>{report.address}</span>
                      <button
                        type="button"
                        onClick={() => onSelectReport(report)}
                        style={popupButtonStyle}
                      >
                        {popupActionLabel ?? 'Mở chi tiết phản ánh'}
                      </button>
                    </div>
                  </Popup>
                </Marker>
              </Fragment>
            );
          })}
        </MapContainer>

        <View style={styles.webLabel}>
          <Text selectable style={styles.webLabelText}>
            Bản đồ hiện trạng mặt đường
          </Text>
        </View>
      </View>
    );
  },
);

RoadDamageMapView.displayName = 'RoadDamageMapView';

export default RoadDamageMapView;

const popupContentStyle: CSSProperties = {
  display: 'grid',
  gap: `${spacing.xs}px`,
  minWidth: '220px',
};

const popupTitleStyle: CSSProperties = {
  color: colors.text,
  fontSize: '15px',
  fontWeight: 900,
};

const popupDescriptionStyle: CSSProperties = {
  color: colors.textMuted,
  fontSize: '12px',
  fontWeight: 700,
  lineHeight: 1.45,
};

const popupMetaStyle: CSSProperties = {
  color: colors.primaryDark,
  fontSize: '12px',
  fontWeight: 800,
};

const popupStatusStyle: CSSProperties = {
  color: colors.text,
  fontSize: '12px',
  fontWeight: 800,
};

const styles = StyleSheet.create({
  webMap: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden',
  },
  webLabel: {
    position: 'absolute',
    left: spacing.md,
    bottom: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.92)',
    borderWidth: 1,
    borderColor: colors.border,
  },
  webLabelText: {
    color: colors.primaryDark,
    fontSize: 12,
    fontWeight: '900',
  },
});
