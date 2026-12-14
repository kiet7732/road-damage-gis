import piexif from 'piexifjs';
import { File as ExpoFile } from 'expo-file-system';
import { Platform } from 'react-native';
import type { GpsLocation } from './roadDamageTypes';

type ExpoFileSystemFileHandle = {
  base64: () => Promise<string>;
  write: (content: string | Uint8Array, options?: { encoding?: string }) => void;
};

const DMS_SECONDS_SCALE = 10_000;

function encodeAsciiSafeJson(payload: Record<string, unknown>): string {
  return JSON.stringify(payload).replace(/[^\x20-\x7E]/g, (char) =>
    `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/**
 * Chuyển đổi tọa độ thập phân sang cấu trúc 3 phân số [Độ, Phút, Giây] chuẩn EXIF.
 * Dùng thang 1/10000 giây (~0.002m) và dồn tràn khi giây làm tròn chạm 60.
 */
export function convertDecimalToDms(
  decimal: number,
): [[number, number], [number, number], [number, number]] {
  const abs = Math.abs(decimal);
  let degrees = Math.floor(abs);
  const minutesFloat = (abs - degrees) * 60;
  let minutes = Math.floor(minutesFloat);
  let secondsScaled = Math.round((minutesFloat - minutes) * 60 * DMS_SECONDS_SCALE);

  if (secondsScaled >= 60 * DMS_SECONDS_SCALE) {
    secondsScaled = 0;
    minutes += 1;
  }
  if (minutes >= 60) {
    minutes = 0;
    degrees += 1;
  }

  return [
    [degrees, 1],
    [minutes, 1],
    [secondsScaled, DMS_SECONDS_SCALE],
  ];
}

/**
 * Dán (nhúng) toàn bộ EXIF Metadata chuẩn GIS vào file ảnh JPEG ngay tại thời điểm chụp.
 * Dùng chung cho cả Người phản ánh (Reporter) và Kỹ sư giám sát (Field Engineer).
 * Bao gồm nhóm thẻ GPS IFD chuẩn quốc tế:
 * - GPSLatitude / GPSLatitudeRef
 * - GPSLongitude / GPSLongitudeRef
 * - GPSAltitude / GPSAltitudeRef
 * - GPSTimeStamp / GPSDateStamp (UTC)
 * - GPSImgDirection / GPSImgDirectionRef (La bàn hướng chụp)
 * - GPSHPositioningError (Sai số mét)
 * - ImageDescription (Metadata tùy biến)
 */
export async function embedGisExifToPhoto(
  photoUri: string,
  gps: GpsLocation,
  customMetadata?: Record<string, any>,
): Promise<string> {
  if (!photoUri || !gps) {
    return photoUri;
  }

  if (
    !Number.isFinite(gps.latitude) ||
    !Number.isFinite(gps.longitude) ||
    gps.latitude < -90 ||
    gps.latitude > 90 ||
    gps.longitude < -180 ||
    gps.longitude > 180 ||
    (gps.latitude === 0 && gps.longitude === 0)
  ) {
    return photoUri;
  }

  try {
    const parsedDate = gps.capturedAt ? new Date(gps.capturedAt) : new Date();
    const d = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const timeStamp: [[number, number], [number, number], [number, number]] = [
      [d.getUTCHours(), 1],
      [d.getUTCMinutes(), 1],
      [d.getUTCSeconds(), 1],
    ];
    const dateStamp = `${d.getUTCFullYear()}:${String(d.getUTCMonth() + 1).padStart(2, '0')}:${String(
      d.getUTCDate(),
    ).padStart(2, '0')}`;

    const gpsIfd: Record<number, any> = {};

    // 1. Tọa độ Vĩ độ
    gpsIfd[piexif.GPSIFD.GPSLatitudeRef] = gps.latitude >= 0 ? 'N' : 'S';
    gpsIfd[piexif.GPSIFD.GPSLatitude] = convertDecimalToDms(gps.latitude);

    // 2. Tọa độ Kinh độ
    gpsIfd[piexif.GPSIFD.GPSLongitudeRef] = gps.longitude >= 0 ? 'E' : 'W';
    gpsIfd[piexif.GPSIFD.GPSLongitude] = convertDecimalToDms(gps.longitude);

    // 3. Thời gian chuẩn UTC lúc chụp
    gpsIfd[piexif.GPSIFD.GPSTimeStamp] = timeStamp;
    gpsIfd[piexif.GPSIFD.GPSDateStamp] = dateStamp;

    // 4. Sai số vị trí GPS (GPSHPositioningError)
    if (typeof gps.accuracy === 'number' && Number.isFinite(gps.accuracy) && gps.accuracy > 0) {
      gpsIfd[piexif.GPSIFD.GPSHPositioningError] = [Math.round(gps.accuracy * 10), 10];
    }

    // 5. Độ cao (GPSAltitude)
    if (typeof gps.altitude === 'number' && Number.isFinite(gps.altitude)) {
      gpsIfd[piexif.GPSIFD.GPSAltitudeRef] = gps.altitude >= 0 ? 0 : 1;
      gpsIfd[piexif.GPSIFD.GPSAltitude] = [Math.round(Math.abs(gps.altitude) * 10), 10];
    }

    // 6. Hướng camera la bàn số (GPSImgDirection)
    if (
      typeof gps.heading === 'number' &&
      Number.isFinite(gps.heading) &&
      gps.heading >= 0 &&
      gps.heading <= 360
    ) {
      gpsIfd[piexif.GPSIFD.GPSImgDirectionRef] = 'T';
      gpsIfd[piexif.GPSIFD.GPSImgDirection] = [Math.round(gps.heading * 10), 10];
    }

    // 7. Thẻ thông tin bổ sung (ImageDescription - ASCII-safe JSON)
    const zerothIfd: Record<number, any> = {};
    zerothIfd[piexif.ImageIFD.ImageDescription] = encodeAsciiSafeJson({
      source: customMetadata?.source || 'road_damage_mobile',
      captured_at: d.toISOString(),
      accuracy_meters: gps.accuracy,
      ...customMetadata,
    });

    const exifObj = {
      '0th': zerothIfd,
      GPS: gpsIfd,
      Exif: {},
      '1st': {},
      thumbnail: null,
    };

    const exifBytes = piexif.dump(exifObj);

    if (Platform.OS === 'web') {
      let dataUri = photoUri;
      if (photoUri.startsWith('blob:')) {
        const response = await fetch(photoUri);
        const blob = await response.blob();
        dataUri = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result as string);
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      }

      if (dataUri.startsWith('data:image/jpeg') || dataUri.startsWith('data:image/jpg')) {
        return piexif.insert(exifBytes, dataUri);
      }
      return photoUri;
    }

    // Native: Android / iOS dùng API File của Expo (chỉ chèn EXIF cho ảnh JPEG thực tế)
    const file = new ExpoFile(photoUri) as unknown as ExpoFileSystemFileHandle;
    const base64 = await file.base64();
    if (!base64.startsWith('/9j/')) {
      return photoUri;
    }
    const dataUri = `data:image/jpeg;base64,${base64}`;
    const taggedDataUri = piexif.insert(exifBytes, dataUri);
    const rawBase64 = taggedDataUri.replace(/^data:image\/jpe?g;base64,/i, '');

    file.write(rawBase64, { encoding: 'base64' });

    return photoUri;
  } catch (error) {
    console.warn('Lỗi dán EXIF Metadata vào ảnh:', error);
    return photoUri;
  }
}

function resolveMimeTypeFromUri(uri: string): string {
  const lower = uri.toLowerCase();
  if (lower.startsWith('data:image/png') || lower.endsWith('.png')) {
    return 'image/png';
  }
  if (lower.startsWith('data:image/webp') || lower.endsWith('.webp')) {
    return 'image/webp';
  }
  return 'image/jpeg';
}

function resolveUploadFileName(uri: string, mimeType: string, fallbackPrefix: string): string {
  if (!uri.startsWith('data:') && !uri.startsWith('blob:')) {
    const cleanUri = uri.split('?')[0];
    const segment = cleanUri.substring(cleanUri.lastIndexOf('/') + 1);
    if (segment) {
      return segment;
    }
  }
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  return `${fallbackPrefix}-${Date.now()}.${ext}`;
}

/**
 * Đính kèm ảnh vào FormData tương thích cả React Native (file URI) và Expo Web (data/blob URI -> Blob).
 */
export async function appendImageFileToFormData(
  formData: FormData,
  fieldName: string,
  photoUri: string,
  fallbackPrefix = 'road-damage',
): Promise<void> {
  const isWebOrDataUri =
    Platform.OS === 'web' || photoUri.startsWith('data:') || photoUri.startsWith('blob:');

  if (isWebOrDataUri) {
    const response = await fetch(photoUri);
    const blob = await response.blob();
    const mimeType = blob.type || resolveMimeTypeFromUri(photoUri);
    const fileName = resolveUploadFileName(photoUri, mimeType, fallbackPrefix);
    formData.append(fieldName, blob, fileName);
    return;
  }

  const mimeType = resolveMimeTypeFromUri(photoUri);
  const fileName = resolveUploadFileName(photoUri, mimeType, fallbackPrefix);
  formData.append(fieldName, {
    uri: photoUri,
    name: fileName,
    type: mimeType,
  } as unknown as Blob);
}
