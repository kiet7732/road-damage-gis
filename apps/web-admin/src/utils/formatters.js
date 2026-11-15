import { getStatusColor } from '../constants/statusColors';

export function formatDateTime(value) {
  if (!value) {
    return 'N/A';
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(parsed);
}

export function formatCoordinate(latitude, longitude) {
  const lat = Number(latitude);
  const lng = Number(longitude);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return 'N/A';
  }

  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function formatAccuracy(value) {
  const accuracy = Number(value);
  if (!Number.isFinite(accuracy) || accuracy <= 0) {
    return 'N/A';
  }

  return `${Math.round(accuracy)}m`;
}

export function formatConfidence(value) {
  const confidence = Number(value);
  if (!Number.isFinite(confidence)) {
    return 'N/A';
  }

  return `${Math.round(confidence * 100)}%`;
}

export function getStatusLabel(status) {
  return getStatusColor(status).label;
}

const PROVINCE_MERGER_ALIASES = {
  'tp. hồ chí minh': 'TP. Hồ Chí Minh',
  'tp.hcm': 'TP. Hồ Chí Minh',
  'tp hcm': 'TP. Hồ Chí Minh',
  'tphcm': 'TP. Hồ Chí Minh',
  'hồ chí minh': 'TP. Hồ Chí Minh',
  'thành phố hồ chí minh': 'TP. Hồ Chí Minh',
  'bình dương': 'TP. Hồ Chí Minh',
  'tỉnh bình dương': 'TP. Hồ Chí Minh',
  'bà rịa - vũng tàu': 'TP. Hồ Chí Minh',
  'bà rịa vũng tàu': 'TP. Hồ Chí Minh',
  'tỉnh bà rịa - vũng tàu': 'TP. Hồ Chí Minh',
  'hà nội': 'Hà Nội',
  'thành phố hà nội': 'Hà Nội',
  'tp. hà nội': 'Hà Nội',
  'hải phòng': 'Hải Phòng',
  'thành phố hải phòng': 'Hải Phòng',
  'hải dương': 'Hải Phòng',
  'tỉnh hải dương': 'Hải Phòng',
  'huế': 'Huế',
  'thành phố huế': 'Huế',
  'thừa thiên huế': 'Huế',
  'tỉnh thừa thiên huế': 'Huế',
  'đà nẵng': 'Đà Nẵng',
  'thành phố đà nẵng': 'Đà Nẵng',
  'quảng nam': 'Đà Nẵng',
  'tỉnh quảng nam': 'Đà Nẵng',
  'cần thơ': 'Cần Thơ',
  'thành phố cần thơ': 'Cần Thơ',
  'sóc trăng': 'Cần Thơ',
  'tỉnh sóc trăng': 'Cần Thơ',
  'hậu giang': 'Cần Thơ',
  'tỉnh hậu giang': 'Cần Thơ',
  'đồng nai': 'Đồng Nai',
  'tỉnh đồng nai': 'Đồng Nai',
  'bình phước': 'Đồng Nai',
  'tỉnh bình phước': 'Đồng Nai',
  'tây ninh': 'Tây Ninh',
  'tỉnh tây ninh': 'Tây Ninh',
  'long an': 'Tây Ninh',
  'tỉnh long an': 'Tây Ninh',
  'đồng tháp': 'Đồng Tháp',
  'tỉnh đồng tháp': 'Đồng Tháp',
  'tiền giang': 'Đồng Tháp',
  'tỉnh tiền giang': 'Đồng Tháp',
  'vĩnh long': 'Vĩnh Long',
  'tỉnh vĩnh long': 'Vĩnh Long',
  'bến tre': 'Vĩnh Long',
  'tỉnh bến tre': 'Vĩnh Long',
  'trà vinh': 'Vĩnh Long',
  'tỉnh trà vinh': 'Vĩnh Long',
  'an giang': 'An Giang',
  'tỉnh an giang': 'An Giang',
  'kiên giang': 'An Giang',
  'tỉnh kiên giang': 'An Giang',
  'cà mau': 'Cà Mau',
  'tỉnh cà mau': 'Cà Mau',
  'bạc liêu': 'Cà Mau',
  'tỉnh bạc liêu': 'Cà Mau',
  'tuyên quang': 'Tuyên Quang',
  'hà giang': 'Tuyên Quang',
  'lào cai': 'Lào Cai',
  'yên bái': 'Lào Cai',
  'thái nguyên': 'Thái Nguyên',
  'bắc kạn': 'Thái Nguyên',
  'bắc ninh': 'Bắc Ninh',
  'bắc giang': 'Bắc Ninh',
  'phú thọ': 'Phú Thọ',
  'vĩnh phúc': 'Phú Thọ',
  'hòa bình': 'Phú Thọ',
  'hoà bình': 'Phú Thọ',
  'hưng yên': 'Hưng Yên',
  'thái bình': 'Hưng Yên',
  'ninh bình': 'Ninh Bình',
  'hà nam': 'Ninh Bình',
  'nam định': 'Ninh Bình',
  'thanh hóa': 'Thanh Hóa',
  'thanh hoá': 'Thanh Hóa',
  'nghệ an': 'Nghệ An',
  'hà tĩnh': 'Hà Tĩnh',
  'quảng trị': 'Quảng Trị',
  'quảng bình': 'Quảng Trị',
  'quảng ngãi': 'Quảng Ngãi',
  'kon tum': 'Quảng Ngãi',
  'gia lai': 'Gia Lai',
  'bình định': 'Gia Lai',
  'khánh hòa': 'Khánh Hòa',
  'khánh hoà': 'Khánh Hòa',
  'ninh thuận': 'Khánh Hòa',
  'đắk lắk': 'Đắk Lắk',
  'phú yên': 'Đắk Lắk',
  'lâm đồng': 'Lâm Đồng',
  'đắk nông': 'Lâm Đồng',
  'bình thuận': 'Lâm Đồng',
};

export function normalizeProvinceName(rawProvince) {
  if (typeof rawProvince !== 'string') {
    return null;
  }
  const cleaned = rawProvince.trim().replace(/\s+/g, ' ');
  if (!cleaned) {
    return null;
  }
  const lowered = cleaned.toLowerCase();
  if (PROVINCE_MERGER_ALIASES[lowered]) {
    return PROVINCE_MERGER_ALIASES[lowered];
  }
  for (const prefix of ['tỉnh ', 'thành phố ', 'tp. ', 'tp ']) {
    if (lowered.startsWith(prefix)) {
      const stripped = cleaned.slice(prefix.length).trim();
      const strippedLower = stripped.toLowerCase();
      return PROVINCE_MERGER_ALIASES[strippedLower] || stripped;
    }
  }
  return cleaned;
}

export function areSameProvince(firstProvince, secondProvince) {
  const normA = normalizeProvinceName(firstProvince);
  const normB = normalizeProvinceName(secondProvince);
  if (!normA || !normB) {
    return false;
  }
  return normA.toLowerCase() === normB.toLowerCase();
}
