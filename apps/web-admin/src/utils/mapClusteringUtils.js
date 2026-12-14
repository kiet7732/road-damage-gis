import L from 'leaflet';
import { DAMAGE_TYPES, getStatusColor } from '../constants/statusColors';

export const DEFAULT_ZOOM = 12;
export const MIN_ZOOM = 6;
export const MAX_ZOOM = 18;
export const MIN_VISIBLE_ZOOM = 8;
export const VIEWPORT_DEBOUNCE_MS = 550;
export const CLUSTER_STATUS_ORDER = ['pending', 'processing', 'new', 'repaired', 'rejected'];
export const COLLISION_THRESHOLD_PX = 46;
export const DETAIL_ZOOM = 16;

const MAX_ICON_CACHE_SIZE = 400;
const pointIconCache = new Map();
const clusterIconCache = new Map();

const setBoundedCache = (cache, key, value) => {
  if (cache.size >= MAX_ICON_CACHE_SIZE) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
};

export function normalizeClusterStatus(rawStatus) {
  const normalized = String(rawStatus || 'pending').trim().toLowerCase();
  if (normalized === 'pending_verification' || normalized === 'pending') {
    return 'pending';
  }
  if (normalized === 'in_progress' || normalized === 'processing') {
    return 'processing';
  }
  if (normalized === 'resolved' || normalized === 'repaired' || normalized === 'completed') {
    return 'repaired';
  }
  if (normalized === 'rejected') {
    return 'rejected';
  }
  if (normalized === 'new') {
    return 'new';
  }
  return 'pending';
}

const hexToRgba = (hex, alpha) => {
  const cleaned = String(hex || '#075DBB').replace('#', '').trim();
  const full = cleaned.length === 3
    ? cleaned.split('').map((c) => c + c).join('')
    : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(7, 93, 187, ${alpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
};

export const getCollisionThresholdForZoom = (zoom) => {
  if (zoom <= 9) return 54;
  if (zoom <= 12) return 48;
  if (zoom <= 14) return 42;
  return 34;
};

export const createPointIcon = (status, damageType, isSelected = false) => {
  const normalizedStatus = normalizeClusterStatus(status);
  const resolvedDamageType = damageType && DAMAGE_TYPES[damageType] ? damageType : 'D40';
  const cacheKey = `${normalizedStatus}:${resolvedDamageType}:${isSelected ? 1 : 0}`;
  const cached = pointIconCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const tone = getStatusColor(status);
  const damageTone = DAMAGE_TYPES[resolvedDamageType] || DAMAGE_TYPES.D40;
  const width = isSelected ? 30 : 26;
  const height = isSelected ? 38 : 34;
  const anchorX = width / 2;
  const anchorY = height - 2;
  const ring = isSelected ? '0 0 0 8px rgba(7, 93, 187, 0.22),' : '';

  const icon = L.divIcon({
    className: 'road-admin-gis-marker',
    html: `
      <div class="road-marker-pin" style="
        position: relative;
        width: ${width}px;
        height: ${height}px;
        transform: ${isSelected ? 'scale(1.08)' : 'scale(1)'};
        transition: transform 140ms ease;
      ">
        <div style="
          position: absolute;
          inset: 0;
          clip-path: path('M 15 34 C 12 29, 2 22, 2 14 C 2 6.5, 8 1, 15 1 C 22 1, 28 6.5, 28 14 C 28 22, 18 29, 15 34 Z');
          background: ${tone.text};
          box-shadow: ${ring} 0 8px 20px rgba(15, 23, 42, 0.30);
        "></div>
        <div style="
          position: absolute;
          left: 50%;
          top: 47%;
          transform: translate(-50%, -50%);
          width: ${isSelected ? 16 : 14}px;
          height: ${isSelected ? 16 : 14}px;
          border-radius: 999px;
          background: ${damageTone.color};
          border: 3px solid #ffffff;
          box-sizing: border-box;
        "></div>
        <div style="
          position: absolute;
          right: ${isSelected ? '1px' : '0px'};
          top: ${isSelected ? '2px' : '3px'};
          width: ${isSelected ? 9 : 8}px;
          height: ${isSelected ? 9 : 8}px;
          border-radius: 999px;
          background: #ffffff;
          border: 2px solid ${tone.text};
          box-sizing: border-box;
        "></div>
      </div>
    `,
    iconSize: [width, height],
    iconAnchor: [anchorX, anchorY],
    popupAnchor: [0, -18],
  });

  setBoundedCache(pointIconCache, cacheKey, icon);
  return icon;
};

const buildStatusConicGradient = (statusCounts, fallbackColor) => {
  if (!statusCounts || typeof statusCounts !== 'object') {
    return null;
  }
  const entries = CLUSTER_STATUS_ORDER
    .map((status) => ({
      status,
      count: Number(statusCounts[status] || 0),
      color: getStatusColor(status).text,
    }))
    .filter((entry) => entry.count > 0);

  if (entries.length <= 1) {
    return null;
  }

  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  if (total <= 0) {
    return null;
  }

  let cursor = 0;
  const stops = entries.map((entry) => {
    const start = cursor;
    const pct = (entry.count / total) * 100;
    cursor += pct;
    return `${entry.color} ${start.toFixed(1)}% ${Math.min(100, cursor).toFixed(1)}%`;
  });

  return `conic-gradient(${stops.join(', ') || fallbackColor})`;
};

export const createClusterIcon = (count, dominantStatus, options = {}) => {
  const safeCount = Math.max(1, Number(count) || 1);
  const normalizedStatus = normalizeClusterStatus(dominantStatus);
  const isServerCluster = Boolean(options?.isServerCluster);
  const statusCounts = options?.statusCounts || null;

  const displayLabel = safeCount > 999 ? '999+' : String(safeCount);
  const sizeTier = safeCount >= 100 ? 'xl' : safeCount >= 50 ? 'lg' : safeCount >= 10 ? 'md' : 'sm';
  const outerSize = sizeTier === 'xl' ? 44 : sizeTier === 'lg' ? 40 : sizeTier === 'md' ? 36 : 30;
  const innerSize = sizeTier === 'xl' ? 34 : sizeTier === 'lg' ? 30 : sizeTier === 'md' ? 26 : 22;
  const fontSize =
    displayLabel.length >= 4
      ? 9.5
      : displayLabel.length === 3
        ? 10.5
        : sizeTier === 'lg'
          ? 11.5
          : 11;

  const countsSig = statusCounts
    ? CLUSTER_STATUS_ORDER.map((s) => `${s}:${statusCounts[s] || 0}`).join('|')
    : '';
  const cacheKey = `${displayLabel}:${normalizedStatus}:${sizeTier}:${isServerCluster ? 1 : 0}:${countsSig}`;
  const cached = clusterIconCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const tone = getStatusColor(normalizedStatus);
  const primaryColor = isServerCluster ? '#DC2626' : tone.text;
  const haloColor = hexToRgba(primaryColor, isServerCluster ? 0.22 : 0.18);
  const ringBorder = isServerCluster
    ? `1.5px dashed ${hexToRgba('#DC2626', 0.65)}`
    : `1px solid ${hexToRgba(primaryColor, 0.34)}`;
  const conicRing = !isServerCluster ? buildStatusConicGradient(statusCounts, primaryColor) : null;
  const ringPad = conicRing ? 2 : 0;
  const ringWrapperSize = innerSize + ringPad * 2;

  const hotspotDot = isServerCluster
    ? `<span style="
        position: absolute;
        top: 0px;
        right: 0px;
        width: 8px;
        height: 8px;
        border-radius: 999px;
        background: #F59E0B;
        border: 1.5px solid #ffffff;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.3);
      "></span>`
    : '';

  const icon = L.divIcon({
    className: 'road-admin-gis-cluster',
    html: `
      <div class="road-cluster-shell" style="
        position: relative;
        width: ${outerSize}px;
        height: ${outerSize}px;
        border-radius: 999px;
        display: grid;
        place-items: center;
        background: ${haloColor};
        border: ${ringBorder};
        box-sizing: border-box;
        transition: transform 150ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 150ms ease;
      ">
        <div style="
          width: ${ringWrapperSize}px;
          height: ${ringWrapperSize}px;
          border-radius: 999px;
          display: grid;
          place-items: center;
          background: ${conicRing || 'transparent'};
          box-shadow: 0 3px 10px rgba(15, 23, 42, 0.22);
        ">
          <div style="
            width: ${innerSize}px;
            height: ${innerSize}px;
            border-radius: 999px;
            display: grid;
            place-items: center;
            background: ${primaryColor};
            color: #ffffff;
            border: ${conicRing ? '1.5px' : '2px'} solid #ffffff;
            box-sizing: border-box;
            font-size: ${fontSize}px;
            font-weight: 800;
            font-variant-numeric: tabular-nums;
            letter-spacing: -0.2px;
            line-height: 1;
          ">${displayLabel}</div>
        </div>
        ${hotspotDot}
      </div>
    `,
    iconSize: [outerSize, outerSize],
    iconAnchor: [outerSize / 2, outerSize / 2],
    popupAnchor: [0, -(outerSize / 2) + 2],
  });

  setBoundedCache(clusterIconCache, cacheKey, icon);
  return icon;
};

export function summarizeClusterStatuses(items) {
  const counts = (items || []).reduce((accumulator, item) => {
    const status = normalizeClusterStatus(item?.status);
    accumulator[status] = (accumulator[status] || 0) + 1;
    return accumulator;
  }, {});

  const dominantStatus =
    CLUSTER_STATUS_ORDER.reduce((bestStatus, status) => {
      if (!bestStatus) {
        return counts[status] ? status : null;
      }

      return (counts[status] || 0) > (counts[bestStatus] || 0) ? status : bestStatus;
    }, null) || 'pending';

  return {
    dominantStatus,
    counts,
  };
}

export function projectToPixel(lat, lng, zoom) {
  const sinY = Math.sin((lat * Math.PI) / 180);
  const clampedSinY = Math.min(Math.max(sinY, -0.9999), 0.9999);
  const scale = 256 * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + clampedSinY) / (1 - clampedSinY)) / (4 * Math.PI)) * scale;
  return { x, y };
}

export function pixelDistance(lat1, lng1, lat2, lng2, zoom) {
  const p1 = projectToPixel(lat1, lng1, zoom);
  const p2 = projectToPixel(lat2, lng2, zoom);
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Tách các điểm trùng hoặc gần trùng tọa độ (~5m) theo vòng xoắn đồng tâm
 * để mọi marker đều thấy rõ và bấm được khi zoom >= DETAIL_ZOOM.
 */
function spiderfyPoints(points) {
  const buckets = new Map();
  const validPoints = [];

  for (const point of points) {
    const latVal = Number(point?.latitude);
    const lngVal = Number(point?.longitude);
    if (!Number.isFinite(latVal) || !Number.isFinite(lngVal)) {
      continue;
    }
    // ~5.5m cell bucket để gom cả điểm lệch nhau 1-4m do sai số GPS
    const bucketKey = `${Math.round(latVal / 0.00005)}:${Math.round(lngVal / 0.00005)}`;
    const group = buckets.get(bucketKey) || [];
    group.push({ point, latVal, lngVal });
    buckets.set(bucketKey, group);
    validPoints.push({ point, latVal, lngVal, bucketKey });
  }

  const expanded = [];
  const emittedBuckets = new Set();

  for (const entry of validPoints) {
    if (emittedBuckets.has(entry.bucketKey)) {
      continue;
    }
    emittedBuckets.add(entry.bucketKey);

    const group = buckets.get(entry.bucketKey) || [];
    if (group.length === 1) {
      const { point, latVal, lngVal } = group[0];
      expanded.push({
        type: 'point',
        id: point.id,
        latitude: latVal,
        longitude: lngVal,
        status: point.status,
        damage_type: point.damage_type,
        count: 1,
        items: [point],
      });
      continue;
    }

    const originLat = group.reduce((sum, item) => sum + item.latVal, 0) / group.length;
    const originLng = group.reduce((sum, item) => sum + item.lngVal, 0) / group.length;
    const lngScale = Math.max(0.35, Math.cos((originLat * Math.PI) / 180));

    group.forEach(({ point }, idx) => {
      // Vòng 0: 6 điểm, Vòng 1: 10 điểm, Vòng 2: 14 điểm...
      let ring = 0;
      let indexInRing = idx;
      let capacity = Math.min(group.length, 6);
      while (indexInRing >= capacity) {
        indexInRing -= capacity;
        ring += 1;
        capacity = 6 + ring * 4;
      }

      const radiusDeg = 0.000055 * (ring + 1);
      const angleOffset = ring % 2 === 1 ? Math.PI / capacity : 0;
      const angle = (indexInRing * 2 * Math.PI) / capacity + angleOffset;
      const lat = originLat + Math.sin(angle) * radiusDeg;
      const lng = originLng + (Math.cos(angle) * radiusDeg) / lngScale;

      expanded.push({
        type: 'point',
        id: point.id,
        latitude: lat,
        longitude: lng,
        originLatitude: originLat,
        originLongitude: originLng,
        isSpiderfied: true,
        status: point.status,
        damage_type: point.damage_type,
        count: 1,
        items: [point],
      });
    });
  }

  return expanded;
}

/**
 * Hợp nhất các cụm/điểm còn chồng chéo pixel sau lượt gom đầu tiên
 * để đảm bảo không bao giờ có 2 bong bóng cụm đè lên nhau trên màn hình.
 */
function mergeOverlappingEntities(entities, zoom, thresholdPx) {
  let working = entities.map((item) => ({
    ...item,
    _px: projectToPixel(item.latitude, item.longitude, zoom),
  }));

  for (let pass = 0; pass < 3; pass += 1) {
    let mergedAny = false;
    const next = [];
    const consumed = new Set();

    for (let i = 0; i < working.length; i += 1) {
      if (consumed.has(i)) continue;
      let current = working[i];

      for (let j = i + 1; j < working.length; j += 1) {
        if (consumed.has(j)) continue;
        const candidate = working[j];
        const dx = current._px.x - candidate._px.x;
        const dy = current._px.y - candidate._px.y;
        const dist = Math.sqrt(dx * dx + dy * dy);
        // Hai cụm lớn cần khoảng cách tối thiểu rộng hơn một chút để không chạm viền
        const pairThreshold =
          current.count > 1 && candidate.count > 1 ? thresholdPx * 1.12 : thresholdPx;

        if (dist <= pairThreshold) {
          consumed.add(j);
          mergedAny = true;
          const totalCount = current.count + candidate.count;
          const mergedLat = (current.latitude * current.count + candidate.latitude * candidate.count) / totalCount;
          const mergedLng = (current.longitude * current.count + candidate.longitude * candidate.count) / totalCount;
          const mergedItems = [...(current.items || []), ...(candidate.items || [])];
          current = {
            type: 'cluster',
            id: `cluster-${mergedItems[0]?.id || current.id}-${totalCount}`,
            latitude: mergedLat,
            longitude: mergedLng,
            count: totalCount,
            items: mergedItems,
            isServerCluster: Boolean(current.isServerCluster && candidate.isServerCluster),
            _px: projectToPixel(mergedLat, mergedLng, zoom),
          };
        }
      }

      next.push(current);
    }

    working = next;
    if (!mergedAny) break;
  }

  return working.map(({ _px, ...rest }) => rest);
}

export function buildScreenClusters(points, zoom) {
  if (zoom < MIN_VISIBLE_ZOOM || !Array.isArray(points) || points.length === 0) {
    return [];
  }

  if (zoom >= DETAIL_ZOOM) {
    return spiderfyPoints(points);
  }

  const thresholdPx = getCollisionThresholdForZoom(zoom);
  const clusters = [];

  for (const point of points) {
    const lat = Number(point?.latitude);
    const lng = Number(point?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      continue;
    }

    const ptPx = projectToPixel(lat, lng, zoom);
    let minDistance = Infinity;
    let targetIndex = -1;

    for (let i = 0; i < clusters.length; i += 1) {
      const existing = clusters[i];
      const dx = ptPx.x - existing._px.x;
      const dy = ptPx.y - existing._px.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist <= thresholdPx && dist < minDistance) {
        minDistance = dist;
        targetIndex = i;
      }
    }

    if (targetIndex >= 0) {
      const target = clusters[targetIndex];
      const targetCount = target.items.length;
      const newTotalCount = targetCount + 1;

      target.latitude = (target.latitude * targetCount + lat) / newTotalCount;
      target.longitude = (target.longitude * targetCount + lng) / newTotalCount;
      target._px = projectToPixel(target.latitude, target.longitude, zoom);
      target.items.push(point);
      target.type = 'cluster';
      target.count = newTotalCount;
      target.id = `cluster-${target.items[0].id}-${newTotalCount}`;
    } else {
      clusters.push({
        type: 'point',
        id: point.id,
        latitude: lat,
        longitude: lng,
        status: point.status,
        damage_type: point.damage_type,
        count: 1,
        items: [point],
        _px: ptPx,
      });
    }
  }

  return mergeOverlappingEntities(clusters, zoom, thresholdPx);
}

export function normalizeServerClustersForViewport(serverClusters, zoom) {
  if (!Array.isArray(serverClusters) || serverClusters.length === 0) {
    return [];
  }

  const entities = [];
  serverClusters.forEach((sc, idx) => {
    if (sc.cluster_id !== null && sc.cluster_id !== undefined && sc.count > 1) {
      const rawLat = sc.center_latitude ?? sc.centroid_geojson?.coordinates?.[1];
      const rawLng = sc.center_longitude ?? sc.centroid_geojson?.coordinates?.[0];
      const lat = rawLat !== null && rawLat !== undefined && rawLat !== '' ? Number(rawLat) : NaN;
      const lng = rawLng !== null && rawLng !== undefined && rawLng !== '' ? Number(rawLng) : NaN;
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        entities.push({
          type: 'cluster',
          id: `dbscan-cluster-${sc.cluster_id ?? idx}`,
          latitude: lat,
          longitude: lng,
          count: sc.count,
          items:
            Array.isArray(sc.items) && sc.items.length > 0
              ? sc.items
              : Array(sc.count).fill({ status: 'pending' }),
          isServerCluster: true,
        });
      }
    } else if (Array.isArray(sc.items) && sc.items.length === 1) {
      const single = sc.items[0];
      const sLat = single?.latitude !== null && single?.latitude !== undefined && single?.latitude !== '' ? Number(single.latitude) : NaN;
      const sLng = single?.longitude !== null && single?.longitude !== undefined && single?.longitude !== '' ? Number(single.longitude) : NaN;
      if (Number.isFinite(sLat) && Number.isFinite(sLng)) {
        entities.push({
          type: 'point',
          id: single.id,
          latitude: sLat,
          longitude: sLng,
          status: single.status,
          damage_type: single.damage_type,
          created_at: single.created_at,
          count: 1,
          items: [single],
        });
      }
    } else if (Array.isArray(sc.noise_points)) {
      sc.noise_points.forEach((np) => {
        const npLat = np?.latitude !== null && np?.latitude !== undefined && np?.latitude !== '' ? Number(np.latitude) : NaN;
        const npLng = np?.longitude !== null && np?.longitude !== undefined && np?.longitude !== '' ? Number(np.longitude) : NaN;
        if (Number.isFinite(npLat) && Number.isFinite(npLng)) {
          entities.push({
            type: 'point',
            id: np.id,
            latitude: npLat,
            longitude: npLng,
            status: np.status,
            damage_type: np.damage_type,
            created_at: np.created_at,
            count: 1,
            items: [np],
          });
        }
      });
    }
  });

  // Nếu zoom ra rất xa (< 13), tránh các cụm DBSCAN gần nhau chồng đè lên nhau
  if (zoom < 13 && entities.length > 1) {
    return mergeOverlappingEntities(entities, zoom, Math.max(44, getCollisionThresholdForZoom(zoom)));
  }

  return entities;
}
