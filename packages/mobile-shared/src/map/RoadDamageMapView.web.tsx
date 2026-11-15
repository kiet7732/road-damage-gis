import 'leaflet/dist/leaflet.css';

import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import type { CSSProperties } from 'react';
import L from 'leaflet';
import { GeoJSON, MapContainer, Marker, Pane, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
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
  onMapReady,
}: {
  region: MapRegion;
  provinceBoundary?: ProvinceBoundaryGeoJson | null;
  lockToProvinceBoundary?: boolean;
  onRegionChangeComplete: (region: MapRegion) => void;
  onMapReady: (map: LeafletMapInstance) => void;
}) {
  const map = useMap();
  const initializedRef = useRef(false);
  const fittedBoundaryRef = useRef(false);

  useEffect(() => {
    onMapReady(map);
  }, [map, onMapReady]);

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
      onRegionChangeComplete(getRegionFromMap(map));
    },
    zoomend() {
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
        reports.map((report) => {
          const markerTone = resolveMarkerTone(report, getMarkerTone);

          return {
            ...report,
            markerTone,
            icon: createMarkerIcon(
              (report.type ? damageTypeTheme[report.type]?.color : undefined) ?? UNKNOWN_DAMAGE_THEME.color,
              markerTone.borderColor,
            ),
          };
        }),
      [getMarkerTone, reports],
    );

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

          {reportMarkers.map((report) => (
            <Marker
              key={report.id}
              position={[report.gps.latitude, report.gps.longitude]}
              icon={report.icon}
              zIndexOffset={selectedReportId === report.id ? 1000 : 0}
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
          ))}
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
