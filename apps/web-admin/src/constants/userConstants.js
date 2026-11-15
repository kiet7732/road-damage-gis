import {
  FiTool,
  FiUser,
  FiShield,
  FiAward,
  FiMapPin,
} from 'react-icons/fi';

export const MERGED_PROVINCE_DETAILS = {
  'TP. Hồ Chí Minh': {
    code: '79',
    level: 'Thành phố trực thuộc TW',
    mergedFrom: ['TP. Hồ Chí Minh', 'Bình Dương', 'Bà Rịa - Vũng Tàu'],
  },
  'Hà Nội': {
    code: '01',
    level: 'Thành phố trực thuộc TW',
    mergedFrom: ['TP. Hà Nội'],
  },
  'Đà Nẵng': {
    code: '48',
    level: 'Thành phố trực thuộc TW',
    mergedFrom: ['TP. Đà Nẵng', 'Quảng Nam'],
  },
  'Cần Thơ': {
    code: '92',
    level: 'Thành phố trực thuộc TW',
    mergedFrom: ['TP. Cần Thơ', 'Sóc Trăng', 'Hậu Giang'],
  },
  'Hải Phòng': {
    code: '31',
    level: 'Thành phố trực thuộc TW',
    mergedFrom: ['TP. Hải Phòng', 'Hải Dương'],
  },
  Huế: {
    code: '46',
    level: 'Thành phố trực thuộc TW',
    mergedFrom: ['TP. Huế'],
  },
  'Đồng Nai': {
    code: '75',
    level: 'Tỉnh',
    mergedFrom: ['Đồng Nai', 'Bình Phước'],
  },
  'Tây Ninh': {
    code: '80',
    level: 'Tỉnh',
    mergedFrom: ['Tây Ninh', 'Long An'],
  },
  'Đồng Tháp': {
    code: '82',
    level: 'Tỉnh',
    mergedFrom: ['Đồng Tháp', 'Tiền Giang'],
  },
  'Vĩnh Long': {
    code: '86',
    level: 'Tỉnh',
    mergedFrom: ['Vĩnh Long', 'Bến Tre', 'Trà Vinh'],
  },
  'An Giang': {
    code: '91',
    level: 'Tỉnh',
    mergedFrom: ['An Giang', 'Kiên Giang'],
  },
  'Cà Mau': {
    code: '96',
    level: 'Tỉnh',
    mergedFrom: ['Cà Mau', 'Bạc Liêu'],
  },
  'Lâm Đồng': {
    code: '68',
    level: 'Tỉnh',
    mergedFrom: ['Lâm Đồng', 'Đắk Nông', 'Bình Thuận'],
  },
  'Đắk Lắk': {
    code: '66',
    level: 'Tỉnh',
    mergedFrom: ['Đắk Lắk', 'Phú Yên'],
  },
  'Khánh Hòa': {
    code: '56',
    level: 'Tỉnh',
    mergedFrom: ['Khánh Hòa', 'Ninh Thuận'],
  },
  'Gia Lai': {
    code: '52',
    level: 'Tỉnh',
    mergedFrom: ['Gia Lai', 'Bình Định'],
  },
  'Quảng Ngãi': {
    code: '51',
    level: 'Tỉnh',
    mergedFrom: ['Quảng Ngãi', 'Kon Tum'],
  },
  'Quảng Trị': {
    code: '44',
    level: 'Tỉnh',
    mergedFrom: ['Quảng Trị', 'Quảng Bình'],
  },
  'Nghệ An': {
    code: '40',
    level: 'Tỉnh',
    mergedFrom: ['Nghệ An'],
  },
  'Thanh Hóa': {
    code: '38',
    level: 'Tỉnh',
    mergedFrom: ['Thanh Hóa'],
  },
  'Hà Tĩnh': {
    code: '42',
    level: 'Tỉnh',
    mergedFrom: ['Hà Tĩnh'],
  },
  'Ninh Bình': {
    code: '37',
    level: 'Tỉnh',
    mergedFrom: ['Ninh Bình', 'Hà Nam', 'Nam Định'],
  },
  'Hưng Yên': {
    code: '33',
    level: 'Tỉnh',
    mergedFrom: ['Hưng Yên', 'Thái Bình'],
  },
  'Quảng Ninh': {
    code: '22',
    level: 'Tỉnh',
    mergedFrom: ['Quảng Ninh'],
  },
  'Bắc Ninh': {
    code: '24',
    level: 'Tỉnh',
    mergedFrom: ['Bắc Ninh', 'Bắc Giang'],
  },
  'Phú Thọ': {
    code: '25',
    level: 'Tỉnh',
    mergedFrom: ['Phú Thọ', 'Vĩnh Phúc', 'Hòa Bình'],
  },
  'Thái Nguyên': {
    code: '19',
    level: 'Tỉnh',
    mergedFrom: ['Thái Nguyên', 'Bắc Kạn'],
  },
  'Lào Cai': {
    code: '15',
    level: 'Tỉnh',
    mergedFrom: ['Lào Cai', 'Yên Bái'],
  },
  'Tuyên Quang': {
    code: '08',
    level: 'Tỉnh',
    mergedFrom: ['Tuyên Quang', 'Hà Giang'],
  },
  'Cao Bằng': {
    code: '04',
    level: 'Tỉnh',
    mergedFrom: ['Cao Bằng'],
  },
  'Lạng Sơn': {
    code: '20',
    level: 'Tỉnh',
    mergedFrom: ['Lạng Sơn'],
  },
  'Sơn La': {
    code: '14',
    level: 'Tỉnh',
    mergedFrom: ['Sơn La'],
  },
  'Điện Biên': {
    code: '11',
    level: 'Tỉnh',
    mergedFrom: ['Điện Biên'],
  },
  'Lai Châu': {
    code: '12',
    level: 'Tỉnh',
    mergedFrom: ['Lai Châu'],
  },
};

export const PROVINCE_OPTIONS = Object.keys(MERGED_PROVINCE_DETAILS);

export function getProvinceOptionLabel(provinceName) {
  const detail = MERGED_PROVINCE_DETAILS[provinceName];
  if (!detail) return provinceName;
  if (detail.mergedFrom.length > 1) {
    return `${provinceName} (gộp ${detail.mergedFrom.join(' + ')})`;
  }
  return `${provinceName} (giữ nguyên)`;
}

export function getProvinceMergerSummary(provinceName) {
  const detail = MERGED_PROVINCE_DETAILS[provinceName];
  if (!detail) return '';
  if (detail.mergedFrom.length > 1) {
    return `Gồm ${detail.mergedFrom.join(' + ')}`;
  }
  return 'Giữ nguyên địa giới (NQ 202/2025/QH15)';
}

export const PROVINCE_DISTRICTS_MAP = {
  'TP. Hồ Chí Minh': [
    'Thành phố Thủ Đức',
    'Quận 1',
    'Quận 3',
    'Quận 4',
    'Quận 5',
    'Quận 6',
    'Quận 7',
    'Quận 8',
    'Quận 10',
    'Quận 11',
    'Quận 12',
    'Quận Bình Thạnh',
    'Quận Gò Vấp',
    'Quận Phú Nhuận',
    'Quận Tân Bình',
    'Quận Tân Phú',
    'Quận Bình Tân',
    'Huyện Bình Chánh',
    'Huyện Củ Chi',
    'Huyện Hóc Môn',
    'Huyện Nhà Bè',
    'Huyện Cần Giờ',
    'Thành phố Thủ Dầu Một',
    'Thành phố Thuận An',
    'Thành phố Dĩ An',
    'Thành phố Bến Cát',
    'Thành phố Tân Uyên',
    'Huyện Bàu Bàng',
    'Huyện Bắc Tân Uyên',
    'Huyện Dầu Tiếng',
    'Huyện Phú Giáo',
    'Thành phố Vũng Tàu',
    'Thành phố Bà Rịa',
    'Thành phố Phú Mỹ',
  ],
  'Đồng Nai': [
    'Thành phố Biên Hòa',
    'Thành phố Long Khánh',
    'Huyện Long Thành',
    'Huyện Nhơn Trạch',
    'Huyện Trảng Bom',
    'Huyện Vĩnh Cửu',
    'Thành phố Đồng Xoài',
    'Thị xã Phước Long',
    'Thị xã Bình Long',
    'Thị xã Chơn Thành',
  ],
};

export const DISTRICT_OPTIONS = [
  'Thành phố Thủ Dầu Một',
  'Thành phố Thuận An',
  'Thành phố Dĩ An',
  'Thành phố Bến Cát',
  'Thành phố Tân Uyên',
  'Huyện Bàu Bàng',
  'Huyện Bắc Tân Uyên',
  'Huyện Dầu Tiếng',
  'Huyện Phú Giáo',
  'Thành phố Thủ Đức',
  'Quận 1',
  'Quận 3',
  'Quận 4',
  'Quận 5',
  'Quận 6',
  'Quận 7',
  'Quận 8',
  'Quận 10',
  'Quận 11',
  'Quận 12',
  'Quận Bình Thạnh',
  'Quận Gò Vấp',
  'Quận Phú Nhuận',
  'Quận Tân Bình',
  'Quận Tân Phú',
  'Quận Bình Tân',
];

export const ROLE_CONFIGS = {
  field_engineer: {
    label: 'Kỹ sư hiện trường',
    color: '#1D4ED8',
    bg: '#EFF6FF',
    border: '#BFDBFE',
    icon: FiTool,
  },
  reporter: {
    label: 'Người phản ánh',
    color: '#047857',
    bg: '#ECFDF5',
    border: '#A7F3D0',
    icon: FiUser,
  },
  district_officer: {
    label: 'Cán bộ địa bàn',
    color: '#7C3AED',
    bg: '#F5F3FF',
    border: '#DDD6FE',
    icon: FiShield,
  },
  officer: {
    label: 'Cán bộ địa bàn',
    color: '#7C3AED',
    bg: '#F5F3FF',
    border: '#DDD6FE',
    icon: FiShield,
  },
  province_officer: {
    label: 'Quản trị viên cấp tỉnh',
    color: '#0284C7',
    bg: '#E0F2FE',
    border: '#BAE6FD',
    icon: FiMapPin,
  },
  provincial_admin: {
    label: 'Quản trị viên cấp tỉnh',
    color: '#0284C7',
    bg: '#E0F2FE',
    border: '#BAE6FD',
    icon: FiMapPin,
  },
  admin: {
    label: 'Quản trị viên hệ thống',
    color: '#B45309',
    bg: '#FFFBEB',
    border: '#FDE68A',
    icon: FiAward,
  },
  system_admin: {
    label: 'Quản trị viên hệ thống',
    color: '#B45309',
    bg: '#FFFBEB',
    border: '#FDE68A',
    icon: FiAward,
  },
  super_admin: {
    label: 'Quản trị viên hệ thống',
    color: '#B45309',
    bg: '#FFFBEB',
    border: '#FDE68A',
    icon: FiAward,
  },
};
