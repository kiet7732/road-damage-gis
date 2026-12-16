import { useFocusEffect } from '@react-navigation/native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { File as ExpoFile } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { ActivityIndicator, Alert, AppState, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import AppButton from '../../components/AppButton';
import AppIcon from '../../components/AppIcon';
import { colors, iconSize, radius, spacing } from '../../constants/theme';
import {
  checkRestrictedZone,
  MAX_GPS_ACCURACY_METERS,
  MAX_REPORT_IMAGE_DIMENSION,
} from '../../services/reportService';
import {
  ensureLocationReady,
  formatGpsCoordinates,
  isValidGpsCoordinates,
  normalizeGpsAccuracy,
} from '../../services/locationService';
import { embedGisExifToPhoto } from '../../services/exifService';
import type { GpsLocation, RootStackParamList } from '../../types/navigation';
import FocusFrame from './components/FocusFrame';

type CameraScreenProps = NativeStackScreenProps<RootStackParamList, 'CameraScreen'>;

const MAX_CAPTURE_GPS_AGE_MS = 20_000;
const RESTRICTED_RECHECK_MIN_DISTANCE_METERS = 5;

function approxDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * 111_320;
  const dLon = (lon2 - lon1) * 111_320 * Math.cos(((lat1 + lat2) / 2) * rad);
  return Math.sqrt(dLat * dLat + dLon * dLon);
}

export default function CameraScreen({ navigation }: CameraScreenProps) {
  const cameraRef = useRef<CameraView | null>(null);
  const isMountedRef = useRef(true);
  const captureLockRef = useRef(false);
  const locationWatchSubRef = useRef<Location.LocationSubscription | null>(null);
  const gpsTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const gpsSessionIdRef = useRef(0);
  const lastAcceptedTimestampRef = useRef(0);
  const gpsRef = useRef<GpsLocation | null>(null);
  const lastCheckedRestrictedCoordsRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [gps, setGps] = useState<GpsLocation | null>(null);
  const [gpsAccuracyHint, setGpsAccuracyHint] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [isGettingGps, setIsGettingGps] = useState(true);
  const [isCapturing, setIsCapturing] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [restrictedWarning, setRestrictedWarning] = useState('');

  const stopGpsWatch = () => {
    if (gpsTimeoutRef.current) {
      clearTimeout(gpsTimeoutRef.current);
      gpsTimeoutRef.current = null;
    }
    if (locationWatchSubRef.current) {
      locationWatchSubRef.current.remove();
      locationWatchSubRef.current = null;
    }
  };

  useEffect(() => {
    isMountedRef.current = true;

    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && isMountedRef.current) {
        void requestCameraPermission();
        void requestGpsLocation();
      }
    });

    return () => {
      isMountedRef.current = false;
      stopGpsWatch();
      appStateSub.remove();
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      void requestGpsLocation();
      return () => {
        stopGpsWatch();
      };
    }, []),
  );

  useEffect(() => {
    if (!gps) {
      lastCheckedRestrictedCoordsRef.current = null;
      setRestrictedWarning('');
      return;
    }

    const lastChecked = lastCheckedRestrictedCoordsRef.current;
    if (
      lastChecked &&
      approxDistanceMeters(lastChecked.latitude, lastChecked.longitude, gps.latitude, gps.longitude) <
        RESTRICTED_RECHECK_MIN_DISTANCE_METERS
    ) {
      return;
    }

    lastCheckedRestrictedCoordsRef.current = {
      latitude: gps.latitude,
      longitude: gps.longitude,
    };

    let cancelled = false;
    checkRestrictedZone({
      latitude: gps.latitude,
      longitude: gps.longitude,
      notifyIfRestricted: true,
    })
      .then((result) => {
        if (cancelled || !isMountedRef.current) {
          return;
        }
        if (result.is_restricted) {
          setRestrictedWarning(
            result.message ||
              'Không thể gửi báo cáo vì vị trí hiện tại nằm trong vùng hạn chế.',
          );
        } else {
          setRestrictedWarning('');
        }
      })
      .catch(() => {
        // Offline / precheck failure falls back to backend POST /reports validation.
      });

    return () => {
      cancelled = true;
    };
  }, [gps?.latitude, gps?.longitude]);

  function applyLocationSample(location: Location.LocationObject, sessionId: number) {
    if (!isMountedRef.current || sessionId !== gpsSessionIdRef.current) {
      return;
    }

    const sampleTimestamp =
      typeof location.timestamp === 'number' && Number.isFinite(location.timestamp)
        ? location.timestamp
        : Date.now();

    // Bỏ qua mẫu GPS cũ hơn mẫu mới nhất đã nhận (tránh getCurrentPositionAsync ghi đè ngược watchPositionAsync)
    if (sampleTimestamp < lastAcceptedTimestampRef.current) {
      return;
    }

    if (location.mocked) {
      gpsRef.current = null;
      setGps(null);
      setGpsAccuracyHint(null);
      setIsGettingGps(false);
      setGpsError(
        'Phát hiện thiết bị đang bật định vị giả lập (Mock Location). Vui lòng tắt để tiếp tục phản ánh.',
      );
      return;
    }

    const latitude = location.coords.latitude;
    const longitude = location.coords.longitude;
    const accuracy = normalizeGpsAccuracy(location.coords.accuracy) ?? 0;
    const altitude = location.coords.altitude ?? null;
    const heading = location.coords.heading ?? null;

    if (latitude === 0 && longitude === 0) {
      gpsRef.current = null;
      setGps(null);
      setGpsAccuracyHint(null);
      setGpsError(
        'Thiết bị đang trả về vị trí 0,0. Vui lòng di chuyển đến vị trí thực tế và thử lại.',
      );
      return;
    }

    if (!isValidGpsCoordinates(latitude, longitude)) {
      return;
    }

    if (!Number.isFinite(accuracy) || accuracy <= 0) {
      return;
    }

    lastAcceptedTimestampRef.current = sampleTimestamp;

    // Nếu người dùng di chuyển sang vị trí mới có GPS yếu (> ±20m), xóa tọa độ cũ ngay để không gắn nhầm tọa độ điểm trước
    if (accuracy > MAX_GPS_ACCURACY_METERS) {
      gpsRef.current = null;
      setGps(null);
      setGpsAccuracyHint(Math.round(accuracy));
      setGpsError('');
      return;
    }

    if (gpsTimeoutRef.current) {
      clearTimeout(gpsTimeoutRef.current);
      gpsTimeoutRef.current = null;
    }
    const nextGps: GpsLocation = {
      latitude,
      longitude,
      accuracy,
      altitude,
      heading,
      capturedAt: new Date(sampleTimestamp).toISOString(),
      source: 'camera_gps',
    };
    gpsRef.current = nextGps;
    setGpsAccuracyHint(null);
    setGpsError('');
    setIsGettingGps(false);
    setGps(nextGps);
  }

  async function requestGpsLocation() {
    const sessionId = ++gpsSessionIdRef.current;
    stopGpsWatch();
    lastAcceptedTimestampRef.current = 0;
    lastCheckedRestrictedCoordsRef.current = null;
    gpsRef.current = null;
    setGps(null);
    setRestrictedWarning('');
    setIsGettingGps(true);
    setGpsError('');
    setGpsAccuracyHint(null);

    try {
      const readiness = await ensureLocationReady({
        requestPermission: true,
        promptAlert: true,
      });

      if (!isMountedRef.current || sessionId !== gpsSessionIdRef.current) {
        return;
      }

      if (!readiness.permissionGranted) {
        setGps(null);
        setIsGettingGps(false);
        setGpsError('Ứng dụng cần quyền vị trí để ghi nhận nơi xảy ra hư hỏng.');
        return;
      }

      if (!readiness.servicesEnabled) {
        setGps(null);
        setIsGettingGps(false);
        setGpsError('Vui lòng bật định vị GPS trên thiết bị để chụp ảnh hiện trường.');
        return;
      }

      // Timeout 12s nếu vẫn chưa khóa được GPS đạt ≤ ±20m thì hiện thông báo hướng dẫn
      gpsTimeoutRef.current = setTimeout(() => {
        if (!isMountedRef.current || sessionId !== gpsSessionIdRef.current) {
          return;
        }
        setGps((currentGps) => {
          if (!currentGps) {
            setIsGettingGps(false);
            setGpsError(
              `Tín hiệu GPS chưa đạt độ chính xác ≤ ±${MAX_GPS_ACCURACY_METERS}m. Vui lòng di chuyển ra nơi thoáng hoặc bấm "Lấy lại vị trí".`,
            );
          }
          return currentGps;
        });
      }, 12_000);

      // Theo dõi GPS liên tục để tự động hội tụ xuống ≤ ±20m và cập nhật theo di chuyển
      const sub = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 1000,
          distanceInterval: 1,
        },
        (loc) => applyLocationSample(loc, sessionId),
      );

      if (!isMountedRef.current || sessionId !== gpsSessionIdRef.current) {
        sub.remove();
        return;
      }
      locationWatchSubRef.current = sub;

      // Đồng thời gọi 1 lần getCurrentPositionAsync để nhận mẫu đầu nhanh hơn trên một số máy Android
      void Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      })
        .then((loc) => applyLocationSample(loc, sessionId))
        .catch(() => {
          // watchPositionAsync vẫn tiếp tục lắng nghe
        });
    } catch {
      if (!isMountedRef.current || sessionId !== gpsSessionIdRef.current) {
        return;
      }
      setGps(null);
      setIsGettingGps(false);
      setGpsError('Không lấy được vị trí hiện tại. Vui lòng bật định vị và thử lại.');
    }
  }

  async function handleCapture() {
    if (captureLockRef.current || isCapturing) {
      return;
    }

    setCameraError('');

    if (!gps) {
      setGpsError('Vui lòng đợi lấy vị trí trước khi chụp ảnh.');
      return;
    }

    if (restrictedWarning) {
      Alert.alert('Không thể gửi báo cáo', restrictedWarning);
      return;
    }

    captureLockRef.current = true;
    setIsCapturing(true);

    let rawCapturedUri: string | null = null;
    let optimizedCapturedUri: string | null = null;
    let didNavigate = false;

    const deleteTempFileQuietly = (uri: string | null) => {
      if (!uri || uri.startsWith('data:') || uri.startsWith('blob:') || uri.startsWith('http')) {
        return;
      }
      try {
        const tempFile = new ExpoFile(uri) as unknown as {
          exists: boolean;
          delete: () => void;
        };
        if (tempFile.exists) {
          tempFile.delete();
        }
      } catch {
        // Ignore temp cleanup errors
      }
    };

    try {
      try {
        const checkResult = await checkRestrictedZone({
          latitude: gps.latitude,
          longitude: gps.longitude,
          notifyIfRestricted: true,
        });
        if (checkResult.is_restricted) {
          const msg =
            checkResult.message ||
            'Không thể gửi báo cáo vì vị trí hiện tại nằm trong vùng hạn chế.';
          if (isMountedRef.current) {
            setRestrictedWarning(msg);
          }
          Alert.alert('Không thể gửi báo cáo', msg);
          return;
        }
      } catch {
        // Fall back to authoritative check on ConfirmReportScreen / POST /reports.
      }

      const photo = await cameraRef.current?.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });

      if (!photo?.uri) {
        throw new Error('Không chụp được ảnh.');
      }
      rawCapturedUri = photo.uri;

      // Dùng mẫu GPS mới nhất từ watchPositionAsync (gpsRef) và giữ nguyên capturedAt thực tế
      const latestGps = gpsRef.current ?? gps;
      let snapshotGps: GpsLocation = {
        ...latestGps,
        source: 'camera_gps',
      };

      // Làm mới GPS nếu tọa độ hiện tại đã cũ (> 5s) hoặc sai số chưa đạt (≤ ±20m)
      const existingGpsAgeMs = snapshotGps.capturedAt
        ? Date.now() - Date.parse(snapshotGps.capturedAt)
        : Number.POSITIVE_INFINITY;
      const shouldRefreshGps =
        !Number.isFinite(existingGpsAgeMs) ||
        existingGpsAgeMs > 5_000 ||
        !Number.isFinite(snapshotGps.accuracy) ||
        snapshotGps.accuracy > MAX_GPS_ACCURACY_METERS;

      if (shouldRefreshGps) {
        let refreshTimer: ReturnType<typeof setTimeout> | null = null;
        try {
          const freshLocation = await Promise.race([
            Location.getCurrentPositionAsync({
              accuracy: Location.Accuracy.High,
            }),
            new Promise<null>((resolve) => {
              refreshTimer = setTimeout(() => resolve(null), 2200);
            }),
          ]).finally(() => {
            if (refreshTimer) {
              clearTimeout(refreshTimer);
            }
          });

          if (freshLocation) {
            if (freshLocation.mocked) {
              throw new Error('Phát hiện thiết bị đang bật định vị giả lập (Mock Location). Vui lòng tắt để tiếp tục phản ánh.');
            }

            const freshTimestamp =
              typeof freshLocation.timestamp === 'number' && Number.isFinite(freshLocation.timestamp)
                ? freshLocation.timestamp
                : Date.now();
            const freshLat = freshLocation.coords.latitude;
            const freshLon = freshLocation.coords.longitude;
            const freshAccuracy = normalizeGpsAccuracy(freshLocation.coords.accuracy) ?? 0;

            if (
              freshTimestamp >= lastAcceptedTimestampRef.current &&
              isValidGpsCoordinates(freshLat, freshLon) &&
              freshAccuracy > 0 &&
              freshAccuracy <= MAX_GPS_ACCURACY_METERS
            ) {
              lastAcceptedTimestampRef.current = freshTimestamp;
              snapshotGps = {
                latitude: freshLat,
                longitude: freshLon,
                accuracy: freshAccuracy,
                altitude: freshLocation.coords.altitude ?? snapshotGps.altitude ?? null,
                heading: freshLocation.coords.heading ?? snapshotGps.heading ?? null,
                capturedAt: new Date(freshTimestamp).toISOString(),
                source: 'camera_gps',
              };
              gpsRef.current = snapshotGps;
              if (isMountedRef.current) {
                setGps(snapshotGps);
              }
            }
          }
        } catch (freshErr) {
          if (freshErr instanceof Error && freshErr.message.includes('Mock Location')) {
            throw freshErr;
          }
        }
      }

      // Từ chối nếu tọa độ chụp đã quá cũ (> 20s) để tránh gắn tọa độ điểm cũ sau khi di chuyển
      const finalGpsAgeMs = snapshotGps.capturedAt
        ? Date.now() - Date.parse(snapshotGps.capturedAt)
        : Number.POSITIVE_INFINITY;
      if (!Number.isFinite(finalGpsAgeMs) || finalGpsAgeMs > MAX_CAPTURE_GPS_AGE_MS) {
        throw new Error('Tọa độ GPS đã cũ sau khi di chuyển. Vui lòng chờ tín hiệu GPS cập nhật rồi chụp lại.');
      }

      // Kiểm tra lại vùng hạn chế nếu tọa độ cuối cùng vừa thay đổi đáng kể so với lúc precheck
      if (
        approxDistanceMeters(latestGps.latitude, latestGps.longitude, snapshotGps.latitude, snapshotGps.longitude) >= 3
      ) {
        try {
          const finalCheck = await checkRestrictedZone({
            latitude: snapshotGps.latitude,
            longitude: snapshotGps.longitude,
            notifyIfRestricted: true,
          });
          if (finalCheck.is_restricted) {
            const msg =
              finalCheck.message ||
              'Không thể gửi báo cáo vì vị trí hiện tại nằm trong vùng hạn chế.';
            if (isMountedRef.current) {
              setRestrictedWarning(msg);
            }
            Alert.alert('Không thể gửi báo cáo', msg);
            return;
          }
        } catch {
          // Fall back to backend POST /reports validation.
        }
      }

      const photoWidth = Number.isFinite(photo.width) ? photo.width : undefined;
      const photoHeight = Number.isFinite(photo.height) ? photo.height : undefined;
      const longestEdge = Math.max(photoWidth ?? 0, photoHeight ?? 0);
      const shouldResize = longestEdge > MAX_REPORT_IMAGE_DIMENSION;
      const optimizedPhoto = await manipulateAsync(
        photo.uri,
        shouldResize
          ? [
              photoWidth && photoHeight
                ? photoWidth >= photoHeight
                  ? { resize: { width: MAX_REPORT_IMAGE_DIMENSION } }
                  : { resize: { height: MAX_REPORT_IMAGE_DIMENSION } }
                : { resize: { width: MAX_REPORT_IMAGE_DIMENSION } },
            ]
          : [],
        {
          compress: 0.78,
          format: SaveFormat.JPEG,
        },
      );

      if (!optimizedPhoto?.uri) {
        throw new Error('Không tối ưu được ảnh.');
      }
      optimizedCapturedUri = optimizedPhoto.uri;

      // DÁN EXIF METADATA VÀO ẢNH NGAY LẬP TỨC TẠI THỜI ĐIỂM CHỤP
      const finalPhotoUri = await embedGisExifToPhoto(optimizedPhoto.uri, snapshotGps);
      const intermediateOptimizedUri = optimizedPhoto.uri;
      optimizedCapturedUri = finalPhotoUri;

      if (photo.uri !== finalPhotoUri && photo.uri !== intermediateOptimizedUri) {
        deleteTempFileQuietly(photo.uri);
        rawCapturedUri = null;
      }
      if (intermediateOptimizedUri !== finalPhotoUri) {
        deleteTempFileQuietly(intermediateOptimizedUri);
      }

      if (!isMountedRef.current) {
        deleteTempFileQuietly(rawCapturedUri);
        deleteTempFileQuietly(optimizedCapturedUri);
        return;
      }

      // Chuyển thẳng sang ConfirmReportScreen ngay sau khi chụp + nhúng EXIF;
      // ConfirmReportScreen sẽ hiển thị ảnh ngay lập tức và chạy AI preview song song.
      didNavigate = true;
      navigation.navigate('ConfirmReportScreen', {
        photoUri: finalPhotoUri,
        gps: snapshotGps,
      });
    } catch (error) {
      if (!didNavigate) {
        deleteTempFileQuietly(rawCapturedUri);
        if (optimizedCapturedUri && optimizedCapturedUri !== rawCapturedUri) {
          deleteTempFileQuietly(optimizedCapturedUri);
        }
      }
      if (!isMountedRef.current) {
        return;
      }
      if (error instanceof Error && error.message) {
        setCameraError(error.message);
        return;
      }
      setCameraError('Không xử lý được ảnh chụp. Vui lòng thử lại.');
    } finally {
      captureLockRef.current = false;
      if (isMountedRef.current) {
        setIsCapturing(false);
      }
    }
  }

  if (!cameraPermission) {
    return (
      <View style={styles.permissionContainer}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  if (!cameraPermission.granted) {
    const isPermanentlyDenied = cameraPermission.canAskAgain === false;
    return (
      <View style={styles.permissionContainer}>
        <AppIcon name="camera-outline" size={56} color={colors.primaryDark} containerSize={56} />
        <Text selectable style={styles.permissionTitle}>
          Cần quyền truy cập camera
        </Text>
        <Text selectable style={styles.permissionDescription}>
          {isPermanentlyDenied
            ? 'Quyền camera đã bị từ chối trên thiết bị. Vui lòng mở Cài đặt ứng dụng để cấp lại quyền chụp ảnh hiện trường.'
            : 'Bạn cần chụp ảnh trực tiếp tại hiện trường, không chọn ảnh từ thư viện.'}
        </Text>
        <AppButton
          label={isPermanentlyDenied ? 'Mở Cài đặt thiết bị' : 'Cấp quyền camera'}
          onPress={() => {
            if (isPermanentlyDenied) {
              void Linking.openSettings();
            } else {
              void requestCameraPermission();
            }
          }}
        />
        <AppButton
          label="Quay lại"
          variant="outline"
          onPress={() => navigation.goBack()}
        />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar style="light" />
      <CameraView
        ref={cameraRef}
        style={styles.camera}
        facing="back"
        animateShutter={false}
        onMountError={(event) => {
          if (isMountedRef.current) {
            setCameraError(
              event?.message
                ? `Không khởi động được camera: ${event.message}`
                : 'Không thể khởi động camera trên thiết bị. Vui lòng thử lại.',
            );
          }
        }}
      />
      <View pointerEvents="none" style={styles.overlay} />

      <SafeAreaView edges={['top', 'bottom']} style={styles.safeArea}>
        <View style={styles.topSection}>
          <View style={styles.headerBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Quay lại"
              hitSlop={12}
              onPress={() => navigation.goBack()}
              style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
            >
              <AppIcon name="arrow-back" size={20} color={colors.textOnDark} containerSize={22} />
            </Pressable>

            <View style={styles.headerTitleWrap}>
              <Text selectable numberOfLines={1} style={styles.headerTitle}>
                Chụp ảnh hiện trường
              </Text>
              <View style={styles.headerBadge}>
                <View style={[styles.headerStatusDot, gps ? styles.dotReady : styles.dotPending]} />
                <Text numberOfLines={1} style={styles.headerBadgeText}>
                  {gps
                    ? `${formatGpsCoordinates(gps.latitude, gps.longitude, 6)}${
                        typeof gps.accuracy === 'number' && Number.isFinite(gps.accuracy)
                          ? ` (±${Math.round(gps.accuracy)}m)`
                          : ''
                      }`
                    : gpsAccuracyHint
                    ? `Đang ổn định GPS (±${gpsAccuracyHint}m → ≤±${MAX_GPS_ACCURACY_METERS}m)...`
                    : isGettingGps
                    ? 'Đang lấy vị trí GPS...'
                    : 'Chưa xác định vị trí'}
                </Text>
              </View>
            </View>
          </View>

          {gpsError ? (
            <View style={styles.gpsErrorCard}>
              <Text selectable style={styles.gpsErrorText}>
                {gpsError}
              </Text>
              <AppButton label="Lấy lại vị trí" variant="outline" onPress={requestGpsLocation} />
            </View>
          ) : null}

          {cameraError ? (
            <View style={styles.cameraErrorCard}>
              <Text selectable style={styles.gpsErrorText}>
                {cameraError}
              </Text>
            </View>
          ) : null}

          {restrictedWarning ? (
            <View style={styles.restrictedCard}>
              <Text selectable style={styles.restrictedTitle}>
                Khu vực hạn chế phản ánh
              </Text>
              <Text selectable style={styles.gpsErrorText}>
                {restrictedWarning}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.viewfinder}>
          <FocusFrame />
        </View>

        <View style={styles.bottomPanel}>
          <View style={styles.shutterRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Chụp ảnh mặt đường"
              disabled={isCapturing || !gps}
              hitSlop={16}
              onPress={handleCapture}
              style={({ pressed }) => [
                styles.shutterOuterRing,
                pressed && styles.shutterPressed,
                (isCapturing || !gps) && styles.shutterDisabled,
              ]}
            >
              <View style={styles.shutterInnerCircle}>
                {isCapturing ? (
                  <ActivityIndicator color="#0F172A" size="small" />
                ) : (
                  <View style={[styles.shutterCore, !gps && styles.shutterCoreWaiting]} />
                )}
              </View>
            </Pressable>
          </View>

          <Text selectable numberOfLines={1} style={styles.captureMeta}>
            {gps ? 'Chạm để chụp ảnh' : 'Đang chờ tín hiệu GPS...'}
          </Text>
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.cameraBackground,
  },
  permissionContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    padding: spacing.xl,
    backgroundColor: colors.background,
  },
  permissionTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  permissionDescription: {
    color: colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  camera: {
    ...StyleSheet.absoluteFillObject,
  },
  cameraPausedBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.cameraBackground,
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.15)',
  },
  safeArea: {
    flex: 1,
    paddingHorizontal: spacing.lg,
    justifyContent: 'space-between',
  },
  topSection: {
    gap: spacing.xs,
    paddingTop: 4,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  headerTitleWrap: {
    flex: 1,
    marginLeft: 12,
  },
  headerTitle: {
    color: colors.textOnDark,
    fontSize: 16,
    fontWeight: '800',
  },
  headerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  headerStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dotReady: {
    backgroundColor: '#22C55E',
  },
  dotPending: {
    backgroundColor: '#F59E0B',
  },
  headerBadgeText: {
    color: 'rgba(255, 255, 255, 0.75)',
    fontSize: 11,
    fontWeight: '600',
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  backButtonPressed: {
    opacity: 0.7,
  },
  gpsErrorCard: {
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    marginTop: 4,
  },
  gpsErrorText: {
    color: colors.textOnDark,
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  cameraErrorCard: {
    alignSelf: 'center',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    backgroundColor: 'rgba(239, 68, 68, 0.85)',
    marginTop: 4,
  },
  restrictedCard: {
    alignSelf: 'stretch',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    backgroundColor: 'rgba(185, 28, 28, 0.94)',
    borderWidth: 1,
    borderColor: '#FCA5A5',
    marginTop: 6,
    gap: 4,
  },
  restrictedTitle: {
    color: '#FEF2F2',
    fontSize: 13,
    fontWeight: '700',
    textAlign: 'center',
  },
  viewfinder: {
    flex: 1,
    marginVertical: spacing.md,
  },
  bottomPanel: {
    alignItems: 'center',
    gap: 12,
    paddingBottom: spacing.lg,
  },
  shutterRow: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterOuterRing: {
    width: 74,
    height: 74,
    borderRadius: 37,
    borderWidth: 4,
    borderColor: '#FFFFFF',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterPressed: {
    opacity: 0.8,
    transform: [{ scale: 0.94 }],
  },
  shutterDisabled: {
    opacity: 0.4,
  },
  shutterInnerCircle: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  shutterCore: {
    width: '100%',
    height: '100%',
    borderRadius: 999,
    backgroundColor: '#FFFFFF',
  },
  shutterCoreWaiting: {
    backgroundColor: '#94A3B8',
  },
  captureMeta: {
    color: 'rgba(255, 255, 255, 0.75)',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
