import L from 'leaflet';
import React, { useMemo } from 'react';
import { Marker, Polyline, Popup, Tooltip } from 'react-leaflet';
import { getRestrictionStatusMeta } from '../../utils/restrictionSchedule';

export const RESTRICTION_TYPE_META = {
  under_maintenance: { label: 'Đang thi công sửa chữa', shortLabel: 'Đang sửa chữa' },
  full_closure: { label: 'Cấm toàn bộ phương tiện', shortLabel: 'Cấm lưu thông' },
  blocked: { label: 'Cấm lưu thông hoàn toàn', shortLabel: 'Cấm lưu thông' },
  heavy_vehicle_ban: { label: 'Cấm xe tải / tải trọng lớn', shortLabel: 'Cấm xe tải' },
  lane_closure: { label: 'Thu hẹp / Cấm một phần làn', shortLabel: 'Thu hẹp làn' },
  speed_limit: { label: 'Hạn chế tốc độ', shortLabel: 'Hạn chế tốc độ' },
  flooded: { label: 'Ngập lụt / Sạt lở nguy hiểm', shortLabel: 'Ngập / Sạt lở' },
};

export const RESTRICTION_SEVERITY_META = {
  danger: {
    label: 'Cực kỳ nghiêm trọng',
    shortLabel: 'Nghiêm trọng',
    color: '#dc2626',
    haloColor: '#ef4444',
    badgeClass: 'bg-red-100 text-red-700 border-red-200',
  },
  critical: {
    label: 'Cấm tuyệt đối (Khẩn cấp)',
    shortLabel: 'Khẩn cấp',
    color: '#dc2626',
    haloColor: '#ef4444',
    badgeClass: 'bg-red-100 text-red-700 border-red-200',
  },
  high: {
    label: 'Cảnh báo cao (Hạn chế mạnh)',
    shortLabel: 'Mức cao',
    color: '#ea580c',
    haloColor: '#f97316',
    badgeClass: 'bg-orange-100 text-orange-700 border-orange-200',
  },
  warning: {
    label: 'Cảnh báo',
    shortLabel: 'Cảnh báo',
    color: '#d97706',
    haloColor: '#f59e0b',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-200',
  },
  info: {
    label: 'Thông tin phân luồng',
    shortLabel: 'Phân luồng',
    color: '#2563eb',
    haloColor: '#3b82f6',
    badgeClass: 'bg-blue-100 text-blue-700 border-blue-200',
  },
};

export function toLatLngPair(pt) {
  if (!pt) return null;
  const lat = Number(pt.lat ?? pt.latitude);
  const lng = Number(pt.lng ?? pt.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return [lat, lng];
}

export function formatDistanceMeters(meters) {
  const num = Number(meters);
  if (!Number.isFinite(num) || num <= 0) return '—';
  if (num >= 1000) return `${(num / 1000).toFixed(2)} km`;
  return `${Math.round(num)} m`;
}

export function toValidCoordNumber(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

export function isValidLatLngPair(lat, lng) {
  return (
    lat !== null &&
    lng !== null &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function getRestrictionLatLngs(restriction) {
  if (Array.isArray(restriction?.coordinates) && restriction.coordinates.length >= 2) {
    const pts = restriction.coordinates
      .map((pt) => {
        if (!Array.isArray(pt) || pt.length < 2) return null;
        const lng = toValidCoordNumber(pt[0]);
        const lat = toValidCoordNumber(pt[1]);
        return isValidLatLngPair(lat, lng) ? [lat, lng] : null;
      })
      .filter(Boolean);
    if (pts.length >= 2) return pts;
  }
  const sLat = toValidCoordNumber(restriction?.start_latitude);
  const sLng = toValidCoordNumber(restriction?.start_longitude);
  const eLat = toValidCoordNumber(restriction?.end_latitude);
  const eLng = toValidCoordNumber(restriction?.end_longitude);
  if (isValidLatLngPair(sLat, sLng) && isValidLatLngPair(eLat, eLng)) {
    return [
      [sLat, sLng],
      [eLat, eLng],
    ];
  }
  return [];
}

export function computeRestrictionBounds(restriction) {
  const latLngs = getRestrictionLatLngs(restriction).filter(
    ([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng)
  );
  if (!latLngs.length) return null;
  let minLat = latLngs[0][0];
  let maxLat = latLngs[0][0];
  let minLng = latLngs[0][1];
  let maxLng = latLngs[0][1];
  for (const [lat, lng] of latLngs) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return [
    [minLat, minLng],
    [maxLat, maxLng],
  ];
}

function buildEndpointBadgeIcon(letter, bgColor, ringColor = '#ffffff') {
  return L.divIcon({
    className: 'road-endpoint-badge-icon',
    html: `<div style="
      width: 26px;
      height: 26px;
      border-radius: 9999px;
      background: ${bgColor};
      color: #ffffff;
      border: 2.5px solid ${ringColor};
      box-shadow: 0 3px 10px rgba(15, 23, 42, 0.35);
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 12px;
      font-family: Inter, system-ui, sans-serif;
    ">${letter}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

function buildSmallNodeIcon(color, isActive) {
  return L.divIcon({
    className: 'road-restriction-node-icon',
    html: `<div style="
      width: 11px;
      height: 11px;
      border-radius: 9999px;
      background: #ffffff;
      border: 3px solid ${isActive ? color : '#64748b'};
      box-shadow: 0 1px 4px rgba(15,23,42,0.35);
    "></div>`,
    iconSize: [11, 11],
    iconAnchor: [5.5, 5.5],
  });
}

export function RoadRestrictionsLayer({
  roadRestrictions = [],
  selectedRestrictionId = null,
  onSelectRestriction = null,
  onEditRestriction = null,
  onToggleRestrictionStatus = null,
  onDeleteRestriction = null,
  startPoint = null,
  endPoint = null,
  routePreview = null,
  isPreviewLoading = false,
  onUpdateStartPoint = null,
  onUpdateEndPoint = null,
}) {
  const startIcon = useMemo(() => buildEndpointBadgeIcon('A', '#16a34a'), []);
  const endIcon = useMemo(() => buildEndpointBadgeIcon('B', '#dc2626'), []);

  const startLatLng = useMemo(() => toLatLngPair(startPoint), [startPoint]);
  const endLatLng = useMemo(() => toLatLngPair(endPoint), [endPoint]);

  const previewLatLngs = useMemo(() => {
    if (Array.isArray(routePreview?.coordinates) && routePreview.coordinates.length >= 2) {
      const validPts = routePreview.coordinates
        .map((pt) => {
          if (!Array.isArray(pt) || pt.length < 2) return null;
          const lng = toValidCoordNumber(pt[0]);
          const lat = toValidCoordNumber(pt[1]);
          return isValidLatLngPair(lat, lng) ? [lat, lng] : null;
        })
        .filter(Boolean);
      if (validPts.length >= 2) {
        return validPts;
      }
    }
    if (startLatLng && endLatLng) {
      return [startLatLng, endLatLng];
    }
    return [];
  }, [routePreview, startLatLng, endLatLng]);

  return (
    <>
      {/* 1. Saved restricted road corridors rendered along actual snapped road geometry */}
      {roadRestrictions.map((restr) => {
        const positions = getRestrictionLatLngs(restr);
        if (positions.length < 2) {
          return null;
        }
        const startPos = positions[0];
        const endPos = positions[positions.length - 1];
        const sevMeta = RESTRICTION_SEVERITY_META[restr.severity] || RESTRICTION_SEVERITY_META.warning;
        const typeMeta = RESTRICTION_TYPE_META[restr.restriction_type] || { label: restr.restriction_type };
        const isSelected = selectedRestrictionId === restr.id;
        const statusMeta = getRestrictionStatusMeta(restr);
        const isVisuallyActive = statusMeta.isEffective;
        const coreColor = isVisuallyActive
          ? sevMeta.color
          : statusMeta.status === 'scheduled'
          ? '#2563eb'
          : '#64748b';
        const haloColor = isVisuallyActive
          ? sevMeta.haloColor
          : statusMeta.status === 'scheduled'
          ? '#60a5fa'
          : '#94a3b8';
        const dashArray = !isVisuallyActive
          ? '6, 8'
          : restr.restriction_type === 'lane_closure' || restr.restriction_type === 'under_maintenance'
          ? '12, 6'
          : undefined;
        const nodeIcon = buildSmallNodeIcon(coreColor, isVisuallyActive);
        const distanceLabel = formatDistanceMeters(restr.route_distance_meters);

        return (
          <React.Fragment key={restr.id}>
            {/* Outer glowing highlight halo */}
            <Polyline
              positions={positions}
              pathOptions={{
                color: haloColor,
                weight: isSelected ? 20 : 14,
                opacity: isSelected ? 0.36 : isVisuallyActive ? 0.22 : 0.12,
                lineCap: 'round',
                lineJoin: 'round',
              }}
              interactive={false}
            />

            {/* Crisp white contrast casing so road corridor pops over map tiles */}
            <Polyline
              positions={positions}
              pathOptions={{
                color: '#ffffff',
                weight: isSelected ? 12 : 9,
                opacity: isVisuallyActive ? 0.96 : 0.72,
                lineCap: 'round',
                lineJoin: 'round',
              }}
              interactive={false}
            />

            {/* Main interactive core line */}
            <Polyline
              positions={positions}
              pathOptions={{
                color: coreColor,
                weight: isSelected ? 7 : 5,
                opacity: isVisuallyActive ? 0.96 : 0.75,
                dashArray,
                lineCap: 'round',
                lineJoin: 'round',
              }}
              eventHandlers={{
                click: () => {
                  if (onSelectRestriction) onSelectRestriction(restr);
                },
              }}
            >
              <Tooltip sticky direction="top" opacity={0.96}>
                <div className="min-w-[190px] p-0.5 text-xs">
                  <div className="font-bold text-slate-900">{restr.road_name}</div>
                  <div className="mt-0.5 text-[11px] font-semibold" style={{ color: coreColor }}>
                    {typeMeta.label} {!isVisuallyActive ? `(${statusMeta.label})` : ''}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Chiều dài: <span className="font-semibold text-slate-700">{distanceLabel}</span>
                    {restr.province ? ` • ${restr.province}` : ''}
                  </div>
                </div>
              </Tooltip>

              <Popup maxWidth={320} minWidth={250}>
                <div className="p-1 text-xs text-slate-700">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[13px] font-bold text-slate-900">{restr.road_name}</div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        {[restr.ward, restr.district, restr.province].filter(Boolean).join(', ')}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusMeta.badgeClass}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-lg bg-slate-50 p-2 text-[11px]">
                    <div>
                      <span className="text-slate-400">Hình thức:</span>
                      <div className="font-semibold text-slate-800">{typeMeta.label}</div>
                    </div>
                    <div>
                      <span className="text-slate-400">Chiều dài đoạn:</span>
                      <div className="font-semibold text-slate-800">{distanceLabel}</div>
                    </div>
                  </div>

                  <p className="mt-2 line-clamp-2 text-[11px] leading-relaxed text-slate-600">
                    {restr.reason}
                  </p>

                  {(onEditRestriction || onToggleRestrictionStatus || onDeleteRestriction) && (
                    <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-100 pt-2">
                      {onEditRestriction && (
                        <button
                          type="button"
                          onClick={() => onEditRestriction(restr)}
                          className="flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          Chỉnh sửa
                        </button>
                      )}
                      {onToggleRestrictionStatus && statusMeta.status !== 'expired' && (
                        <button
                          type="button"
                          onClick={() => onToggleRestrictionStatus(restr.id, !restr.is_active)}
                          className={`flex-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                            restr.is_active
                              ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                              : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                          }`}
                        >
                          {restr.is_active ? 'Tạm dừng' : 'Kích hoạt'}
                        </button>
                      )}
                      {onEditRestriction && statusMeta.status === 'expired' && (
                        <button
                          type="button"
                          onClick={() => onEditRestriction(restr)}
                          className="flex-1 rounded-md bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                        >
                          Gia hạn
                        </button>
                      )}
                      {onDeleteRestriction && (
                        <button
                          type="button"
                          onClick={() => onDeleteRestriction(restr.id)}
                          className="rounded-md bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                        >
                          Xóa
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </Popup>
            </Polyline>

            {/* Endpoint anchor dots along the road centerline */}
            <Marker position={startPos} icon={nodeIcon} interactive={false} />
            <Marker position={endPos} icon={nodeIcon} interactive={false} />
          </React.Fragment>
        );
      })}

      {/* 2. Interactive snapped preview corridor between point A and point B */}
      {previewLatLngs.length >= 2 && (
        <>
          <Polyline
            positions={previewLatLngs}
            pathOptions={{
              color: '#3b82f6',
              weight: 18,
              opacity: isPreviewLoading ? 0.16 : 0.3,
              lineCap: 'round',
              lineJoin: 'round',
            }}
            interactive={false}
          />
          <Polyline
            positions={previewLatLngs}
            pathOptions={{
              color: '#ffffff',
              weight: 11,
              opacity: 0.98,
              lineCap: 'round',
              lineJoin: 'round',
            }}
            interactive={false}
          />
          <Polyline
            positions={previewLatLngs}
            pathOptions={{
              color: isPreviewLoading ? '#64748b' : '#2563eb',
              weight: 6,
              opacity: 0.98,
              dashArray: isPreviewLoading ? '8, 8' : undefined,
              lineCap: 'round',
              lineJoin: 'round',
            }}
          >
            {routePreview && (
              <Tooltip sticky direction="top" opacity={0.96}>
                <div className="text-xs">
                  <div className="font-bold text-blue-700">
                    Tuyến đường dự kiến ({formatDistanceMeters(routePreview.distance_meters)})
                  </div>
                  <div className="text-[11px] text-slate-600">
                    {routePreview.road_name || 'Đoạn đường tự khít mặt đường'}
                  </div>
                </div>
              </Tooltip>
            )}
          </Polyline>
        </>
      )}

      {/* Draggable / snapped Endpoint A & B pins */}
      {startLatLng && (
        <Marker
          position={startLatLng}
          icon={startIcon}
          draggable={Boolean(onUpdateStartPoint)}
          eventHandlers={
            onUpdateStartPoint
              ? {
                  dragend: (e) => {
                    const latlng = e.target.getLatLng();
                    onUpdateStartPoint({
                      lat: latlng.lat,
                      lng: latlng.lng,
                      latitude: latlng.lat,
                      longitude: latlng.lng,
                    });
                  },
                }
              : undefined
          }
        >
          <Tooltip direction="top" offset={[0, -14]}>
            <span className="font-semibold">Điểm đầu (A) — Kéo để điều chỉnh</span>
          </Tooltip>
        </Marker>
      )}

      {endLatLng && (
        <Marker
          position={endLatLng}
          icon={endIcon}
          draggable={Boolean(onUpdateEndPoint)}
          eventHandlers={
            onUpdateEndPoint
              ? {
                  dragend: (e) => {
                    const latlng = e.target.getLatLng();
                    onUpdateEndPoint({
                      lat: latlng.lat,
                      lng: latlng.lng,
                      latitude: latlng.lat,
                      longitude: latlng.lng,
                    });
                  },
                }
              : undefined
          }
        >
          <Tooltip direction="top" offset={[0, -14]}>
            <span className="font-semibold">Điểm cuối (B) — Kéo để điều chỉnh</span>
          </Tooltip>
        </Marker>
      )}
    </>
  );
}
