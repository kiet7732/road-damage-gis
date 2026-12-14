import Panel from '../Panel';
import StatusBadge from '../StatusBadge';
import { UI_COLORS } from '../../constants/statusColors';
import { formatCoordinate, formatDateTime } from '../../utils/formatters';
import { getEffectiveDamageType, getEffectiveDamageTypeLabel } from '../../utils/reportDamage';
import { getLocationSourceLabel } from './reportDetailConstants';

export function DetailItem({ label, value }) {
  return (
    <div style={styles.detailCard}>
      <div style={styles.detailLabel}>{label}</div>
      <div style={styles.detailValue}>{value}</div>
    </div>
  );
}

export default function ReportInfoCard({ report }) {
  if (!report) return null;

  const addressValue =
    report.formatted_address ||
    [report.road_name, report.ward, report.district].filter(Boolean).join(', ') ||
    'Chưa cập nhật địa chỉ';

  const coordParts = [formatCoordinate(report.latitude, report.longitude)];
  if (report.gps_accuracy) {
    coordParts.push(`±${Math.round(report.gps_accuracy)}m`);
  }
  if (report.location_source) {
    coordParts.push(getLocationSourceLabel(report.location_source));
  }

  return (
    <Panel title="Thông tin phản ánh">
      <div style={styles.infoGrid}>
        <DetailItem label="Mã phản ánh" value={report.id} />
        <DetailItem label="Trạng thái" value={<StatusBadge status={report.status} size="sm" />} />
        <DetailItem
          label="Loại hư hỏng"
          value={`${getEffectiveDamageType(report)} - ${getEffectiveDamageTypeLabel(report)}`}
        />
        <DetailItem label="Người gửi" value={report.reporter_email || report.user_id || 'Ẩn danh'} />
        <DetailItem label="Thời điểm ghi nhận" value={formatDateTime(report.created_at)} />
        <DetailItem label="Tỉnh / Thành phố" value={report.province || 'Chưa xác định'} />
        <DetailItem label="Địa chỉ" value={addressValue} />
        <DetailItem label="Tọa độ GPS" value={coordParts.join(' · ')} />
      </div>

      <div style={styles.noteBox}>
        <strong style={styles.noteTitle}>Ghi chú người gửi</strong>
        <div style={styles.noteContent}>{report.note || 'Không có ghi chú.'}</div>
      </div>
    </Panel>
  );
}

const styles = {
  infoGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: 10,
  },
  detailCard: {
    display: 'grid',
    gap: 4,
    padding: '10px 12px',
    borderRadius: 12,
    background: UI_COLORS.surfaceMuted,
    border: `1px solid ${UI_COLORS.border}`,
  },
  detailLabel: {
    color: UI_COLORS.textMuted,
    fontSize: 12,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  detailValue: {
    color: UI_COLORS.text,
    fontSize: 14,
    fontWeight: 800,
    lineHeight: 1.45,
    overflowWrap: 'anywhere',
  },
  noteBox: {
    marginTop: 16,
    display: 'grid',
    gap: 10,
    padding: 16,
    borderRadius: 16,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surfaceMuted,
  },
  noteTitle: {
    color: UI_COLORS.text,
    fontSize: 14,
    fontWeight: 900,
  },
  noteContent: {
    color: UI_COLORS.textMuted,
    fontSize: 14,
    lineHeight: 1.6,
  },
};
