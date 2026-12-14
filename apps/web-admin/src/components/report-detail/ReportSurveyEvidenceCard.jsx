import {
  FiAlertTriangle,
  FiCamera,
  FiCheckCircle,
  FiInfo,
  FiMaximize2,
} from 'react-icons/fi';
import Panel from '../Panel';
import { DAMAGE_TYPES, UI_COLORS } from '../../constants/statusColors';
import { formatDateTime } from '../../utils/formatters';
import { getAiPredictedDamageType } from '../../utils/reportDamage';
import { getPriorityBadgeConfig, getSeverityBadgeConfig } from './reportDetailConstants';
import { DetailItem } from './ReportInfoCard';

export default function ReportSurveyEvidenceCard({ report, onSelectPhoto }) {
  if (!report) return null;

  return (
    <>
      <Panel title="Khảo sát thực địa (Kỹ sư)">
        {/* Check-in Status Banner */}
        <div
          style={{
            ...styles.checkinBanner,
            background: report.field_checked_in_at ? '#F0FDF4' : '#FFFBEB',
            borderColor: report.field_checked_in_at ? '#86EFAC' : '#FDE68A',
          }}
        >
          <div style={styles.checkinBannerHeader}>
            {report.field_checked_in_at ? (
              <FiCheckCircle size={18} color="#15803D" />
            ) : (
              <FiAlertTriangle size={18} color="#B45309" />
            )}
            <strong
              style={{
                color: report.field_checked_in_at ? '#15803D' : '#B45309',
                fontSize: 13.5,
                fontWeight: 900,
              }}
            >
              {report.field_checked_in_at
                ? '✓ Đã check-in tại hiện trường'
                : 'Chưa check-in tại hiện trường'}
            </strong>
          </div>

          {report.field_checked_in_at ? (
            <div style={styles.checkinGrid}>
              <DetailItem
                label="Kỹ sư thực hiện"
                value={report.claimed_by_engineer_name || report.claimed_by_engineer_id || 'Kỹ sư hiện trường'}
              />
              <DetailItem
                label="Cự ly tới điểm sự cố"
                value={
                  report.field_checked_in_distance_meters != null &&
                  Number.isFinite(Number(report.field_checked_in_distance_meters))
                    ? `${Number(report.field_checked_in_distance_meters).toFixed(2)}m`
                    : '≤ 30m'
                }
              />
              <DetailItem
                label="Độ chính xác GPS"
                value={report.field_checked_in_accuracy ? `±${Math.round(report.field_checked_in_accuracy)}m` : '—'}
              />
              <DetailItem
                label="Thời điểm check-in"
                value={formatDateTime(report.field_checked_in_at)}
              />
            </div>
          ) : (
            <div style={styles.checkinMutedText}>
              Kỹ sư chưa xác nhận có mặt tại điểm sự cố.
            </div>
          )}
        </div>

        {/* Technical Survey Results */}
        {report.field_verified_damage_type
        || report.survey_completed_at
        || ['survey_completed', 'surveyed'].includes(String(report.field_status || '').toLowerCase()) ? (
          <div style={{ marginTop: 14, display: 'grid', gap: 12 }}>
            <div style={styles.infoGrid}>
              <DetailItem
                label="Loại hư hỏng xác minh"
                value={
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={styles.verifiedTag}>
                      {report.field_verified_damage_type} - {DAMAGE_TYPES[report.field_verified_damage_type]?.label || 'Chưa xác định'}
                    </span>
                    <span style={styles.comparisonMeta}>
                      {report.field_verified_damage_type === getAiPredictedDamageType(report)
                        ? '(Khớp AI)'
                        : `(Sửa từ AI: ${getAiPredictedDamageType(report)})`}
                    </span>
                  </div>
                }
              />
              <DetailItem
                label="Mức độ nghiêm trọng"
                value={
                  report.field_severity ? (
                    (() => {
                      const sCfg = getSeverityBadgeConfig(report.field_severity);
                      return (
                        <span
                          style={{
                            ...styles.badgePill,
                            color: sCfg.text,
                            background: sCfg.background,
                            borderColor: sCfg.border,
                          }}
                        >
                          {sCfg.label}
                        </span>
                      );
                    })()
                  ) : (
                    'Chưa đánh giá'
                  )
                }
              />
              <DetailItem
                label="Ưu tiên xử lý"
                value={
                  report.field_priority ? (
                    (() => {
                      const pCfg = getPriorityBadgeConfig(report.field_priority);
                      return (
                        <span
                          style={{
                            ...styles.badgePill,
                            color: pCfg.text,
                            background: pCfg.background,
                            borderColor: pCfg.border,
                          }}
                        >
                          {pCfg.label}
                        </span>
                      );
                    })()
                  ) : (
                    'Chưa đánh giá'
                  )
                }
              />
              <DetailItem
                label="Thời điểm khảo sát"
                value={formatDateTime(report.survey_completed_at || report.updated_at)}
              />
            </div>

            <div style={styles.noteBox}>
              <strong style={styles.noteTitle}>Ghi chú kỹ thuật</strong>
              <div style={styles.noteContent}>
                {report.field_note || 'Không có ghi chú kỹ thuật.'}
              </div>
            </div>
          </div>
        ) : (
          <div style={styles.surveyEmptyBox}>
            <FiInfo size={16} color={UI_COLORS.textMuted} />
            <span>Chưa có phiếu khảo sát từ kỹ sư.</span>
          </div>
        )}
      </Panel>

      <Panel title="Ảnh khảo sát hiện trường">
        {Array.isArray(report.attachments) && report.attachments.length > 0 ? (
          <div style={styles.attachmentsGrid}>
            {report.attachments.map((att, idx) => (
              <div
                key={att.id || idx}
                style={styles.attachmentCard}
                onClick={() => onSelectPhoto(att)}
                title="Bấm để xem ảnh phóng to"
              >
                <div style={styles.attachmentImageWrap}>
                  <img
                    src={att.file_url}
                    alt={`Ảnh khảo sát ${idx + 1}`}
                    loading="lazy"
                    decoding="async"
                    style={styles.attachmentImg}
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  <div style={styles.attachmentHoverOverlay}>
                    <FiMaximize2 size={20} color="#FFFFFF" />
                    <span style={styles.attachmentHoverText}>Phóng to</span>
                  </div>
                </div>
                <div style={styles.attachmentMeta}>
                  <div style={styles.attachmentTitle}>Ảnh thực địa #{idx + 1}</div>
                  <div style={styles.attachmentTime}>{formatDateTime(att.created_at)}</div>
                  {att.note ? <div style={styles.attachmentNote}>{att.note}</div> : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={styles.surveyEmptyBox}>
            <FiCamera size={18} color={UI_COLORS.textMuted} />
            <span>Chưa có ảnh khảo sát hiện trường.</span>
          </div>
        )}
      </Panel>
    </>
  );
}

const styles = {
  checkinBanner: {
    padding: 16,
    borderRadius: 14,
    border: '1px solid',
    display: 'grid',
    gap: 12,
  },
  checkinBannerHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  checkinGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
    gap: 10,
  },
  checkinMutedText: {
    color: '#92400E',
    fontSize: 13,
    lineHeight: 1.5,
  },
  infoGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: 12,
  },
  verifiedTag: {
    display: 'inline-block',
    padding: '4px 10px',
    borderRadius: 8,
    background: '#EFF6FF',
    color: '#1D4ED8',
    fontSize: 13,
    fontWeight: 800,
  },
  comparisonMeta: {
    color: UI_COLORS.textMuted,
    fontSize: 12,
    fontWeight: 500,
  },
  badgePill: {
    display: 'inline-block',
    padding: '4px 10px',
    borderRadius: 8,
    border: '1px solid',
    fontSize: 13,
    fontWeight: 800,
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
  surveyEmptyBox: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    background: UI_COLORS.surfaceMuted,
    color: UI_COLORS.textMuted,
    fontSize: 13,
    lineHeight: 1.5,
  },
  attachmentsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
    gap: 14,
  },
  attachmentCard: {
    borderRadius: 14,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    overflow: 'hidden',
    cursor: 'pointer',
    transition: 'transform 0.15s ease, box-shadow 0.15s ease',
  },
  attachmentImageWrap: {
    position: 'relative',
    height: 140,
    background: '#0F172A',
    overflow: 'hidden',
  },
  attachmentImg: {
    width: '100%',
    height: '100%',
    objectFit: 'cover',
  },
  attachmentHoverOverlay: {
    position: 'absolute',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.45)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    opacity: 0.85,
  },
  attachmentHoverText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: 700,
  },
  attachmentMeta: {
    padding: 10,
    display: 'grid',
    gap: 4,
  },
  attachmentTitle: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 800,
  },
  attachmentTime: {
    color: UI_COLORS.textMuted,
    fontSize: 11,
  },
  attachmentNote: {
    color: UI_COLORS.text,
    fontSize: 12,
    fontStyle: 'italic',
  },
};
