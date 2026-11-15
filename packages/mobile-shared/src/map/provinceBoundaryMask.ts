import bbox from '@turf/bbox';
import mask from '@turf/mask';
import type { ProvinceBoundaryGeoJson } from './RoadDamageMapView.types';

const SEA_OUTER_MASK_FEATURE = {
  type: 'Feature' as const,
  properties: {},
  geometry: {
    type: 'Polygon' as const,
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

export function buildProvinceMaskGeoJson(
  provinceBoundary?: ProvinceBoundaryGeoJson | null,
): any | null {
  if (
    !provinceBoundary ||
    !Array.isArray(provinceBoundary.features) ||
    provinceBoundary.features.length === 0
  ) {
    return null;
  }

  try {
    return mask(provinceBoundary as any, SEA_OUTER_MASK_FEATURE as any);
  } catch {
    return null;
  }
}

export function extractProvinceBounds(
  provinceBoundary?: ProvinceBoundaryGeoJson | null,
): [number, number, number, number] | null {
  if (
    !provinceBoundary ||
    !Array.isArray(provinceBoundary.features) ||
    provinceBoundary.features.length === 0
  ) {
    return null;
  }

  if (Array.isArray(provinceBoundary.bbox) && provinceBoundary.bbox.length >= 4) {
    const [minLng, minLat, maxLng, maxLat] = provinceBoundary.bbox;
    if (
      Number.isFinite(minLng) &&
      Number.isFinite(minLat) &&
      Number.isFinite(maxLng) &&
      Number.isFinite(maxLat)
    ) {
      return [minLng, minLat, maxLng, maxLat];
    }
  }

  try {
    const [minLng, minLat, maxLng, maxLat] = bbox(provinceBoundary as any);
    if (
      Number.isFinite(minLng) &&
      Number.isFinite(minLat) &&
      Number.isFinite(maxLng) &&
      Number.isFinite(maxLat)
    ) {
      return [minLng, minLat, maxLng, maxLat];
    }
  } catch {
    return null;
  }

  return null;
}

export function isPointWithinBBox(
  latitude: number,
  longitude: number,
  bounds?: [number, number, number, number] | null,
): boolean {
  if (!bounds) return true;
  const [minLng, minLat, maxLng, maxLat] = bounds;
  return (
    latitude >= minLat &&
    latitude <= maxLat &&
    longitude >= minLng &&
    longitude <= maxLng
  );
}
