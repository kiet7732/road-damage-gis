import { Fragment, useMemo, useState } from 'react';
import { Circle, Marker, Popup, Tooltip, useMap } from 'react-leaflet';
import { getStatusColor, UI_COLORS } from '../../constants/statusColors';
import { formatDateTime } from '../../utils/formatters';
import { getEffectiveDamageType, getEffectiveDamageTypeLabel } from '../../utils/reportDamage';
import {
  createClusterIcon,
  summarizeClusterStatuses,
  CLUSTER_STATUS_ORDER,
  DETAIL_ZOOM,
} from '../../utils/mapClusteringUtils';

const toFiniteCoord = (val) => {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
};

const haversineMeters = (lat1, lng1, lat2, lng2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
};

export default function ClusterMarker({ cluster, onOpenDetail, onSelectPoint }) {
  const map = useMap();
  const [isHovered, setIsHovered] = useState(false);

  const clusterSummary = useMemo(() => summarizeClusterStatuses(cluster.items), [cluster.items]);
  const statusEntries = useMemo(
    () => CLUSTER_STATUS_ORDER.filter((status) => clusterSummary.counts[status] > 0),
    [clusterSummary.counts],
  );
  const clusterLat = toFiniteCoord(cluster?.latitude);
  const clusterLng = toFiniteCoord(cluster?.longitude);
  const clusterCount = cluster.count || cluster.items?.length || 0;
  const dominantStatus = cluster.dominantStatus || clusterSummary.dominantStatus;
  const isServerCluster = Boolean(cluster?.isServerCluster);

  const clusterGeoMeta = useMemo(() => {
    if (clusterLat === null || clusterLng === null) {
      return { validItems: [], minLat: null, maxLat: null, minLng: null, maxLng: null, radiusMeters: 0, isSpread: false };
    }
    const validItems = (cluster.items || []).filter(
      (item) => toFiniteCoord(item?.latitude) !== null && toFiniteCoord(item?.longitude) !== null,
    );
    if (validItems.length === 0) {
      return { validItems: [], minLat: clusterLat, maxLat: clusterLat, minLng: clusterLng, maxLng: clusterLng, radiusMeters: 120, isSpread: false };
    }

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let maxDistanceMeters = 0;

    for (const item of validItems) {
      const lat = Number(item.latitude);
      const lng = Number(item.longitude);
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      const dist = haversineMeters(clusterLat, clusterLng, lat, lng);
      if (dist > maxDistanceMeters) {
        maxDistanceMeters = dist;
      }
    }

    const isSpread = maxLat - minLat > 0.00025 || maxLng - minLng > 0.00025;
    const radiusMeters = Math.min(Math.max(maxDistanceMeters + 35, 65), 3500);

    return { validItems, minLat, maxLat, minLng, maxLng, radiusMeters, isSpread };
  }, [cluster.items, clusterLat, clusterLng]);

  const icon = useMemo(
    () =>
      createClusterIcon(clusterCount, dominantStatus, {
        isServerCluster,
        statusCounts: clusterSummary.counts,
      }),
    [clusterCount, dominantStatus, isServerCluster, clusterSummary.counts],
  );

  if (clusterLat === null || clusterLng === null) {
    return null;
  }

  const currentZoom = map.getZoom();
  const canUnpackByZoom = clusterGeoMeta.isSpread || currentZoom < DETAIL_ZOOM;
  const footprintColor = isServerCluster ? '#DC2626' : getStatusColor(dominantStatus).text;

  return (
    <Fragment>
      {isHovered && clusterGeoMeta.radiusMeters > 0 ? (
        <Circle
          center={[clusterLat, clusterLng]}
          radius={clusterGeoMeta.radiusMeters}
          pathOptions={{
            color: footprintColor,
            weight: isServerCluster ? 2 : 1.5,
            opacity: 0.72,
            dashArray: isServerCluster ? '6 5' : '4 4',
            fillColor: footprintColor,
            fillOpacity: isServerCluster ? 0.14 : 0.1,
            interactive: false,
          }}
        />
      ) : null}

      <Marker
        position={[clusterLat, clusterLng]}
        icon={icon}
        zIndexOffset={isHovered ? 650 : isServerCluster ? 300 : 150}
        eventHandlers={{
          mouseover: () => setIsHovered(true),
          mouseout: () => setIsHovered(false),
          click: (event) => {
            if (canUnpackByZoom) {
              // Đóng popup nếu Leaflet vừa mở tự động để tránh nhấp nháy trong lúc zoom tách cụm
              event?.target?.closePopup?.();
              if (clusterGeoMeta.isSpread && clusterGeoMeta.minLat !== null) {
                map.fitBounds(
                  [
                    [clusterGeoMeta.minLat, clusterGeoMeta.minLng],
                    [clusterGeoMeta.maxLat, clusterGeoMeta.maxLng],
                  ],
                  {
                    padding: [64, 64],
                    animate: true,
                    duration: 0.45,
                    easeLinearity: 0.25,
                    maxZoom: Math.max(currentZoom + 2, 17),
                  },
                );
              } else {
                map.setView([clusterLat, clusterLng], Math.min(Math.max(currentZoom + 3, DETAIL_ZOOM), 17), {
                  animate: true,
                });
              }
            }
          },
        }}
      >
        <Tooltip
          direction="top"
          offset={[0, -24]}
          opacity={0.98}
          className="road-cluster-tooltip"
        >
          <div style={styles.tooltipBox}>
            <div style={styles.tooltipHeader}>
              <strong style={styles.tooltipTitle}>{clusterCount} điểm hư hỏng</strong>
              {isServerCluster ? <span style={styles.dbscanBadge}>DBSCAN</span> : null}
            </div>
            {statusEntries.length > 0 ? (
              <div style={styles.tooltipChips}>
                {statusEntries.map((status) => {
                  const tone = getStatusColor(status);
                  return (
                    <span
                      key={status}
                      style={{
                        ...styles.tooltipChip,
                        color: tone.text,
                        background: tone.background,
                        borderColor: tone.border,
                      }}
                    >
                      {tone.label}: {clusterSummary.counts[status]}
                    </span>
                  );
                })}
              </div>
            ) : null}
            <span style={styles.tooltipHint}>
              {canUnpackByZoom ? 'Nhấp để phóng to tách cụm' : 'Nhấp để xem danh sách điểm trong cụm'}
            </span>
          </div>
        </Tooltip>

        {!canUnpackByZoom ? (
          <Popup>
            <div style={styles.clusterPopup}>
              <div style={styles.popupHeaderRow}>
                <strong style={styles.popupTitle}>{clusterCount} vị trí trong cụm này</strong>
                {isServerCluster ? <span style={styles.dbscanBadge}>DBSCAN</span> : null}
              </div>
              {statusEntries.length > 0 ? (
                <div style={styles.clusterSummaryRow}>
                  {statusEntries.map((status) => {
                    const tone = getStatusColor(status);
                    return (
                      <div
                        key={status}
                        style={{
                          ...styles.clusterSummaryChip,
                          color: tone.text,
                          background: tone.background,
                          borderColor: tone.border,
                        }}
                      >
                        <span>{tone.label}</span>
                        <strong>{clusterSummary.counts[status]}</strong>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <div style={styles.clusterList}>
                {(cluster.items || []).map((item, idx) => (
                  <button
                    key={item.id || `cluster-item-${idx}`}
                    type="button"
                    onClick={() => {
                      onSelectPoint?.(item);
                      const targetLat = toFiniteCoord(item?.latitude) ?? clusterLat;
                      const targetLng = toFiniteCoord(item?.longitude) ?? clusterLng;
                      map.setView([targetLat, targetLng], Math.max(map.getZoom(), 17), {
                        animate: true,
                      });
                    }}
                    style={styles.clusterItemButton}
                  >
                    <span style={styles.clusterItemTitle}>
                      {getEffectiveDamageType(item) || 'N/A'} - {item.damage_label || getEffectiveDamageTypeLabel(item)}
                    </span>
                    <span style={styles.clusterItemMeta}>
                      {getStatusColor(item.status).label} · {formatDateTime(item.created_at)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </Popup>
        ) : null}
      </Marker>
    </Fragment>
  );
}

const styles = {
  tooltipBox: {
    display: 'grid',
    gap: 5,
    minWidth: 165,
    maxWidth: 240,
    padding: '2px 2px',
  },
  tooltipHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  tooltipTitle: {
    color: UI_COLORS.text,
    fontSize: 12.5,
    fontWeight: 900,
  },
  dbscanBadge: {
    padding: '2px 6px',
    borderRadius: 999,
    background: '#FEF2F2',
    border: '1px solid #FECACA',
    color: '#DC2626',
    fontSize: 10,
    fontWeight: 900,
    letterSpacing: '0.3px',
  },
  tooltipChips: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 4,
  },
  tooltipChip: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 7px',
    borderRadius: 999,
    border: '1px solid transparent',
    fontSize: 10.5,
    fontWeight: 800,
  },
  tooltipHint: {
    color: UI_COLORS.textMuted,
    fontSize: 10.5,
    fontWeight: 600,
  },
  clusterPopup: {
    display: 'grid',
    gap: 8,
    width: 'min(80vw, 270px)',
    minWidth: 0,
  },
  popupHeaderRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  popupTitle: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 900,
  },
  clusterSummaryRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
  },
  clusterSummaryChip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    minHeight: 24,
    padding: '0 8px',
    borderRadius: 999,
    border: '1px solid transparent',
    fontSize: 11,
    fontWeight: 800,
  },
  clusterList: {
    display: 'grid',
    gap: 6,
    maxHeight: 210,
    overflowY: 'auto',
    paddingRight: 2,
  },
  clusterItemButton: {
    width: '100%',
    padding: '8px 10px',
    borderRadius: 8,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    fontSize: 12,
    fontWeight: 700,
    textAlign: 'left',
    cursor: 'pointer',
    display: 'grid',
    gap: 3,
  },
  clusterItemTitle: {
    color: UI_COLORS.text,
    fontSize: 12,
    fontWeight: 800,
    lineHeight: 1.35,
  },
  clusterItemMeta: {
    color: UI_COLORS.textMuted,
    fontSize: 11,
    lineHeight: 1.3,
  },
};
