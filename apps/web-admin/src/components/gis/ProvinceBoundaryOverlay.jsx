import L from 'leaflet';
import mask from '@turf/mask';
import { useCallback, useMemo } from 'react';
import { GeoJSON, Pane } from 'react-leaflet';

const PROVINCE_BOUNDARY_HALO_STYLE = {
  color: '#3B82F6',
  weight: 8,
  opacity: 0.22,
  fill: false,
  lineCap: 'round',
  lineJoin: 'round',
  interactive: false,
};

const PROVINCE_BOUNDARY_CASING_STYLE = {
  color: '#FFFFFF',
  weight: 4.5,
  opacity: 0.9,
  fill: false,
  lineCap: 'round',
  lineJoin: 'round',
  interactive: false,
};

const PROVINCE_BOUNDARY_PRIMARY_STYLE = {
  color: '#1D4ED8',
  weight: 2.5,
  opacity: 0.96,
  dashArray: '10, 6',
  fill: false,
  lineCap: 'round',
  lineJoin: 'round',
  interactive: false,
};

const PROVINCE_MASK_STYLE = {
  stroke: false,
  fillColor: '#0F172A',
  fillOpacity: 0.16,
  fillRule: 'evenodd',
  noClip: true,
  interactive: false,
};

// Bounded Southeast Asia outer ring prevents Web Mercator +/-90deg distortion in @turf/mask
const SEA_OUTER_MASK_FEATURE = {
  type: 'Feature',
  properties: {},
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [95, 0],
        [118, 0],
        [118, 28],
        [95, 28],
        [95, 0],
      ],
    ],
  },
};

export function normalizeWardMatchKey(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/^(phường|xã|thị trấn|đặc khu)\s+/i, '')
    .trim();
}

/**
 * Shared Leaflet panes for province mask, optional ward subdivisions, and 3-layer boundary outline.
 */
export function ProvinceBoundaryLayers({
  provinceBoundary = null,
  wardBoundaries = null,
  showWardBoundaries = false,
  activeWardFilter = '',
  disableWardInteraction = false,
}) {
  // Dedicated SVG renderer keeps dashed partition lines & casings crisp regardless of global preferCanvas
  const svgBoundaryRenderer = useMemo(() => L.svg({ padding: 0.5 }), []);

  const provinceMaskGeoJson = useMemo(() => {
    if (!provinceBoundary || !Array.isArray(provinceBoundary.features) || provinceBoundary.features.length === 0) {
      return null;
    }
    try {
      return mask(provinceBoundary, SEA_OUTER_MASK_FEATURE);
    } catch {
      return null;
    }
  }, [provinceBoundary]);

  const normalizedActiveWard = useMemo(() => normalizeWardMatchKey(activeWardFilter), [activeWardFilter]);

  const wardFeatureStyle = useCallback(
    (feature) => {
      const wardName = feature?.properties?.name || '';
      const isSelected = Boolean(normalizedActiveWard && normalizeWardMatchKey(wardName) === normalizedActiveWard);
      if (isSelected) {
        return {
          renderer: svgBoundaryRenderer,
          color: '#0284C7',
          weight: 2.8,
          opacity: 0.98,
          fillColor: '#0EA5E9',
          fillOpacity: 0.12,
          lineCap: 'round',
          lineJoin: 'round',
          interactive: !disableWardInteraction,
        };
      }
      return {
        renderer: svgBoundaryRenderer,
        color: '#475569',
        weight: 1.15,
        opacity: 0.6,
        dashArray: '4, 4',
        fillColor: '#38BDF8',
        fillOpacity: 0.015,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: !disableWardInteraction,
      };
    },
    [normalizedActiveWard, disableWardInteraction, svgBoundaryRenderer],
  );

  const handleEachWardFeature = useCallback(
    (feature, layer) => {
      const name = feature?.properties?.name;
      if (!name || disableWardInteraction) return;
      const area = feature?.properties?.area_km2;
      const label = area ? `${name} (${Number(area).toFixed(1)} km²)` : name;
      layer.bindTooltip(label, { sticky: true, direction: 'top', opacity: 0.94 });
    },
    [disableWardInteraction],
  );

  return (
    <>
      {provinceMaskGeoJson ? (
        <Pane name="province-mask-pane" style={{ zIndex: 340, pointerEvents: 'none' }}>
          <GeoJSON
            key={`boundary-mask-${provinceBoundary?.province || 'active'}-noclip`}
            data={provinceMaskGeoJson}
            renderer={svgBoundaryRenderer}
            noClip
            smoothFactor={0}
            interactive={false}
            pathOptions={PROVINCE_MASK_STYLE}
          />
        </Pane>
      ) : null}

      {(showWardBoundaries || Boolean(normalizedActiveWard)) &&
      wardBoundaries &&
      Array.isArray(wardBoundaries.features) &&
      wardBoundaries.features.length > 0 ? (
        <Pane
          name="ward-boundary-pane"
          style={{ zIndex: 350, pointerEvents: disableWardInteraction ? 'none' : 'auto' }}
        >
          <GeoJSON
            key={`ward-boundaries-${wardBoundaries.province || 'active'}-${normalizedActiveWard || 'all'}-${showWardBoundaries ? 'on' : 'off'}`}
            data={wardBoundaries}
            style={wardFeatureStyle}
            onEachFeature={handleEachWardFeature}
            smoothFactor={0.15}
          />
        </Pane>
      ) : null}

      {provinceBoundary && Array.isArray(provinceBoundary.features) && provinceBoundary.features.length > 0 ? (
        <Pane name="province-boundary-pane" style={{ zIndex: 360, pointerEvents: 'none' }}>
          <GeoJSON
            key={`boundary-halo-${provinceBoundary.province || 'active'}`}
            data={provinceBoundary}
            pathOptions={{ ...PROVINCE_BOUNDARY_HALO_STYLE, renderer: svgBoundaryRenderer }}
            smoothFactor={0.15}
          />
          <GeoJSON
            key={`boundary-casing-${provinceBoundary.province || 'active'}`}
            data={provinceBoundary}
            pathOptions={{ ...PROVINCE_BOUNDARY_CASING_STYLE, renderer: svgBoundaryRenderer }}
            smoothFactor={0.15}
          />
          <GeoJSON
            key={`boundary-primary-${provinceBoundary.province || 'active'}`}
            data={provinceBoundary}
            pathOptions={{ ...PROVINCE_BOUNDARY_PRIMARY_STYLE, renderer: svgBoundaryRenderer }}
            smoothFactor={0.15}
          />
        </Pane>
      ) : null}
    </>
  );
}

/**
 * Shared bottom-left badge showing managed/filtered province boundary metadata and fit/ward actions.
 */
export function ProvinceBoundaryBadge({
  provinceBoundary = null,
  managedProvince = null,
  showWardBoundaries = false,
  onToggleWardBoundaries = null,
  onFitProvinceBoundary = null,
}) {
  if (!provinceBoundary || !Array.isArray(provinceBoundary.features) || provinceBoundary.features.length === 0) {
    return null;
  }

  return (
    <div style={badgeStyles.boundaryBadge} title={provinceBoundary.road_management_authority || ''}>
      <span style={badgeStyles.boundaryDot} />
      <div style={badgeStyles.boundaryCopy}>
        <strong style={badgeStyles.boundaryTitle}>
          Khoanh vùng ranh giới: {provinceBoundary.display_name || provinceBoundary.province}
        </strong>
        <span style={badgeStyles.boundarySub}>
          {managedProvince
            ? '🔒 Vùng phân quyền quản lý · Chuẩn NQ 202/2025'
            : provinceBoundary.road_management_authority || 'Ranh giới hành chính cấp tỉnh (NQ 202/2025)'}
          {provinceBoundary.area_km2
            ? ` · ${Number(provinceBoundary.area_km2).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km²`
            : ''}
        </span>
      </div>
      {provinceBoundary.wards_available && onToggleWardBoundaries ? (
        <button
          type="button"
          onClick={onToggleWardBoundaries}
          style={{
            ...badgeStyles.wardToggleBtn,
            ...(showWardBoundaries ? badgeStyles.wardToggleBtnActive : null),
          }}
          title="Bật/tắt đường phân vùng ranh giới Xã / Phường / Đặc khu"
        >
          {showWardBoundaries
            ? 'Ẩn ranh Xã/Phường'
            : provinceBoundary.ward_count
            ? `Ranh Xã/Phường (${provinceBoundary.ward_count})`
            : 'Ranh Xã/Phường'}
        </button>
      ) : null}
      {onFitProvinceBoundary ? (
        <button
          type="button"
          onClick={onFitProvinceBoundary}
          style={badgeStyles.fitBoundaryBtn}
          title="Căn chỉnh bản đồ bao quát toàn bộ ranh giới vùng quản lý"
        >
          Căn toàn vùng
        </button>
      ) : null}
    </div>
  );
}

const badgeStyles = {
  boundaryBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    padding: '8px 14px',
    borderRadius: 14,
    background: 'rgba(255, 255, 255, 0.95)',
    border: '1.5px solid #93C5FD',
    boxShadow: '0 8px 24px rgba(29, 78, 216, 0.16)',
    maxWidth: '100%',
    boxSizing: 'border-box',
    pointerEvents: 'auto',
  },
  boundaryDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
    background: '#1D4ED8',
    boxShadow: '0 0 0 3px rgba(59, 130, 246, 0.25)',
    flexShrink: 0,
  },
  boundaryCopy: {
    display: 'flex',
    flexDirection: 'column',
    gap: 1,
    minWidth: 0,
  },
  boundaryTitle: {
    fontSize: 12.5,
    fontWeight: 800,
    color: '#1E3A8A',
    lineHeight: 1.25,
  },
  boundarySub: {
    fontSize: 11,
    fontWeight: 600,
    color: '#475569',
    lineHeight: 1.25,
  },
  fitBoundaryBtn: {
    padding: '5px 10px',
    borderRadius: 8,
    border: '1px solid #BFDBFE',
    background: '#EFF6FF',
    color: '#1D4ED8',
    fontSize: 11.5,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  wardToggleBtn: {
    padding: '5px 10px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    background: '#F8FAFC',
    color: '#334155',
    fontSize: 11.5,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  wardToggleBtnActive: {
    border: '1px solid #0284C7',
    background: '#E0F2FE',
    color: '#0369A1',
  },
};
