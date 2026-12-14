import 'leaflet/dist/leaflet.css';

import { memo, useCallback, useEffect, useState } from 'react';
import L from 'leaflet';
import { FiCrosshair } from 'react-icons/fi';
import { MapContainer, Marker, Popup, TileLayer, ZoomControl, useMap } from 'react-leaflet';
import { UI_COLORS } from '../constants/statusColors';

const MINI_MAP_DEFAULT_ZOOM = 16;

const MINI_MAP_MARKER_ICON = L.divIcon({
  className: 'road-admin-mini-map-marker',
  html: `
    <div style="
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: ${UI_COLORS.primary};
      border: 3px solid #ffffff;
      box-shadow: 0 6px 16px rgba(15, 23, 42, 0.28);
    "></div>
  `,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
});

function MiniMapViewportController({ latitude, longitude, recenterNonce }) {
  const map = useMap();

  useEffect(() => {
    map.invalidateSize({ pan: false, animate: false });
    map.setView([latitude, longitude], MINI_MAP_DEFAULT_ZOOM, { animate: false });
  }, [map, latitude, longitude]);

  useEffect(() => {
    if (recenterNonce <= 0) {
      return;
    }

    map.invalidateSize({ pan: false, animate: false });
    map.setView([latitude, longitude], MINI_MAP_DEFAULT_ZOOM, { animate: true });
  }, [map, latitude, longitude, recenterNonce]);

  return null;
}

function ReportMiniMap({ latitude, longitude }) {
  const lat =
    latitude !== null && latitude !== undefined && latitude !== '' ? Number(latitude) : NaN;
  const lng =
    longitude !== null && longitude !== undefined && longitude !== '' ? Number(longitude) : NaN;
  const hasValidCoords =
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0);
  const [recenterNonce, setRecenterNonce] = useState(0);

  const handleRecenter = useCallback(() => {
    setRecenterNonce((n) => n + 1);
  }, []);

  if (!hasValidCoords) {
    return (
      <div style={styles.empty}>
        <strong style={styles.emptyTitle}>Chưa có thông tin vị trí</strong>
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <div style={styles.mapWrap}>
        <MapContainer
          center={[lat, lng]}
          zoom={MINI_MAP_DEFAULT_ZOOM}
          scrollWheelZoom
          dragging
          doubleClickZoom
          touchZoom
          boxZoom
          keyboard
          zoomControl={false}
          attributionControl={false}
          style={styles.map}
        >
          <ZoomControl position="bottomright" />
          <MiniMapViewportController
            latitude={lat}
            longitude={lng}
            recenterNonce={recenterNonce}
          />
          <TileLayer
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            subdomains="abc"
            attribution='&copy; OpenStreetMap contributors'
          />
          <Marker position={[lat, lng]} icon={MINI_MAP_MARKER_ICON}>
            <Popup>
              <strong>Vị trí phản ánh hư hỏng</strong>
              <br />
              {lat.toFixed(6)}, {lng.toFixed(6)}
            </Popup>
          </Marker>
        </MapContainer>

        <button
          type="button"
          onClick={handleRecenter}
          style={styles.recenterBtn}
          title="Đưa bản đồ về đúng vị trí phản ánh"
        >
          <FiCrosshair size={13} />
          <span>Về vị trí</span>
        </button>
      </div>
      <div style={styles.mapHint}>
        Kéo để di chuyển và cuộn chuột để phóng to / thu nhỏ khu vực xung quanh.
      </div>
    </div>
  );
}

export default memo(ReportMiniMap);

const styles = {
  container: {
    display: 'grid',
    gap: 8,
    marginTop: 12,
  },
  mapWrap: {
    position: 'relative',
    minHeight: 260,
    overflow: 'hidden',
    borderRadius: 16,
    border: `1px solid ${UI_COLORS.border}`,
  },
  map: {
    width: '100%',
    height: 260,
  },
  recenterBtn: {
    position: 'absolute',
    top: 10,
    right: 10,
    zIndex: 1000,
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 10px',
    borderRadius: 999,
    border: `1px solid ${UI_COLORS.border}`,
    background: 'rgba(255, 255, 255, 0.94)',
    color: UI_COLORS.text,
    fontSize: 12,
    fontWeight: 800,
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.14)',
  },
  mapHint: {
    fontSize: 12,
    color: UI_COLORS.textMuted,
    fontWeight: 600,
  },
  empty: {
    minHeight: 260,
    display: 'grid',
    placeItems: 'center',
    borderRadius: 16,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surfaceMuted,
  },
  emptyTitle: {
    color: UI_COLORS.textMuted,
    fontSize: 14,
    fontWeight: 800,
  },
};
