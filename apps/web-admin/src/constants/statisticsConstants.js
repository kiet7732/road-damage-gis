export const PROVINCE_DISTRICTS = {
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
    'Huyện Cần Giờ',
    'Huyện Củ Chi',
    'Huyện Hóc Môn',
    'Huyện Nhà Bè',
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

export const ALL_DISTRICTS = [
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

export const PRESETS = [
  { id: '7days', label: '7 ngày qua' },
  { id: '30days', label: '30 ngày qua' },
  { id: 'thisMonth', label: 'Tháng này' },
  { id: 'all', label: 'Toàn thời gian' },
  { id: 'custom', label: 'Tùy chọn' },
];

export function formatLocalDateYmd(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getPresetDates(presetId) {
  const now = new Date();
  const todayStr = formatLocalDateYmd(now);

  if (presetId === '7days') {
    const d = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    return { fromDate: formatLocalDateYmd(d), toDate: todayStr };
  }
  if (presetId === '30days') {
    const d = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    return { fromDate: formatLocalDateYmd(d), toDate: todayStr };
  }
  if (presetId === 'thisMonth') {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return { fromDate: `${y}-${m}-01`, toDate: todayStr };
  }
  if (presetId === 'all') {
    return { fromDate: '', toDate: '' };
  }
  return null;
}
