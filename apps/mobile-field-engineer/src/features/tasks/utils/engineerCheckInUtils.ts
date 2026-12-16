import type * as Location from 'expo-location';
import { isValidGpsCoordinates, normalizeGpsAccuracy } from '../../../shared/mobileShared';

export const MAX_GPS_ACCURACY_METERS = 20;
export const DISTANCE_OK_METERS = 30;

export type LivePositionState = {
  latitude: number;
  longitude: number;
  accuracy: number;
  capturedAt: string;
  distanceMeters: number;
  quality: 'valid' | 'invalid';
  warningText: string | null;
  isMocked: boolean;
};

export function calculateDistanceMeters(
  fromLatitude: number,
  fromLongitude: number,
  toLatitude: number,
  toLongitude: number,
): number {
  const earthRadiusMeters = 6_371_000;
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLatitude = toRadians(toLatitude - fromLatitude);
  const deltaLongitude = toRadians(toLongitude - fromLongitude);
  const fromLatitudeRadians = toRadians(fromLatitude);
  const toLatitudeRadians = toRadians(toLatitude);

  const haversine =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(fromLatitudeRadians) * Math.cos(toLatitudeRadians) * Math.sin(deltaLongitude / 2) ** 2;

  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

export function getCheckinQuality(distanceMeters: number, gpsAccuracy: number): 'valid' | 'invalid' {
  if (
    Number.isFinite(distanceMeters) &&
    Number.isFinite(gpsAccuracy) &&
    gpsAccuracy > 0 &&
    distanceMeters <= DISTANCE_OK_METERS &&
    gpsAccuracy <= MAX_GPS_ACCURACY_METERS
  ) {
    return 'valid';
  }

  return 'invalid';
}

export function getCheckinWarningText(distanceMeters: number, gpsAccuracy: number): string | null {
  if (!Number.isFinite(distanceMeters) || !Number.isFinite(gpsAccuracy) || gpsAccuracy <= 0) {
    return 'Chưa xác định được độ chính xác tín hiệu GPS. Vui lòng đợi thiết bị khóa vị trí ổn định hơn.';
  }

  if (distanceMeters > DISTANCE_OK_METERS) {
    return `Từ chối thao tác: Bạn đang cách điểm hư hỏng ${Math.round(
      distanceMeters,
    )}m (vượt quá bán kính cho phép 30m). Vui lòng di chuyển đến gần vị trí hư hỏng để tiếp tục.`;
  }

  if (gpsAccuracy > MAX_GPS_ACCURACY_METERS) {
    return `Độ chính xác GPS hiện tại là ±${Math.round(
      gpsAccuracy,
    )}m, vượt ngưỡng cho phép ±${MAX_GPS_ACCURACY_METERS}m. Vui lòng đợi tín hiệu GPS ổn định hơn.`;
  }

  return null;
}

export function buildLivePositionState(
  coords: Location.LocationObjectCoords,
  isMocked: boolean,
  targetGps?: { latitude: number; longitude: number } | null,
): LivePositionState {
  const normalizedAccuracy = normalizeGpsAccuracy(coords.accuracy) ?? 0;
  const hasValidCoords = isValidGpsCoordinates(coords.latitude, coords.longitude);
  const distance =
    hasValidCoords && targetGps
      ? calculateDistanceMeters(coords.latitude, coords.longitude, targetGps.latitude, targetGps.longitude)
      : Number.POSITIVE_INFINITY;
  const quality = hasValidCoords ? getCheckinQuality(distance, normalizedAccuracy) : 'invalid';
  const warningText = hasValidCoords
    ? getCheckinWarningText(distance, normalizedAccuracy)
    : 'Tọa độ GPS hiện tại không hợp lệ. Vui lòng thử lấy lại vị trí.';

  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
    accuracy: normalizedAccuracy,
    capturedAt: new Date().toISOString(),
    distanceMeters: hasValidCoords && targetGps ? distance : 0,
    quality,
    warningText,
    isMocked,
  };
}
