import { useEffect, useState } from 'react';
import { FiAlertTriangle, FiCheck, FiLock, FiNavigation, FiX } from 'react-icons/fi';
import { PROVINCE_OPTIONS } from '../../constants/userConstants';
import { getRestrictionScheduleStatus } from '../../utils/restrictionSchedule';
import { formatDistanceMeters } from './RoadRestrictionsLayer';

const RESTRICTION_TYPES = [
  { value: 'under_maintenance', label: '🚧 Đang thi công sửa chữa', desc: 'Mặt đường đang được cào bóc, thảm nhựa hoặc gia cố' },
  { value: 'full_closure', label: '⛔ Cấm toàn bộ phương tiện', desc: 'Đóng đường khẩn cấp do sạt lở, sụt lún hoặc sự cố nghiêm trọng' },
  { value: 'heavy_vehicle_ban', label: '🚛 Cấm xe tải / tải trọng lớn', desc: 'Cấm xe quá tải bảo vệ cầu đường yếu hoặc khu vực xuống cấp' },
  { value: 'lane_closure', label: '⚠️ Thu hẹp làn chạy', desc: 'Chỉ cấm một phần lòng đường, các phương tiện đi chậm' },
  { value: 'speed_limit', label: '🐌 Hạn chế tốc độ', desc: 'Giảm tốc độ do gờ mấp mô hoặc hư hỏng chờ khắc phục' },
];

const SEVERITY_OPTIONS = [
  { value: 'danger', label: 'Cực kỳ nghiêm trọng', color: '#DC2626', bg: '#FEE2E2' },
  { value: 'warning', label: 'Cảnh báo', color: '#D97706', bg: '#FEF3C7' },
  { value: 'info', label: 'Thông tin phân luồng', color: '#2563EB', bg: '#DBEAFE' },
];

function normalizeUtcIsoForParsing(raw) {
  if (!raw) return raw;
  const text = String(raw).trim();
  if (!text) return '';
  if ((text.includes('T') || text.includes(' ')) && !/([zZ]|[+-]\d{2}:?\d{2})$/.test(text)) {
    return `${text.replace(' ', 'T')}Z`;
  }
  return text;
}

function toDatetimeLocalValue(isoString, fallbackDaysOffset = 0) {
  const normalized = isoString ? normalizeUtcIsoForParsing(isoString) : null;
  const d = normalized ? new Date(normalized) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  if (!normalized && fallbackDaysOffset) {
    d.setDate(d.getDate() + fallbackDaysOffset);
  }
  const copy = new Date(d.getTime());
  copy.setMinutes(copy.getMinutes() - copy.getTimezoneOffset());
  return copy.toISOString().slice(0, 16);
}

export default function RoadRestrictionModal({
  isOpen,
  onClose,
  startPoint,
  endPoint,
  routePreview = null,
  editingRestriction = null,
  defaultProvince = '',
  isProvinceOfficer = false,
  onSave,
}) {
  const isEditing = Boolean(editingRestriction?.id);
  const [roadName, setRoadName] = useState('');
  const [province, setProvince] = useState(defaultProvince || 'TP. Hồ Chí Minh');
  const [district, setDistrict] = useState('');
  const [ward, setWard] = useState('');
  const [restrictionType, setRestrictionType] = useState('under_maintenance');
  const [severity, setSeverity] = useState('warning');
  const [reason, setReason] = useState('');
  const [startDate, setStartDate] = useState(() => toDatetimeLocalValue(null, 0));
  const [endDate, setEndDate] = useState(() => toDatetimeLocalValue(null, 7));
  const [isActive, setIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, submitting, onClose]);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setErrorMessage('');

    if (editingRestriction) {
      setRoadName(editingRestriction.road_name || routePreview?.road_name || '');
      setProvince(
        isProvinceOfficer && defaultProvince
          ? defaultProvince
          : editingRestriction.province || routePreview?.province || 'TP. Hồ Chí Minh'
      );
      setDistrict(editingRestriction.district || routePreview?.district || '');
      setWard(editingRestriction.ward || routePreview?.ward || '');
      setRestrictionType(editingRestriction.restriction_type || 'under_maintenance');
      setSeverity(editingRestriction.severity || 'warning');
      setReason(editingRestriction.reason || '');
      setStartDate(toDatetimeLocalValue(editingRestriction.start_date, 0));
      setEndDate(editingRestriction.end_date ? toDatetimeLocalValue(editingRestriction.end_date, 0) : '');
      setIsActive(Boolean(editingRestriction.is_active));
    } else {
      setRoadName(routePreview?.road_name || '');
      setProvince(
        isProvinceOfficer && defaultProvince
          ? defaultProvince
          : routePreview?.province || defaultProvince || 'TP. Hồ Chí Minh'
      );
      setDistrict(routePreview?.district || '');
      setWard(routePreview?.ward || '');
      setRestrictionType('under_maintenance');
      setSeverity('warning');
      setReason('');
      setStartDate(toDatetimeLocalValue(null, 0));
      setEndDate(toDatetimeLocalValue(null, 7));
      setIsActive(true);
    }
  }, [isOpen, editingRestriction, routePreview, defaultProvince, isProvinceOfficer]);

  if (!isOpen) return null;

  const effStartLat = Number(
    routePreview?.start_latitude ??
      startPoint?.latitude ??
      startPoint?.lat ??
      editingRestriction?.start_latitude
  );
  const effStartLng = Number(
    routePreview?.start_longitude ??
      startPoint?.longitude ??
      startPoint?.lng ??
      editingRestriction?.start_longitude
  );
  const effEndLat = Number(
    routePreview?.end_latitude ??
      endPoint?.latitude ??
      endPoint?.lat ??
      editingRestriction?.end_latitude
  );
  const effEndLng = Number(
    routePreview?.end_longitude ??
      endPoint?.longitude ??
      endPoint?.lng ??
      editingRestriction?.end_longitude
  );

  const effectiveCoords =
    Array.isArray(routePreview?.coordinates) && routePreview.coordinates.length >= 2
      ? routePreview.coordinates
      : Array.isArray(editingRestriction?.coordinates) && editingRestriction.coordinates.length >= 2
      ? editingRestriction.coordinates
      : null;

  const effectiveDistance =
    routePreview?.distance_meters ?? editingRestriction?.route_distance_meters ?? null;
  const editingScheduleStatus = editingRestriction
    ? getRestrictionScheduleStatus(editingRestriction)
    : 'active';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!roadName.trim()) {
      setErrorMessage('Vui lòng nhập tên tuyến đường');
      return;
    }
    if (!reason.trim()) {
      setErrorMessage('Vui lòng nhập lý do hạn chế');
      return;
    }
    if (
      !Number.isFinite(effStartLat) ||
      !Number.isFinite(effStartLng) ||
      !Number.isFinite(effEndLat) ||
      !Number.isFinite(effEndLng)
    ) {
      setErrorMessage('Thiếu tọa độ Điểm đầu hoặc Điểm cuối hợp lệ');
      return;
    }
    if (startDate && endDate && new Date(startDate).getTime() > new Date(endDate).getTime()) {
      setErrorMessage('Thời gian kết thúc phải lớn hơn hoặc bằng thời gian bắt đầu');
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage('');
      await onSave({
        id: editingRestriction?.id || undefined,
        road_name: roadName.trim(),
        province: isProvinceOfficer ? defaultProvince : province.trim(),
        district: district.trim() || null,
        ward: ward.trim() || null,
        start_latitude: Number(effStartLat.toFixed(6)),
        start_longitude: Number(effStartLng.toFixed(6)),
        end_latitude: Number(effEndLat.toFixed(6)),
        end_longitude: Number(effEndLng.toFixed(6)),
        ...(effectiveCoords ? { coordinates: effectiveCoords } : {}),
        ...(effectiveDistance !== null ? { route_distance_meters: Number(effectiveDistance) } : {}),
        restriction_type: restrictionType,
        severity,
        reason: reason.trim(),
        start_date: startDate ? new Date(startDate).toISOString() : new Date().toISOString(),
        end_date: endDate ? new Date(endDate).toISOString() : null,
        is_active: isEditing ? isActive : true,
      });
      onClose();
    } catch (err) {
      setErrorMessage(err.message || 'Không thể lưu đoạn đường hạn chế. Vui lòng thử lại.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={styles.backdrop}>
      <div style={styles.modal}>
        {/* Header */}
        <div style={styles.header}>
          <div style={styles.headerLeft}>
            <div style={styles.iconCircle}>
              <FiAlertTriangle size={22} color="#DC2626" />
            </div>
            <div>
              <h3 style={styles.title}>
                {isEditing ? 'Chỉnh Sửa Đoạn Đường Hạn Chế' : 'Thiết Lập Đoạn Đường Hạn Chế Lưu Thông'}
              </h3>
              <p style={styles.subtitle}>
                {isEditing
                  ? 'Cập nhật thông tin hoặc lộ trình đã chọn cho đoạn tuyến hạn chế'
                  : 'Tự động khít điểm A - B vào tim đường và lưu hình học đoạn tuyến phù hợp nhất'}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} style={styles.closeBtn} title="Đóng">
            <FiX size={20} />
          </button>
        </div>

        {/* Coords & snapped corridor summary */}
        <div style={styles.coordsCard}>
          <div style={styles.coordCol}>
            <div style={styles.coordLabel}>
              <span style={{ ...styles.pointDot, background: '#16A34A' }} />
              <strong>Điểm đầu (A):</strong>
            </div>
            <div style={styles.coordVal}>
              {Number.isFinite(effStartLat)
                ? `${effStartLat.toFixed(5)}, ${effStartLng.toFixed(5)}`
                : 'Chưa chọn'}
            </div>
          </div>
          <div style={styles.coordArrow}>➔</div>
          <div style={styles.coordCol}>
            <div style={styles.coordLabel}>
              <span style={{ ...styles.pointDot, background: '#DC2626' }} />
              <strong>Điểm cuối (B):</strong>
            </div>
            <div style={styles.coordVal}>
              {Number.isFinite(effEndLat)
                ? `${effEndLat.toFixed(5)}, ${effEndLng.toFixed(5)}`
                : 'Chưa chọn'}
            </div>
          </div>
        </div>

        {(effectiveCoords || effectiveDistance) && (
          <div style={styles.snapBanner}>
            <FiNavigation size={14} color="#1D4ED8" />
            <span>
              {routePreview?.snapped === false
                ? 'Đang dùng đoạn nối trực tiếp (OSRM ngoại tuyến)'
                : 'Đã tự khít đoạn đường theo mạng lưới giao thông'}
              {effectiveDistance ? ` • Chiều dài: ${formatDistanceMeters(effectiveDistance)}` : ''}
              {effectiveCoords ? ` • ${effectiveCoords.length} nút tọa độ` : ''}
            </span>
          </div>
        )}

        {errorMessage ? (
          <div style={styles.errorAlert}>
            <span>{errorMessage}</span>
          </div>
        ) : null}

        <form onSubmit={handleSubmit} style={styles.form}>
          <div style={styles.row}>
            <div style={styles.fieldCol}>
              <label style={styles.label}>
                Tên tuyến đường <span style={styles.req}>*</span>
              </label>
              <input
                type="text"
                placeholder="VD: Quốc lộ 13, Đại lộ Bình Dương, ĐT 743..."
                value={roadName}
                onChange={(e) => setRoadName(e.target.value)}
                style={styles.input}
                required
              />
            </div>
            <div style={styles.fieldCol}>
              <label style={styles.label}>
                Tỉnh / Thành phố quản lý <span style={styles.req}>*</span>
              </label>
              {isProvinceOfficer ? (
                <div style={styles.lockedProvinceBox} title="Cố định theo phạm vi tỉnh quản lý">
                  <FiLock size={14} color="#1D4ED8" />
                  <span style={styles.lockedProvinceText}>{defaultProvince || 'TP. Hồ Chí Minh'}</span>
                  <span style={styles.lockedBadge}>Cấp tỉnh</span>
                </div>
              ) : (
                <select
                  value={province}
                  onChange={(e) => setProvince(e.target.value)}
                  style={styles.select}
                >
                  {PROVINCE_OPTIONS.map((prov) => (
                    <option key={prov} value={prov}>
                      {prov}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div style={styles.row}>
            <div style={styles.fieldCol}>
              <label style={styles.label}>Quận / Huyện / Thành phố trực thuộc</label>
              <input
                type="text"
                placeholder="VD: Thành phố Thủ Dầu Một, Quận 1..."
                value={district}
                onChange={(e) => setDistrict(e.target.value)}
                style={styles.input}
              />
            </div>
            <div style={styles.fieldCol}>
              <label style={styles.label}>Phường / Xã</label>
              <input
                type="text"
                placeholder="VD: Phường Hiệp Thành, Phường Phú Hòa..."
                value={ward}
                onChange={(e) => setWard(e.target.value)}
                style={styles.input}
              />
            </div>
          </div>

          <div style={styles.row}>
            <div style={styles.fieldCol}>
              <label style={styles.label}>Loại hình hạn chế</label>
              <select
                value={restrictionType}
                onChange={(e) => setRestrictionType(e.target.value)}
                style={styles.select}
              >
                {RESTRICTION_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>
            <div style={styles.fieldCol}>
              <label style={styles.label}>Mức độ cảnh báo</label>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value)}
                style={styles.select}
              >
                {SEVERITY_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div style={styles.fieldFull}>
            <label style={styles.label}>
              Lý do hạn chế / Nội dung thông báo <span style={styles.req}>*</span>
            </label>
            <textarea
              rows={2}
              placeholder="VD: Thi công sửa chữa cào bóc thảm nhựa bù lún đoạn km 14 - km 15. Đề nghị phương tiện giảm tốc độ hoặc chuyển hướng."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              style={styles.textarea}
              required
            />
          </div>

          <div style={styles.row}>
            <div style={styles.fieldCol}>
              <label style={styles.label}>Thời gian bắt đầu</label>
              <input
                type="datetime-local"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                style={styles.input}
              />
            </div>
            <div style={styles.fieldCol}>
              <label style={styles.label}>Thời gian dự kiến kết thúc</label>
              <input
                type="datetime-local"
                value={endDate}
                onChange={(e) => {
                  const nextEnd = e.target.value;
                  setEndDate(nextEnd);
                  if (
                    editingScheduleStatus === 'expired' &&
                    nextEnd &&
                    new Date(nextEnd).getTime() > Date.now()
                  ) {
                    setIsActive(true);
                  }
                }}
                style={styles.input}
              />
            </div>
          </div>

          {isEditing && (
            <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 10, backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, color: '#0F172A', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span>Kích hoạt áp dụng theo lịch (tự tắt khi quá thời gian kết thúc)</span>
              </label>
              {editingScheduleStatus === 'expired' && (
                <div style={{ marginTop: 6, fontSize: 12, color: '#B45309' }}>
                  Tuyến này đã tự tắt do hết hạn. Hãy chọn thời gian kết thúc mới ở tương lai để kích hoạt lại.
                </div>
              )}
            </div>
          )}

          <div style={styles.actions}>
            <button type="button" onClick={onClose} style={styles.cancelBtn} disabled={submitting}>
              Hủy bỏ
            </button>
            <button type="submit" style={styles.submitBtn} disabled={submitting}>
              <FiCheck size={16} />
              <span>
                {submitting
                  ? 'Đang lưu...'
                  : isEditing
                  ? 'Cập nhật đoạn đường hạn chế'
                  : 'Lưu đoạn đường hạn chế'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const styles = {
  backdrop: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    backdropFilter: 'blur(4px)',
    zIndex: 1200,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  modal: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    width: '100%',
    maxWidth: 620,
    maxHeight: 'calc(100vh - 32px)',
    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
    display: 'flex',
    flexDirection: 'column',
    overflowY: 'auto',
    animation: 'fadeIn 0.2s ease-out',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '20px 24px 16px',
    borderBottom: '1px solid #E2E8F0',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
  },
  iconCircle: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#FEE2E2',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  title: {
    fontSize: 17,
    fontWeight: 800,
    color: '#0F172A',
    margin: 0,
  },
  subtitle: {
    fontSize: 12.5,
    color: '#64748B',
    margin: '3px 0 0 0',
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    color: '#94A3B8',
    cursor: 'pointer',
    padding: 6,
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'background 0.15s',
  },
  coordsCard: {
    margin: '16px 24px 0',
    padding: '12px 16px',
    backgroundColor: '#F8FAFC',
    borderRadius: 12,
    border: '1px solid #E2E8F0',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  coordCol: {
    flex: 1,
  },
  coordLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    color: '#475569',
  },
  pointDot: {
    width: 9,
    height: 9,
    borderRadius: '50%',
    display: 'inline-block',
  },
  coordVal: {
    fontFamily: 'monospace',
    fontSize: 13,
    fontWeight: 700,
    color: '#0F172A',
    marginTop: 2,
  },
  coordArrow: {
    color: '#94A3B8',
    fontSize: 16,
    fontWeight: 800,
  },
  snapBanner: {
    margin: '10px 24px 0',
    padding: '8px 12px',
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    border: '1px solid #BFDBFE',
    color: '#1E40AF',
    fontSize: 12,
    fontWeight: 600,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  errorAlert: {
    margin: '12px 24px 0',
    padding: '10px 14px',
    backgroundColor: '#FEF2F2',
    color: '#B91C1C',
    borderRadius: 8,
    fontSize: 13,
    border: '1px solid #FECACA',
  },
  form: {
    padding: '16px 24px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  row: {
    display: 'flex',
    gap: 14,
  },
  fieldCol: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
  },
  fieldFull: {
    display: 'flex',
    flexDirection: 'column',
    gap: 5,
  },
  label: {
    fontSize: 12.5,
    fontWeight: 700,
    color: '#334155',
  },
  req: {
    color: '#DC2626',
  },
  input: {
    padding: '9px 12px',
    borderRadius: 10,
    border: '1.5px solid #CBD5E1',
    fontSize: 13.5,
    color: '#0F172A',
    outline: 'none',
    backgroundColor: '#FFFFFF',
  },
  select: {
    padding: '9px 12px',
    borderRadius: 10,
    border: '1.5px solid #CBD5E1',
    fontSize: 13.5,
    color: '#0F172A',
    outline: 'none',
    backgroundColor: '#FFFFFF',
  },
  textarea: {
    padding: '9px 12px',
    borderRadius: 10,
    border: '1.5px solid #CBD5E1',
    fontSize: 13.5,
    color: '#0F172A',
    outline: 'none',
    resize: 'vertical',
  },
  lockedProvinceBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '9px 12px',
    borderRadius: 10,
    backgroundColor: '#EFF6FF',
    border: '1.5px solid #BFDBFE',
  },
  lockedProvinceText: {
    fontSize: 13.5,
    fontWeight: 700,
    color: '#1E40AF',
    flex: 1,
  },
  lockedBadge: {
    fontSize: 11,
    fontWeight: 700,
    padding: '2px 8px',
    borderRadius: 6,
    backgroundColor: '#DBEAFE',
    color: '#1D4ED8',
  },
  actions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 6,
    paddingTop: 14,
    borderTop: '1px solid #E2E8F0',
  },
  cancelBtn: {
    padding: '10px 18px',
    borderRadius: 10,
    border: '1px solid #CBD5E1',
    backgroundColor: '#FFFFFF',
    color: '#475569',
    fontSize: 13.5,
    fontWeight: 600,
    cursor: 'pointer',
  },
  submitBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '10px 20px',
    borderRadius: 10,
    border: 'none',
    backgroundColor: '#DC2626',
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: 700,
    cursor: 'pointer',
    boxShadow: '0 4px 12px rgba(220, 38, 38, 0.25)',
  },
};
