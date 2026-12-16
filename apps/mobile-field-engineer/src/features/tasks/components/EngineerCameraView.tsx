import { CameraView } from 'expo-camera';
import { File as ExpoFile } from 'expo-file-system';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import * as Location from 'expo-location';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AppIcon,
  colors,
  radius,
  spacing,
  embedGisExifToPhoto,
  ensureLocationReady,
  isValidGpsCoordinates,
  normalizeGpsAccuracy,
} from '../../../shared/mobileShared';
import type { EngineerTask } from '../../../services/engineerReportService';

const MAX_IMAGE_DIMENSION = 1600;
const MAX_GPS_ACCURACY_METERS = 20;

type Props = {
  visible: boolean;
  task: EngineerTask;
  onClose: () => void;
  onCapturePhoto: (photoUri: string, capturedAt?: string) => void;
};

export default function EngineerCameraView({
  visible,
  task,
  onClose,
  onCapturePhoto,
}: Props) {
  const cameraRef = useRef<CameraView | null>(null);
  const isMountedRef = useRef(true);
  const captureLockRef = useRef(false);
  const isMockDetectedRef = useRef(false);
  const currentGpsRef = useRef<{
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude?: number | null;
    heading?: number | null;
    timestamp: number;
  } | null>(null);
  const lastAcceptedTimestampRef = useRef(0);

  const [currentGps, setCurrentGps] = useState<{
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude?: number | null;
    heading?: number | null;
    timestamp: number;
  } | null>(null);
  const [gpsAccuracyHint, setGpsAccuracyHint] = useState<number | null>(null);
  const [isMockBlocked, setIsMockBlocked] = useState(false);

  const [isCapturing, setIsCapturing] = useState(false);
  const [cameraError, setCameraError] = useState('');

  useEffect(() => {
    isMountedRef.current = true;
    // Luôn xóa tọa độ cũ khi đóng hoặc mở lại camera ở góc chụp mới
    currentGpsRef.current = null;
    lastAcceptedTimestampRef.current = 0;
    isMockDetectedRef.current = false;
    setCurrentGps(null);
    setGpsAccuracyHint(null);
    setIsMockBlocked(false);
    setCameraError('');

    if (!visible) {
      return () => {
        isMountedRef.current = false;
      };
    }

    let cancelled = false;
    let watchSub: Location.LocationSubscription | null = null;
    let gpsTimeout: ReturnType<typeof setTimeout> | null = null;

    const applySample = (loc: Location.LocationObject) => {
      if (cancelled || !isMountedRef.current) return;
      const sampleTimestamp =
        typeof loc.timestamp === 'number' && Number.isFinite(loc.timestamp)
          ? loc.timestamp
          : Date.now();
      if (sampleTimestamp < lastAcceptedTimestampRef.current) return;

      if (loc.mocked) {
        isMockDetectedRef.current = true;
        currentGpsRef.current = null;
        setCurrentGps(null);
        setGpsAccuracyHint(null);
        setIsMockBlocked(true);
        setCameraError(
          'Phát hiện thiết bị đang bật vị trí giả lập (Mock Location). Vui lòng tắt giả lập GPS trước khi chụp ảnh đối chứng.',
        );
        return;
      }

      isMockDetectedRef.current = false;
      setIsMockBlocked(false);

      if (!isValidGpsCoordinates(loc.coords.latitude, loc.coords.longitude)) {
        return;
      }

      const acc = normalizeGpsAccuracy(loc.coords.accuracy) ?? 0;
      lastAcceptedTimestampRef.current = sampleTimestamp;

      if (acc <= 0 || acc > MAX_GPS_ACCURACY_METERS) {
        currentGpsRef.current = null;
        setCurrentGps(null);
        setGpsAccuracyHint(acc > 0 ? Math.round(acc) : null);
        return;
      }

      if (gpsTimeout) {
        clearTimeout(gpsTimeout);
        gpsTimeout = null;
      }
      const nextGps = {
        latitude: loc.coords.latitude,
        longitude: loc.coords.longitude,
        accuracy: acc,
        altitude: loc.coords.altitude ?? null,
        heading: loc.coords.heading ?? null,
        timestamp: sampleTimestamp,
      };
      currentGpsRef.current = nextGps;
      setGpsAccuracyHint(null);
      setCameraError('');
      setCurrentGps(nextGps);
    };

    void (async () => {
      try {
        const readiness = await ensureLocationReady({
          requestPermission: true,
          promptAlert: true,
        });
        if (cancelled || !isMountedRef.current) return;
        if (!readiness.permissionGranted) {
          setCameraError('Cần cấp quyền vị trí để gắn tọa độ đối chứng vào ảnh bổ sung.');
          return;
        }
        if (!readiness.servicesEnabled) {
          setCameraError('Vui lòng bật định vị GPS trên thiết bị trước khi chụp ảnh bổ sung.');
          return;
        }

        gpsTimeout = setTimeout(() => {
          if (!cancelled && isMountedRef.current && !currentGpsRef.current && !isMockDetectedRef.current) {
            setCameraError(
              `Tín hiệu GPS chưa đạt độ chính xác ≤ ±${MAX_GPS_ACCURACY_METERS}m. Vui lòng di chuyển ra nơi thoáng để khóa vị trí.`,
            );
          }
        }, 12_000);

        watchSub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.BestForNavigation,
            timeInterval: 1000,
            distanceInterval: 1,
          },
          applySample,
        );
        if (cancelled) {
          watchSub.remove();
          watchSub = null;
          return;
        }

        void Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        })
          .then(applySample)
          .catch(() => {});
      } catch {
        if (!cancelled && isMountedRef.current) {
          setCameraError('Không thể khởi tạo tín hiệu GPS. Vui lòng bật định vị và thử lại.');
        }
      }
    })();

    return () => {
      cancelled = true;
      isMountedRef.current = false;
      if (gpsTimeout) {
        clearTimeout(gpsTimeout);
      }
      if (watchSub) {
        watchSub.remove();
      }
    };
  }, [visible]);

  async function handleSnapPhoto() {
    if (captureLockRef.current || isCapturing) return;

    if (isMockDetectedRef.current || isMockBlocked) {
      setCameraError(
        'Phát hiện thiết bị đang bật vị trí giả lập (Mock Location). Vui lòng tắt giả lập GPS để chụp ảnh đối chứng.',
      );
      return;
    }

    if (!currentGpsRef.current && !currentGps) {
      setCameraError(
        `Đang chờ tín hiệu GPS đạt độ chính xác ≤ ±${MAX_GPS_ACCURACY_METERS}m trước khi chụp ảnh đối chứng.`,
      );
      return;
    }

    captureLockRef.current = true;
    let rawUri: string | null = null;
    let optimizedUri: string | null = null;
    const deleteQuietly = (uri: string | null) => {
      if (!uri || uri.startsWith('data:') || uri.startsWith('blob:') || uri.startsWith('http')) return;
      try {
        const f = new ExpoFile(uri) as unknown as { exists: boolean; delete: () => void };
        if (f.exists) f.delete();
      } catch {}
    };

    try {
      setIsCapturing(true);
      setCameraError('');

      const photo = await cameraRef.current?.takePictureAsync({
        quality: 0.85,
        skipProcessing: false,
      });

      if (!photo?.uri) {
        throw new Error('Không thể chụp ảnh.');
      }
      rawUri = photo.uri;

      const photoWidth = Number.isFinite(photo.width) ? photo.width : undefined;
      const photoHeight = Number.isFinite(photo.height) ? photo.height : undefined;
      const longestEdge = Math.max(photoWidth ?? 0, photoHeight ?? 0);
      const shouldResize = longestEdge > MAX_IMAGE_DIMENSION;

      const optimized = await manipulateAsync(
        photo.uri,
        shouldResize
          ? [
              photoWidth && photoHeight
                ? photoWidth >= photoHeight
                  ? { resize: { width: MAX_IMAGE_DIMENSION } }
                  : { resize: { height: MAX_IMAGE_DIMENSION } }
                : { resize: { width: MAX_IMAGE_DIMENSION } },
            ]
          : [],
        {
          compress: 0.8,
          format: SaveFormat.JPEG,
        },
      );
      optimizedUri = optimized.uri;

      if (photo.uri !== optimized.uri) {
        deleteQuietly(photo.uri);
        rawUri = null;
      }

      let deviceGps = currentGpsRef.current ?? currentGps;
      let isMockDetected = isMockDetectedRef.current;
      const gpsAgeMs = deviceGps ? Date.now() - deviceGps.timestamp : Number.POSITIVE_INFINITY;
      if (!deviceGps || gpsAgeMs > 5000 || deviceGps.accuracy > MAX_GPS_ACCURACY_METERS) {
        let timer: ReturnType<typeof setTimeout> | null = null;
        try {
          const { status } = await Location.getForegroundPermissionsAsync();
          if (status === 'granted') {
            const loc = await Promise.race([
              Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
              new Promise<null>((resolve) => {
                timer = setTimeout(() => resolve(null), 3000);
              }),
            ]).finally(() => {
              if (timer) clearTimeout(timer);
            });
            if (loc?.mocked) {
              isMockDetected = true;
              isMockDetectedRef.current = true;
            } else if (
              loc?.coords &&
              isValidGpsCoordinates(loc.coords.latitude, loc.coords.longitude)
            ) {
              const freshAcc = normalizeGpsAccuracy(loc.coords.accuracy) ?? 0;
              const freshTs =
                typeof loc.timestamp === 'number' && Number.isFinite(loc.timestamp)
                  ? loc.timestamp
                  : Date.now();
              if (
                freshTs >= lastAcceptedTimestampRef.current &&
                freshAcc > 0 &&
                freshAcc <= MAX_GPS_ACCURACY_METERS
              ) {
                lastAcceptedTimestampRef.current = freshTs;
                deviceGps = {
                  latitude: loc.coords.latitude,
                  longitude: loc.coords.longitude,
                  accuracy: freshAcc,
                  altitude: loc.coords.altitude ?? null,
                  heading: loc.coords.heading ?? null,
                  timestamp: freshTs,
                };
                currentGpsRef.current = deviceGps;
                if (isMountedRef.current) {
                  setCurrentGps(deviceGps);
                }
              }
            }
          }
        } catch {
          // Ignore GPS refresh failure and fall back to currentGps
        }
      }

      if (isMockDetected) {
        throw new Error(
          'Phát hiện thiết bị đang bật vị trí giả lập (Mock Location). Vui lòng tắt giả lập GPS để chụp ảnh đối chứng.',
        );
      }

      if (!deviceGps || Date.now() - deviceGps.timestamp > 20_000) {
        throw new Error(
          'Tọa độ GPS đã cũ hoặc chưa đủ chính xác. Vui lòng đợi tín hiệu GPS cập nhật rồi chụp lại.',
        );
      }

      const capturedAtIso = new Date().toISOString();
      const finalPhotoUri = await embedGisExifToPhoto(
        optimized.uri,
        {
          latitude: deviceGps.latitude,
          longitude: deviceGps.longitude,
          accuracy: deviceGps.accuracy,
          altitude: deviceGps.altitude ?? null,
          heading: deviceGps.heading ?? null,
          capturedAt: capturedAtIso,
          source: 'camera_gps',
        },
        {
          source: 'engineer_survey',
          task_id: task.id,
        },
      );

      if (optimized.uri !== finalPhotoUri) {
        deleteQuietly(optimized.uri);
      }
      optimizedUri = null;

      if (isMountedRef.current) {
        setIsCapturing(false);
        onCapturePhoto(finalPhotoUri, capturedAtIso);
      } else {
        deleteQuietly(finalPhotoUri);
      }
    } catch (err) {
      deleteQuietly(rawUri);
      deleteQuietly(optimizedUri);
      if (isMountedRef.current) {
        setIsCapturing(false);
        setCameraError(err instanceof Error ? err.message : 'Lỗi khi xử lý ảnh chụp.');
      }
    } finally {
      captureLockRef.current = false;
    }
  }

  const lat = (currentGps?.latitude ?? task.gps?.latitude ?? 0).toFixed(6);
  const lng = (currentGps?.longitude ?? task.gps?.longitude ?? 0).toFixed(6);
  const acc = currentGps?.accuracy ?? 0;
  const headerGpsStatus = currentGps
    ? `${lat}, ${lng} (±${Math.round(acc)}m)`
    : gpsAccuracyHint
      ? `Đang ổn định GPS (±${gpsAccuracyHint}m → ≤±${MAX_GPS_ACCURACY_METERS}m)...`
      : 'Đang lấy vị trí GPS...';
  const taskCode = task.id.slice(0, 8).toUpperCase();

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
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
          {/* Top Bar */}
          <View style={styles.topSection}>
            <View style={styles.headerBar}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Đóng camera"
                hitSlop={12}
                onPress={onClose}
                style={({ pressed }) => [styles.backButton, pressed && styles.backButtonPressed]}
              >
                <AppIcon name="close" size={20} color="#FFFFFF" containerSize={22} />
              </Pressable>

              <View style={styles.headerTitleWrap}>
                <Text numberOfLines={1} style={styles.headerTitle}>
                  Chụp ảnh bổ sung
                </Text>
                <Text numberOfLines={1} style={styles.headerSubtitle}>
                  #{taskCode} • {headerGpsStatus}
                </Text>
              </View>
            </View>

            {cameraError ? (
              <View style={styles.cameraErrorCard}>
                <Text style={styles.errorText}>{cameraError}</Text>
              </View>
            ) : null}
          </View>

          {/* Viewfinder with clean corner brackets */}
          <View style={styles.viewfinder}>
            <View pointerEvents="none" style={styles.cornerFrame}>
              <View style={styles.cornerTopLeft} />
              <View style={styles.cornerTopRight} />
              <View style={styles.cornerBottomLeft} />
              <View style={styles.cornerBottomRight} />
            </View>
          </View>

          {/* Bottom Bar */}
          <View style={styles.bottomPanel}>
            <View style={styles.shutterRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Chụp ảnh khảo sát"
                disabled={isCapturing || !currentGps || isMockBlocked}
                hitSlop={16}
                onPress={() => void handleSnapPhoto()}
                style={({ pressed }) => [
                  styles.shutterOuterRing,
                  pressed && styles.shutterPressed,
                  (isCapturing || !currentGps || isMockBlocked) && styles.shutterDisabled,
                ]}
              >
                <View style={styles.shutterInnerCircle}>
                  {isCapturing ? (
                    <ActivityIndicator size="small" color="#0F172A" />
                  ) : (
                    <View style={styles.shutterCore} />
                  )}
                </View>
              </Pressable>
            </View>

            <Text numberOfLines={1} style={styles.captureMeta}>
              {isCapturing
                ? 'Đang xử lý ảnh...'
                : isMockBlocked
                  ? 'Tắt định vị giả lập để chụp ảnh'
                  : !currentGps
                    ? `Đang chờ GPS ≤ ±${MAX_GPS_ACCURACY_METERS}m...`
                    : 'Chạm nút để chụp ảnh'}
            </Text>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const cornerLength = 28;
const cornerThickness = 2.5;
const cornerColor = 'rgba(255, 255, 255, 0.75)';

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  camera: {
    ...StyleSheet.absoluteFillObject,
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
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  headerSubtitle: {
    color: 'rgba(255, 255, 255, 0.75)',
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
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
  cameraErrorCard: {
    alignSelf: 'center',
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    backgroundColor: 'rgba(239, 68, 68, 0.85)',
    marginTop: 4,
  },
  errorText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  viewfinder: {
    flex: 1,
    marginVertical: spacing.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cornerFrame: {
    width: '100%',
    flex: 1,
    position: 'relative',
  },
  cornerTopLeft: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: cornerLength,
    height: cornerLength,
    borderTopWidth: cornerThickness,
    borderLeftWidth: cornerThickness,
    borderColor: cornerColor,
    borderTopLeftRadius: 6,
  },
  cornerTopRight: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: cornerLength,
    height: cornerLength,
    borderTopWidth: cornerThickness,
    borderRightWidth: cornerThickness,
    borderColor: cornerColor,
    borderTopRightRadius: 6,
  },
  cornerBottomLeft: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    width: cornerLength,
    height: cornerLength,
    borderBottomWidth: cornerThickness,
    borderLeftWidth: cornerThickness,
    borderColor: cornerColor,
    borderBottomLeftRadius: 6,
  },
  cornerBottomRight: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: cornerLength,
    height: cornerLength,
    borderBottomWidth: cornerThickness,
    borderRightWidth: cornerThickness,
    borderColor: cornerColor,
    borderBottomRightRadius: 6,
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
  captureMeta: {
    color: 'rgba(255, 255, 255, 0.75)',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
