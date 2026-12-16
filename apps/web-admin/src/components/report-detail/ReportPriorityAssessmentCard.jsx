import { FiCheckCircle, FiCpu } from 'react-icons/fi';
import Panel from '../Panel';
import WebButton from '../WebButton';
import { UI_COLORS } from '../../constants/statusColors';
import { getReportPriorityAssessment, PRIORITY_LEVEL_METADATA } from '../../utils/reportDamage';

const ALL_LEVEL_KEYS = ['level_1', 'level_2', 'level_3', 'level_4'];

const SHORT_LEVEL_SUMMARIES = {
  level_1: 'Khẩn cấp — xử lý ngay tại hiện trường',
  level_2: 'Nghiêm trọng — ưu tiên kiểm tra sớm',
  level_3: 'Trung bình — lập kế hoạch khắc phục',
  level_4: 'Nhẹ — theo dõi bảo trì định kỳ',
};

export default function ReportPriorityAssessmentCard({
  report,
  priorityDraft = '',
  setPriorityDraft = null,
  isUpdatingPriority = false,
  onUpdatePriority = null,
  disabled = false,
}) {
  if (!report) return null;

  const assessment = getReportPriorityAssessment(report);
  const shortSummary = SHORT_LEVEL_SUMMARIES[assessment.effectiveLevelCode] || '';
  const canEditPriority = typeof setPriorityDraft === 'function' && typeof onUpdatePriority === 'function';
  const isEngineerSurveyPriority = Boolean(assessment.isFieldVerified && report.survey_completed_at);
  const isAdminAdjustedPriority = Boolean(assessment.isFieldVerified && !report.survey_completed_at);

  return (
    <Panel title="Mức độ ưu tiên xử lý">
      <div
        style={{
          ...styles.heroBanner,
          background: assessment.backgroundColor,
          borderColor: assessment.borderColor,
        }}
      >
        <div style={styles.heroLeft}>
          <div style={styles.eyebrowRow}>
            <div style={{ ...styles.heroLevelTitle, color: assessment.color }}>
              {assessment.effectiveLevelLabel}
            </div>
            <span
              style={{
                ...styles.sourcePill,
                color: assessment.color,
                borderColor: assessment.borderColor,
              }}
            >
              {isEngineerSurveyPriority ? (
                <>
                  <FiCheckCircle size={13} /> Kỹ sư xác minh
                </>
              ) : isAdminAdjustedPriority ? (
                <>
                  <FiCheckCircle size={13} /> Quản lý điều chỉnh
                </>
              ) : assessment.levelCode === 'unrated' && assessment.effectiveLevelCode !== 'unrated' ? (
                <>
                  <FiCheckCircle size={13} /> Xác minh thủ công
                </>
              ) : (
                <>
                  <FiCpu size={13} /> Phân loại AI
                </>
              )}
            </span>
          </div>

          {shortSummary ? (
            <div style={styles.shortSummary}>{shortSummary}</div>
          ) : null}

          {assessment.isFieldVerified &&
          assessment.levelCode !== 'unrated' &&
          assessment.levelCode !== assessment.effectiveLevelCode ? (
            <div style={styles.overrideNotice}>
              AI ban đầu: <strong>{assessment.levelLabel}</strong> →{' '}
              {isEngineerSurveyPriority ? 'Thực địa' : 'Điều chỉnh'}:{' '}
              <strong>{assessment.effectiveLevelLabel}</strong>
            </div>
          ) : null}
        </div>
      </div>

      {canEditPriority ? (
        <div style={styles.editSection}>
          <label style={styles.editLabel}>
            <span style={styles.editLabelText}>Chỉnh sửa mức độ ưu tiên xử lý</span>
            <div style={styles.editRow}>
              <select
                value={priorityDraft}
                onChange={(event) => setPriorityDraft(event.target.value)}
                disabled={disabled || isUpdatingPriority}
                style={styles.select}
              >
                {ALL_LEVEL_KEYS.map((lvlKey) => {
                  const meta = PRIORITY_LEVEL_METADATA[lvlKey];
                  return (
                    <option key={lvlKey} value={lvlKey}>
                      {meta.label}
                    </option>
                  );
                })}
                <option value="auto">Tự động theo đánh giá AI</option>
              </select>
              <WebButton
                variant="secondary"
                onClick={onUpdatePriority}
                disabled={disabled || isUpdatingPriority || !priorityDraft}
                style={styles.saveButton}
              >
                {isUpdatingPriority ? 'Đang lưu...' : 'Lưu mức ưu tiên'}
              </WebButton>
            </div>
          </label>
        </div>
      ) : null}

      <details style={styles.referenceDetails}>
        <summary style={styles.referenceSummary}>Tham chiếu nhanh 4 cấp độ</summary>
        <div style={styles.referenceList}>
          {ALL_LEVEL_KEYS.map((lvlKey) => {
            const meta = PRIORITY_LEVEL_METADATA[lvlKey];
            const isCurrent = assessment.effectiveLevelCode === lvlKey;
            return (
              <div
                key={lvlKey}
                style={{
                  ...styles.referenceRow,
                  background: isCurrent ? meta.backgroundColor : '#FFFFFF',
                  borderColor: isCurrent ? meta.color : UI_COLORS.border,
                }}
              >
                <span
                  style={{
                    ...styles.levelTitlePill,
                    color: meta.color,
                    background: meta.backgroundColor,
                    borderColor: meta.borderColor,
                  }}
                >
                  {meta.label}
                </span>
                <span style={styles.referenceText}>
                  {SHORT_LEVEL_SUMMARIES[lvlKey] || meta.shortLabel}
                </span>
              </div>
            );
          })}
        </div>
      </details>
    </Panel>
  );
}

const styles = {
  heroBanner: {
    display: 'flex',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    padding: '14px 16px',
    borderRadius: 14,
    border: '1.5px solid',
  },
  editSection: {
    marginTop: 14,
    paddingTop: 14,
    borderTop: `1px solid ${UI_COLORS.border}`,
  },
  editLabel: {
    display: 'grid',
    gap: 8,
  },
  editLabelText: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 800,
  },
  editRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  select: {
    flex: '1 1 240px',
    minHeight: 42,
    padding: '9px 12px',
    borderRadius: 10,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 700,
    outline: 'none',
    boxSizing: 'border-box',
  },
  saveButton: {
    minHeight: 42,
    whiteSpace: 'nowrap',
  },
  heroLeft: {
    flex: '1 1 320px',
    display: 'grid',
    gap: 6,
  },
  eyebrowRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  shortSummary: {
    fontSize: 13.5,
    fontWeight: 600,
    color: UI_COLORS.text,
  },
  referenceDetails: {
    marginTop: 10,
  },
  referenceSummary: {
    cursor: 'pointer',
    fontSize: 12.5,
    fontWeight: 700,
    color: UI_COLORS.textMuted,
    userSelect: 'none',
  },
  referenceList: {
    marginTop: 8,
    display: 'grid',
    gap: 6,
  },
  referenceRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
    padding: '6px 10px',
    borderRadius: 10,
    border: '1px solid',
  },
  referenceText: {
    fontSize: 12.5,
    color: UI_COLORS.textMuted,
  },
  sourcePill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 800,
    background: '#FFFFFF',
    border: '1px solid',
  },
  thresholdBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 12,
    fontWeight: 800,
    color: UI_COLORS.text,
    background: 'rgba(255,255,255,0.8)',
    border: `1px solid ${UI_COLORS.border}`,
  },
  heroLevelTitle: {
    fontSize: 20,
    fontWeight: 900,
    letterSpacing: -0.3,
  },
  formulaLine: {
    fontSize: 13.5,
    color: UI_COLORS.text,
    lineHeight: 1.5,
  },
  overrideNotice: {
    marginTop: 4,
    padding: '8px 12px',
    borderRadius: 10,
    background: 'rgba(255,255,255,0.85)',
    border: `1px dashed ${UI_COLORS.border}`,
    fontSize: 12.5,
    color: UI_COLORS.text,
    lineHeight: 1.5,
  },
  scoreCircle: {
    minWidth: 128,
    padding: '12px 18px',
    borderRadius: 16,
    background: '#FFFFFF',
    border: '2px solid',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
  },
  scoreLabel: {
    fontSize: 11,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    opacity: 0.85,
  },
  scoreBigValue: {
    fontSize: 26,
    fontWeight: 900,
    lineHeight: 1.2,
  },
  scoreSubValue: {
    fontSize: 11.5,
    fontWeight: 700,
    opacity: 0.8,
  },
  scaleContainer: {
    marginTop: 16,
    padding: 14,
    borderRadius: 14,
    background: UI_COLORS.surfaceMuted,
    border: `1px solid ${UI_COLORS.border}`,
    display: 'grid',
    gap: 8,
  },
  scaleHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  scaleTitle: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12.5,
    fontWeight: 800,
    color: UI_COLORS.text,
  },
  scaleValueText: {
    fontSize: 12.5,
    color: UI_COLORS.textMuted,
  },
  scaleTrackWrap: {
    position: 'relative',
    padding: '6px 0',
  },
  scaleTrack: {
    display: 'flex',
    height: 12,
    borderRadius: 999,
    overflow: 'hidden',
    border: `1px solid ${UI_COLORS.border}`,
  },
  scaleZone: {
    height: '100%',
    borderRight: '1px solid rgba(255,255,255,0.8)',
  },
  scaleMarker: {
    position: 'absolute',
    top: 2,
    width: 16,
    height: 20,
    borderRadius: 6,
    border: '2px solid #FFFFFF',
    boxShadow: '0 2px 6px rgba(15,23,42,0.35)',
  },
  scaleTicks: {
    display: 'flex',
    justifyContent: 'space-between',
    fontSize: 11,
    fontWeight: 700,
    color: UI_COLORS.textMuted,
  },
  sectionBlock: {
    marginTop: 18,
    display: 'grid',
    gap: 10,
  },
  sectionHeading: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 14,
    fontWeight: 900,
    color: UI_COLORS.text,
  },
  ruleHint: {
    fontSize: 13,
    color: UI_COLORS.textMuted,
    lineHeight: 1.55,
  },
  detectionChipGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: 10,
  },
  detectionCard: {
    padding: 12,
    borderRadius: 12,
    border: '1.5px solid',
    display: 'grid',
    gap: 6,
  },
  detectionCardTop: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  rankTag: {
    padding: '3px 8px',
    borderRadius: 999,
    fontSize: 11,
    fontWeight: 800,
    color: '#FFFFFF',
  },
  detectionCardTitle: {
    fontSize: 13.5,
    fontWeight: 800,
    color: UI_COLORS.text,
  },
  emptyDetections: {
    padding: 12,
    borderRadius: 12,
    background: UI_COLORS.surfaceMuted,
    border: `1px solid ${UI_COLORS.border}`,
    fontSize: 13,
    color: UI_COLORS.textMuted,
  },
  levelsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
    gap: 12,
  },
  levelCard: {
    padding: 14,
    borderRadius: 14,
    border: '1.5px solid',
    display: 'grid',
    gap: 8,
    alignContent: 'start',
  },
  levelCardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  levelTitlePill: {
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 12.5,
    fontWeight: 900,
    border: '1px solid',
  },
  activeMarker: {
    padding: '3px 8px',
    borderRadius: 999,
    fontSize: 10.5,
    fontWeight: 900,
    color: '#FFFFFF',
    letterSpacing: 0.4,
  },
  levelThreshold: {
    fontSize: 12.5,
    color: UI_COLORS.text,
  },
  levelDescription: {
    margin: 0,
    fontSize: 12.5,
    color: UI_COLORS.textMuted,
    lineHeight: 1.55,
    textAlign: 'justify',
  },
};
