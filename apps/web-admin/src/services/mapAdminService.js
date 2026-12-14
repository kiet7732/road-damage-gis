import { ApiClientError, api, getApiBaseURL } from '../../../../packages/api-client/src';

const DEFAULT_MAP_LIMIT = 1500;

export const DEFAULT_GIS_CENTER = {
  latitude: 10.9805,
  longitude: 106.6719,
  zoom: 12,
};

export function getMapErrorMessage(error) {
  if (error instanceof ApiClientError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'Không thể kết nối tới máy chủ. Vui lòng kiểm tra mạng rồi thử lại.';
    }

    if (error.code === 'TIMEOUT_ERROR') {
      return 'Máy chủ phản hồi chậm. Vui lòng thử lại sau ít phút.';
    }

    if (error.status === 401) {
      return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    }

    if (error.status === 403) {
      return 'Tài khoản hiện tại không có quyền xem bản đồ quản lý.';
    }

    if (error.status >= 500) {
      return 'Máy chủ đang tạm gián đoạn. Vui lòng thử lại sau.';
    }

    return error.message || 'Không thể tải dữ liệu bản đồ. Vui lòng thử lại.';
  }

  return 'Không thể tải dữ liệu bản đồ. Vui lòng thử lại.';
}

const mapGeoJsonFeatureToMapItem = (feature) => {
  const coordinates = feature?.geometry?.coordinates;
  const properties = feature?.properties;

  if (!coordinates || coordinates.length < 2 || !properties?.id) {
    return null;
  }

  const [longitude, latitude] = coordinates;

  return {
    id: properties.id,
    image_url: properties.image_url,
    thumbnail_url: properties.thumbnail_url || null,
    latitude,
    longitude,
    gps_accuracy: properties.gps_accuracy,
    note: properties.note,
    status: properties.status,
    ai_status: properties.ai_status || null,
    damage_type: properties.damage_type,
    damage_label: properties.damage_label,
    road_name: properties.road_name || null,
    ward: properties.ward || null,
    district: properties.district || null,
    province: properties.province || null,
    formatted_address: properties.formatted_address || null,
    corrected_damage_type: properties.corrected_damage_type,
    is_ai_overridden: Boolean(properties.is_ai_overridden),
    confidence: properties.confidence,
    field_priority: properties.field_priority || null,
    priority_assessment: properties.priority_assessment || null,
    created_at: properties.created_at,
    updated_at: properties.updated_at,
  };
};

let cachedHierarchy = null;
let cachedHierarchyPromise = null;
let cachedHierarchyScopeKey = null;

export async function fetchAdministrativeHierarchy(scopeKey = '') {
  if (cachedHierarchy && cachedHierarchyScopeKey === scopeKey) {
    return cachedHierarchy;
  }
  if (cachedHierarchyPromise && cachedHierarchyScopeKey === scopeKey) {
    return cachedHierarchyPromise;
  }

  cachedHierarchyScopeKey = scopeKey;
  cachedHierarchyPromise = api
    .get('/gis/administrative-hierarchy')
    .then((response) => {
      cachedHierarchy = response;
      cachedHierarchyPromise = null;
      return response;
    })
    .catch((err) => {
      cachedHierarchyPromise = null;
      throw err;
    });

  return cachedHierarchyPromise;
}

const provinceBoundaryCache = new Map();
const wardBoundariesCache = new Map();

export function clearMapAdminCaches() {
  cachedHierarchy = null;
  cachedHierarchyPromise = null;
  cachedHierarchyScopeKey = null;
  provinceBoundaryCache.clear();
  wardBoundariesCache.clear();
}

export async function fetchProvinceBoundaryGis(province) {
  const normalizedKey = (province || '').trim();
  if (!normalizedKey) {
    return null;
  }
  if (provinceBoundaryCache.has(normalizedKey)) {
    return provinceBoundaryCache.get(normalizedKey);
  }
  const response = await api.get('/gis/boundaries/province', {
    params: { province: normalizedKey },
  });
  if (response && Array.isArray(response.features) && response.features.length > 0) {
    provinceBoundaryCache.set(normalizedKey, response);
  }
  return response;
}

export async function fetchWardBoundariesGis(province, ward = '') {
  const normalizedProv = (province || '').trim();
  const normalizedWard = (ward || '').trim();
  if (!normalizedProv) {
    return null;
  }
  const cacheKey = `${normalizedProv}::${normalizedWard}`;
  if (wardBoundariesCache.has(cacheKey)) {
    return wardBoundariesCache.get(cacheKey);
  }
  const params = { province: normalizedProv };
  if (normalizedWard) {
    params.ward = normalizedWard;
  }
  const response = await api.get('/gis/boundaries/wards', { params });
  if (response && Array.isArray(response.features)) {
    wardBoundariesCache.set(cacheKey, response);
  }
  return response;
}

export async function fetchReportClustersGis({
  eps = 0.003,
  minPoints = 2,
  status = '',
  damageType = '',
  periodDays = '',
  province = '',
  district = '',
  ward = '',
  roadName = '',
} = {}) {
  const params = {
    eps,
    min_points: minPoints,
  };

  if (status) {
    params.status = status;
  }
  if (damageType) {
    params.damage_type = damageType;
  }
  if (periodDays) {
    params.period_days = Number(periodDays);
  }
  if (province?.trim()) {
    params.province = province.trim();
  }
  if (district?.trim()) {
    params.district = district.trim();
  }
  if (ward?.trim()) {
    params.ward = ward.trim();
  }
  if (roadName?.trim()) {
    params.road_name = roadName.trim();
  }

  const response = await api.get('/gis/reports/clusters', { params });
  return Array.isArray(response) ? response : [];
}

export async function fetchAdminReportsGis({
  status = '',
  damageType = '',
  periodDays = '',
  province = '',
  district = '',
  ward = '',
  roadName = '',
  bounds = null,
  limit = DEFAULT_MAP_LIMIT,
} = {}) {
  const params = {
    limit,
  };

  if (status) {
    params.status = status;
  }

  if (damageType) {
    params.damage_type = damageType;
  }

  if (periodDays) {
    params.period_days = Number(periodDays);
  }

  if (province?.trim()) {
    params.province = province.trim();
  }

  if (district?.trim()) {
    params.district = district.trim();
  }

  if (ward?.trim()) {
    params.ward = ward.trim();
  }

  if (roadName?.trim()) {
    params.road_name = roadName.trim();
  }

  if (bounds?.southWest && bounds?.northEast && bounds.isExplicitViewportOnly) {
    params.min_latitude = bounds.southWest.lat;
    params.max_latitude = bounds.northEast.lat;
    params.min_longitude = bounds.southWest.lng;
    params.max_longitude = bounds.northEast.lng;
  }

  const response = await api.get('/admin/gis/reports', { params });
  const features = Array.isArray(response?.features) ? response.features : [];
  const items = features
    .map(mapGeoJsonFeatureToMapItem)
    .filter(Boolean);

  return {
    items,
    total: Number.isFinite(response?.matched_total) ? response.matched_total : 0,
    bbox: response?.bbox || null,
    queryBBox: response?.query_bbox || null,
    pendingCount: Number.isFinite(response?.pending_count) ? response.pending_count : 0,
    processingCount: Number.isFinite(response?.processing_count) ? response.processing_count : 0,
    repairedCount: Number.isFinite(response?.repaired_count) ? response.repaired_count : 0,
    topDamageType: response?.top_damage_type || null,
    topDamageLabel: response?.top_damage_label || null,
  };
}

export function getMapImageUrl(imageUrl) {
  if (!imageUrl) {
    return '';
  }

  if (/^https?:\/\//i.test(imageUrl)) {
    return imageUrl;
  }

  const apiBaseUrl = getApiBaseURL();
  const apiOrigin = apiBaseUrl.replace(/\/api\/?$/, '');

  return `${apiOrigin}${imageUrl.startsWith('/') ? imageUrl : `/${imageUrl}`}`;
}

export async function fetchRoadRestrictions(params = {}) {
  const query = {};
  if (params.province) query.province = params.province;
  if (params.district) query.district = params.district;
  if (typeof params.isActive === 'boolean') query.is_active = params.isActive;
  if (params.restrictionType) query.restriction_type = params.restrictionType;

  const response = await api.get('/gis/road-restrictions', { params: query });
  return {
    total: response?.total || 0,
    items: Array.isArray(response?.items) ? response.items : [],
  };
}

export async function createRoadRestriction(payload) {
  return await api.post('/gis/road-restrictions', payload);
}

export async function updateRoadRestriction(restrictionId, payload) {
  return await api.put(`/gis/road-restrictions/${restrictionId}`, payload);
}

export async function updateRoadRestrictionStatus(restrictionId, isActive) {
  return await api.patch(`/gis/road-restrictions/${restrictionId}/status`, {
    is_active: Boolean(isActive),
  });
}

export async function deleteRoadRestriction(restrictionId) {
  return await api.delete(`/gis/road-restrictions/${restrictionId}`);
}

export async function snapRoadPoint({ latitude, longitude }) {
  return await api.post('/gis/road-restrictions/snap', {
    latitude,
    longitude,
  });
}

export async function previewRoadRestrictionRoute({
  startLatitude,
  startLongitude,
  endLatitude,
  endLongitude,
}) {
  return await api.post('/gis/road-restrictions/preview-route', {
    start_latitude: startLatitude,
    start_longitude: startLongitude,
    end_latitude: endLatitude,
    end_longitude: endLongitude,
  });
}

