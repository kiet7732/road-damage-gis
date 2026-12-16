import L from 'leaflet';
import { useEffect, useRef } from 'react';
import { useMap, useMapEvents } from 'react-leaflet';
import { FiCompass } from 'react-icons/fi';
import { UI_COLORS } from '../../constants/statusColors';
import { MIN_VISIBLE_ZOOM, VIEWPORT_DEBOUNCE_MS } from '../../utils/mapClusteringUtils';

export function RoadSelectionMapBridge({ isSelecting, onMapClick }) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    if (!container) return;
    if (isSelecting) {
      container.style.cursor = 'crosshair';
    } else {
      container.style.cursor = '';
    }
    return () => {
      if (container) container.style.cursor = '';
    };
  }, [map, isSelecting]);

  useMapEvents({
    click(e) {
      if (isSelecting && onMapClick) {
        onMapClick({
          latitude: e.latlng.lat,
          longitude: e.latlng.lng,
        });
      }
    },
  });
  return null;
}

export function MapViewportBridge({ center, zoom, onViewportChange, onZoomChange }) {

  const map = useMap();
  const initializedRef = useRef(false);
  const debounceTimerRef = useRef(null);
  const lastViewportSignatureRef = useRef('');
  const lastZoomRef = useRef(zoom);

  const emitViewportChange = () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = window.setTimeout(() => {
      const bounds = map.getBounds();
      const currentCenter = map.getCenter();
      const nextZoom = map.getZoom();
      const nextSignature = [
        currentCenter.lat.toFixed(5),
        currentCenter.lng.toFixed(5),
        nextZoom,
        bounds.getSouthWest().lat.toFixed(5),
        bounds.getSouthWest().lng.toFixed(5),
        bounds.getNorthEast().lat.toFixed(5),
        bounds.getNorthEast().lng.toFixed(5),
      ].join(':');

      if (lastViewportSignatureRef.current === nextSignature) {
        return;
      }

      lastViewportSignatureRef.current = nextSignature;

      onViewportChange?.({
        center: {
          latitude: currentCenter.lat,
          longitude: currentCenter.lng,
        },
        zoom: nextZoom,
        bounds: {
          southWest: {
            lat: bounds.getSouthWest().lat,
            lng: bounds.getSouthWest().lng,
          },
          northEast: {
            lat: bounds.getNorthEast().lat,
            lng: bounds.getNorthEast().lng,
          },
        },
      });

      if (lastZoomRef.current !== nextZoom) {
        lastZoomRef.current = nextZoom;
        onZoomChange?.(nextZoom);
      }
    }, VIEWPORT_DEBOUNCE_MS);
  };

  useEffect(() => {
    if (initializedRef.current) {
      return;
    }

    map.setView([center.latitude, center.longitude], zoom, { animate: false });
    initializedRef.current = true;
    emitViewportChange();
  }, [center.latitude, center.longitude, map, zoom]);

  useMapEvents({
    moveend: emitViewportChange,
    zoomend: () => {
      const nextZoom = map.getZoom();
      lastZoomRef.current = nextZoom;
      onZoomChange?.(nextZoom);
      emitViewportChange();
    },
  });

  useEffect(
    () => () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    },
    [],
  );

  return null;
}

export function MapResizeBridge({ triggerKey }) {
  const map = useMap();

  useEffect(() => {
    if (!map) {
      return undefined;
    }

    const container = map.getContainer();
    const invalidate = () => {
      try {
        map.invalidateSize({ pan: false, animate: false });
      } catch {
        // Ignore if map instance is unmounting
      }
    };

    let rafId = window.requestAnimationFrame(invalidate);
    const timerId = window.setTimeout(invalidate, 240);

    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && container) {
      observer = new ResizeObserver(() => {
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(invalidate);
      });
      observer.observe(container);
    }

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      if (observer) {
        observer.disconnect();
      }
    };
  }, [map, triggerKey]);

  return null;
}

export function MapFocusBridge({ focusTarget, fitBoundsTarget }) {
  const map = useMap();
  const lastFocusedRef = useRef('');
  const lastFitRef = useRef('');
  const fitSignature = fitBoundsTarget?.nonce ? String(fitBoundsTarget.nonce) : '';
  const focusSignature = focusTarget?.id ? `${focusTarget.id}:${focusTarget.nonce ?? 0}` : '';

  useEffect(() => {
    if (
      !fitBoundsTarget?.bounds?.southWest ||
      !fitBoundsTarget?.bounds?.northEast ||
      lastFitRef.current === fitSignature
    ) {
      return;
    }

    const swLat = Number(fitBoundsTarget.bounds.southWest.lat);
    const swLng = Number(fitBoundsTarget.bounds.southWest.lng);
    const neLat = Number(fitBoundsTarget.bounds.northEast.lat);
    const neLng = Number(fitBoundsTarget.bounds.northEast.lng);
    if (
      !Number.isFinite(swLat) ||
      !Number.isFinite(swLng) ||
      !Number.isFinite(neLat) ||
      !Number.isFinite(neLng)
    ) {
      return;
    }

    map.invalidateSize({ pan: false, animate: false });
    map.fitBounds(
      [
        [swLat, swLng],
        [neLat, neLng],
      ],
      {
        paddingTopLeft: [24, 58],
        paddingBottomRight: [24, 58],
        animate: true,
        duration: 0.45,
      },
    );
    lastFitRef.current = fitSignature;
  }, [fitBoundsTarget, fitSignature, map]);

  useEffect(() => {
    if (!focusTarget?.id || lastFocusedRef.current === focusSignature) {
      return;
    }

    if (
      focusTarget.latitude === null ||
      focusTarget.latitude === undefined ||
      focusTarget.longitude === null ||
      focusTarget.longitude === undefined
    ) {
      return;
    }
    const lat = Number(focusTarget.latitude);
    const lng = Number(focusTarget.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return;
    }

    map.invalidateSize({ pan: false, animate: false });
    const currentZoom = map.getZoom();
    const targetZoom =
      focusTarget.zoom != null
        ? focusTarget.zoom
        : focusTarget.minZoom != null
          ? Math.max(currentZoom, focusTarget.minZoom)
          : currentZoom;
    map.setView([lat, lng], targetZoom, {
      animate: true,
    });
    lastFocusedRef.current = focusSignature;
  }, [focusTarget, focusSignature, map]);

  return null;
}

export function ZoomLevelIndicator({ activeZoom, items = [], totalCount = 0, hidden = false }) {
  const map = useMap();
  const badgeRef = useRef(null);

  useEffect(() => {
    const el = badgeRef.current;
    if (!el) return;
    L.DomEvent.disableClickPropagation(el);
    L.DomEvent.disableScrollPropagation(el);
  }, [activeZoom, totalCount, hidden]);

  if (hidden || activeZoom >= MIN_VISIBLE_ZOOM || totalCount === 0) {
    return null;
  }

  const handleZoomToData = (event) => {
    event.preventDefault();
    event.stopPropagation();

    const validCoords = (Array.isArray(items) ? items : [])
      .map((item) => [Number(item?.latitude), Number(item?.longitude)])
      .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng));

    if (validCoords.length === 1) {
      map.setView(validCoords[0], 13, { animate: true });
      return;
    }

    if (validCoords.length > 1) {
      const bounds = L.latLngBounds(validCoords);
      if (bounds.isValid()) {
        map.fitBounds(bounds, {
          padding: [56, 56],
          maxZoom: 13,
          animate: true,
        });
        // Đảm bảo nếu các điểm trải rất rộng trên nhiều tỉnh vẫn phóng đủ gần để hiện cụm điểm
        window.setTimeout(() => {
          try {
            if (map.getZoom() < MIN_VISIBLE_ZOOM) {
              map.setView(bounds.getCenter(), Math.max(MIN_VISIBLE_ZOOM + 1, 10), { animate: true });
            }
          } catch {
            // Bỏ qua nếu map đã unmount
          }
        }, 380);
        return;
      }
    }

    map.setZoom(12, { animate: true });
  };

  const stopBubble = (event) => {
    event.stopPropagation();
  };

  return (
    <div style={styles.zoomHintContainer}>
      <div
        ref={badgeRef}
        style={styles.zoomHintBadge}
        onClick={stopBubble}
        onMouseDown={stopBubble}
        onDoubleClick={stopBubble}
        onTouchStart={stopBubble}
      >
        <FiCompass size={14} color={UI_COLORS.primary} style={{ flexShrink: 0 }} />
        <span style={styles.zoomHintText}>
          Góc nhìn xa (Zoom {Math.round(activeZoom)}) · Đã ẩn {totalCount} vị trí hư hỏng
        </span>
        <button
          type="button"
          onClick={handleZoomToData}
          onMouseDown={stopBubble}
          onDoubleClick={stopBubble}
          style={styles.zoomResetButton}
          title="Phóng to đến khu vực có vị trí hư hỏng"
        >
          Phóng to
        </button>
      </div>
    </div>
  );
}

const styles = {
  zoomHintContainer: {
    position: 'absolute',
    top: 14,
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: 650,
    maxWidth: 'calc(100% - 32px)',
    pointerEvents: 'none',
  },
  zoomHintBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    padding: '7px 14px',
    borderRadius: 999,
    background: 'rgba(255, 255, 255, 0.96)',
    border: `1px solid ${UI_COLORS.border}`,
    boxShadow: '0 8px 24px rgba(15, 23, 42, 0.16)',
    backdropFilter: 'blur(8px)',
    fontSize: 12,
    fontWeight: 700,
    color: UI_COLORS.textNavy,
    pointerEvents: 'auto',
    maxWidth: '100%',
  },
  zoomHintText: {
    lineHeight: 1.35,
  },
  zoomResetButton: {
    marginLeft: 2,
    padding: '4px 11px',
    borderRadius: 999,
    border: 'none',
    background: UI_COLORS.primary,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: 800,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transition: 'opacity 0.15s ease',
  },
};
