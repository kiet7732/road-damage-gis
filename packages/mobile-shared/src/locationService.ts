import { Alert, Linking, Platform } from 'react-native';
import * as Location from 'expo-location';

export type CachedUserLocation = {
  latitude: number;
  longitude: number;
};

const MAX_LAST_KNOWN_AGE_MS = 120_000;
const USER_LOCATION_CACHE_TTL_MS = 30_000;

const raceWithTimeout = async <T,>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  try {
    return await Promise.race([promise.catch(() => null), timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
};

export const isValidGpsCoordinates = (
  latitude: unknown,
  longitude: unknown,
): latitude is number => {
  return (
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180 &&
    !(latitude === 0 && longitude === 0)
  );
};

export const normalizeGpsAccuracy = (rawAccuracy: unknown): number | null => {
  if (typeof rawAccuracy !== 'number' || !Number.isFinite(rawAccuracy) || rawAccuracy <= 0) {
    return null;
  }
  return Math.max(0.1, Math.round(rawAccuracy * 10) / 10);
};

let cachedUserLocation: CachedUserLocation | null = null;
let cachedUserLocationAt = 0;
let preloadPromise: Promise<CachedUserLocation | null> | null = null;

const toCachedUserLocation = (
  location: Location.LocationObject | Location.LocationObjectCoords | null | undefined,
): CachedUserLocation | null => {
  if (!location) {
    return null;
  }

  const coords = 'coords' in location ? location.coords : location;

  if (!isValidGpsCoordinates(coords.latitude, coords.longitude)) {
    return null;
  }

  return {
    latitude: coords.latitude,
    longitude: coords.longitude,
  };
};

export const getCachedUserLocation = (): CachedUserLocation | null => cachedUserLocation;

export const setCachedUserLocation = (location: CachedUserLocation | null): void => {
  cachedUserLocation = location;
  cachedUserLocationAt = location ? Date.now() : 0;
};

export interface LocationReadiness {
  permissionGranted: boolean;
  servicesEnabled: boolean;
  error?: string;
}

export interface EnsureLocationOptions {
  requestPermission?: boolean;
  promptAlert?: boolean;
  forceRefresh?: boolean;
}

/**
 * Đảm bảo ứng dụng có đủ quyền vị trí và dịch vụ định vị (GPS) đã được bật.
 * - Tự động xin quyền (requestForegroundPermissionsAsync) nếu chưa cấp.
 * - Trên Android: Tự động kích hoạt hộp thoại hệ thống yêu cầu bật GPS (enableNetworkProviderAsync) nếu GPS đang tắt.
 * - Nhắc nhở người dùng mở Cài đặt nếu quyền bị từ chối vĩnh viễn hoặc GPS vẫn bị tắt.
 */
export const ensureLocationReady = async (
  options: EnsureLocationOptions = {},
): Promise<LocationReadiness> => {
  const { promptAlert = false, requestPermission = true } = options;

  try {
    // 1. Kiểm tra và xin quyền vị trí nếu chưa có
    let permission = await Location.getForegroundPermissionsAsync().catch(() => null);

    if (!permission?.granted && requestPermission) {
      permission = await Location.requestForegroundPermissionsAsync().catch(() => null);
    }

    if (!permission?.granted) {
      if (promptAlert && Platform.OS !== 'web') {
        Alert.alert(
          'Yêu cầu quyền vị trí',
          'Ứng dụng Road Damage GIS cần quyền vị trí để định vị hư hỏng mặt đường và hiển thị các điểm phản ánh gần bạn.',
          [
            { text: 'Để sau', style: 'cancel' },
            {
              text: 'Mở Cài đặt',
              onPress: () => {
                void Linking.openSettings();
              },
            },
          ],
        );
      }
      return {
        permissionGranted: false,
        servicesEnabled: false,
        error: 'Chưa được cấp quyền truy cập vị trí.',
      };
    }

    // 2. Kiểm tra dịch vụ định vị GPS phần cứng của máy
    let servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);

    if (!servicesEnabled && Platform.OS === 'android') {
      try {
        await Location.enableNetworkProviderAsync();
        servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
      } catch {
        // Người dùng chọn không bật hoặc thiết bị không hỗ trợ
      }
    }

    if (!servicesEnabled) {
      if (promptAlert && Platform.OS !== 'web') {
        Alert.alert(
          'Chưa bật định vị GPS',
          'Thiết bị đang tắt vị trí (GPS). Vui lòng bật định vị để ứng dụng có thể lấy tọa độ hiện tại.',
          [
            { text: 'Để sau', style: 'cancel' },
            {
              text: 'Mở Cài đặt',
              onPress: () => {
                void Linking.openSettings();
              },
            },
          ],
        );
      }
      return {
        permissionGranted: true,
        servicesEnabled: false,
        error: 'Dịch vụ định vị GPS trên thiết bị đang tắt.',
      };
    }

    return {
      permissionGranted: true,
      servicesEnabled: true,
    };
  } catch (err) {
    return {
      permissionGranted: false,
      servicesEnabled: false,
      error: err instanceof Error ? err.message : 'Lỗi kiểm tra vị trí',
    };
  }
};

export const preloadUserLocation = async (
  options: EnsureLocationOptions = {},
): Promise<CachedUserLocation | null> => {
  if (preloadPromise && !options.forceRefresh) {
    return preloadPromise;
  }

  const currentPromise = (async () => {
    try {
      const readiness = await ensureLocationReady({
        requestPermission: options.requestPermission ?? true,
        promptAlert: options.promptAlert ?? false,
      });

      if (!readiness.permissionGranted) {
        return cachedUserLocation;
      }

      // Nếu yêu cầu làm mới trực tiếp (forceRefresh), ưu tiên lấy vị trí GPS thực tế trước
      if (options.forceRefresh && readiness.servicesEnabled) {
        const freshPos = await raceWithTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          5000,
        );
        const mappedFresh = toCachedUserLocation(freshPos);
        if (mappedFresh) {
          setCachedUserLocation(mappedFresh);
          return mappedFresh;
        }
      }

      // Lấy nhanh vị trí lưu gần nhất (chỉ chấp nhận trong ngưỡng MAX_LAST_KNOWN_AGE_MS)
      const lastKnownLocation = await Location.getLastKnownPositionAsync().catch(() => null);
      const lastKnownAgeMs =
        typeof lastKnownLocation?.timestamp === 'number'
          ? Date.now() - lastKnownLocation.timestamp
          : Number.POSITIVE_INFINITY;
      const mappedLastKnownLocation =
        lastKnownAgeMs >= -30_000 && lastKnownAgeMs <= MAX_LAST_KNOWN_AGE_MS
          ? toCachedUserLocation(lastKnownLocation)
          : null;

      if (mappedLastKnownLocation) {
        setCachedUserLocation(mappedLastKnownLocation);

        // Trả về ngay để UI không bị khựng, đồng thời cập nhật GPS mới ngầm
        if (readiness.servicesEnabled) {
          void (async () => {
            const freshPos = await raceWithTimeout(
              Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
              5000,
            );
            const mapped = toCachedUserLocation(freshPos);
            if (mapped) {
              setCachedUserLocation(mapped);
            }
          })();
        }

        return cachedUserLocation;
      }

      // Nếu máy chưa có vị trí gần đây: lấy nhanh vị trí Balanced/Low
      if (readiness.servicesEnabled) {
        const freshPos = await raceWithTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
          4000,
        );
        const mapped = toCachedUserLocation(freshPos);
        if (mapped) {
          setCachedUserLocation(mapped);
        }
      }

      return cachedUserLocation;
    } catch {
      return cachedUserLocation;
    } finally {
      if (preloadPromise === currentPromise) {
        preloadPromise = null;
      }
    }
  })();

  preloadPromise = currentPromise;
  return currentPromise;
};

export const getOrLoadUserLocation = async (
  options: EnsureLocationOptions = {},
): Promise<CachedUserLocation | null> => {
  const isCacheFresh =
    cachedUserLocation !== null &&
    cachedUserLocationAt > 0 &&
    Date.now() - cachedUserLocationAt < USER_LOCATION_CACHE_TTL_MS;

  if (isCacheFresh && !options.forceRefresh) {
    return cachedUserLocation;
  }

  return preloadUserLocation(options);
};

export interface DeviceLocationResult {
  latitude: number;
  longitude: number;
  accuracy: number;
  isMocked: boolean;
  timestamp?: number;
}

export const getDeviceCurrentLocation = async (
  accuracy: Location.Accuracy = Location.Accuracy.Highest,
  timeoutMs: number = 7000,
): Promise<DeviceLocationResult> => {
  const readiness = await ensureLocationReady({ requestPermission: true, promptAlert: true });
  if (!readiness.permissionGranted) {
    throw new Error('Cần cấp quyền truy cập vị trí để xác thực hiện trường.');
  }
  if (!readiness.servicesEnabled) {
    throw new Error('Vui lòng bật định vị GPS của thiết bị để xác thực hiện trường.');
  }

  const location = await raceWithTimeout(
    Location.getCurrentPositionAsync({ accuracy }),
    timeoutMs,
  );
  if (location?.coords && isValidGpsCoordinates(location.coords.latitude, location.coords.longitude)) {
    return {
      latitude: location.coords.latitude,
      longitude: location.coords.longitude,
      accuracy: normalizeGpsAccuracy(location.coords.accuracy) ?? 0,
      isMocked: Boolean(location.mocked),
      timestamp: location.timestamp,
    };
  }

  // Fallback only to a recent valid last-known position if real-time GPS timed out.
  const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
  const lastKnownAgeMs =
    typeof lastKnown?.timestamp === 'number' ? Date.now() - lastKnown.timestamp : Number.POSITIVE_INFINITY;
  if (
    lastKnown?.coords &&
    isValidGpsCoordinates(lastKnown.coords.latitude, lastKnown.coords.longitude) &&
    lastKnownAgeMs >= -30_000 &&
    lastKnownAgeMs <= MAX_LAST_KNOWN_AGE_MS
  ) {
    return {
      latitude: lastKnown.coords.latitude,
      longitude: lastKnown.coords.longitude,
      accuracy: normalizeGpsAccuracy(lastKnown.coords.accuracy) ?? 0,
      isMocked: Boolean(lastKnown.mocked),
      timestamp: lastKnown.timestamp,
    };
  }

  throw new Error('Không thể khóa tín hiệu GPS thiết bị. Vui lòng kiểm tra định vị và thử lại.');
};

export interface ExternalNavigationTarget {
  latitude: number;
  longitude: number;
  address?: string | null;
  label?: string | null;
}

/**
 * Mở Google Maps để điều hướng / chỉ đường (Turn-by-Turn Navigation & Directions)
 * trực tiếp từ vị trí hiện tại đến tọa độ điểm hư hỏng mặt đường.
 */
export const openGoogleMapsNavigation = async (
  target: ExternalNavigationTarget,
): Promise<boolean> => {
  const { latitude, longitude } = target;

  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    const errorMsg = 'Tọa độ GPS điểm hư hỏng không hợp lệ để chỉ đường.';
    console.warn('[GoogleMapsNavigation]', errorMsg, target);
    if (Platform.OS !== 'web') {
      Alert.alert('Chỉ đường Google Maps', errorMsg);
    }
    return false;
  }

  // Chuẩn hóa định dạng URL Google Maps Directions chính thức
  // Tự động kích hoạt tính năng dẫn đường (Directions) từ GPS hiện tại tới tọa độ đích
  const universalDirectionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}&travelmode=driving`;

  // Android Native Google Maps Navigation Intent (Điều hướng từng bước GPS thời gian thực)
  const androidNavUri = `google.navigation:q=${latitude},${longitude}&mode=d`;

  // iOS Schemes
  const iosGoogleMapsUri = `comgooglemaps://?daddr=${latitude},${longitude}&directionsmode=driving`;
  const iosAppleMapsUri = `maps://?daddr=${latitude},${longitude}&dirflg=d`;

  try {
    if (Platform.OS === 'android') {
      // 1. Thử mở trực tiếp chế độ GPS Turn-by-Turn của Google Maps trên Android
      try {
        await Linking.openURL(androidNavUri);
        return true;
      } catch {
        // Fallback: Mở Google Maps qua đường dẫn Universal Directions
        await Linking.openURL(universalDirectionsUrl);
        return true;
      }
    }

    if (Platform.OS === 'ios') {
      // 1. Thử mở ứng dụng Google Maps nếu máy iOS đã cài đặt
      try {
        const canOpenGpm = await Linking.canOpenURL(iosGoogleMapsUri);
        if (canOpenGpm) {
          await Linking.openURL(iosGoogleMapsUri);
          return true;
        }
      } catch {
        // bỏ qua
      }

      // 2. Thử mở Apple Maps dẫn đường
      try {
        const canOpenApple = await Linking.canOpenURL(iosAppleMapsUri);
        if (canOpenApple) {
          await Linking.openURL(iosAppleMapsUri);
          return true;
        }
      } catch {
        // bỏ qua
      }

      // 3. Fallback: Mở trình duyệt với liên kết chỉ đường Google Maps
      await Linking.openURL(universalDirectionsUrl);
      return true;
    }

    // Web Platform
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(universalDirectionsUrl, '_blank', 'noopener,noreferrer');
      return true;
    }

    await Linking.openURL(universalDirectionsUrl);
    return true;
  } catch (openErr) {
    console.warn('[GoogleMapsNavigation] Failed to launch navigation:', openErr);
    if (Platform.OS !== 'web') {
      Alert.alert(
        'Không thể mở Google Maps',
        'Vui lòng kiểm tra ứng dụng Google Maps hoặc kết nối mạng trên thiết bị.',
      );
    }
    return false;
  }
};

export const formatGpsCoordinates = (
  latitude?: number | null,
  longitude?: number | null,
  decimals = 6,
  fallback = 'Chưa xác định tọa độ',
): string => {
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return fallback;
  }

  return `${latitude.toFixed(decimals)}, ${longitude.toFixed(decimals)}`;
};
