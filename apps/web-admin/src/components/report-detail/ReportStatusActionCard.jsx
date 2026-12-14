import Panel from '../Panel';
import WebButton from '../WebButton';
import { DAMAGE_TYPES, UI_COLORS } from '../../constants/statusColors';
import { getAiPredictedDamageType, getAiPredictedDamageTypeLabel } from '../../utils/reportDamage';
import { STATUS_OPTIONS } from './reportDetailConstants';

export default function ReportStatusActionCard({
  report,
  statusDraft,
  setStatusDraft,
  adminNoteDraft,
  setAdminNoteDraft,
  isUpdatingStatus,
  onUpdateStatus,
  damageTypeDraft,
  setDamageTypeDraft,
  isUpdatingDamageType,
  onUpdateDamageType,
  disabled = false,
}) {
  if (!report) return null;

  return (
    <>
      <Panel title="Chỉnh sửa loại hư hỏng sau xác minh">
        <div style={styles.formStack}>
          <div style={styles.aiInfoBox}>
            <div style={styles.aiInfoTitle}>AI nhận dạng ban đầu</div>
            <div style={styles.aiInfoValue}>
              {getAiPredictedDamageType(report)} - {getAiPredictedDamageTypeLabel(report)}
            </div>
            {report.is_ai_overridden ? (
              <div style={styles.aiInfoMeta}>Đã hiệu chỉnh thủ công</div>
            ) : null}
          </div>

          <label style={styles.formLabel}>
            <span style={styles.formLabelText}>Loại hư hỏng xác minh</span>
            <select
              value={damageTypeDraft}
              onChange={(event) => setDamageTypeDraft(event.target.value)}
              disabled={disabled || isUpdatingDamageType}
              style={styles.select}
            >
              {Object.entries(DAMAGE_TYPES).map(([key, value]) => (
                <option key={key} value={key}>
                  {key} - {value.label}
                </option>
              ))}
            </select>
          </label>

          <WebButton variant="secondary" onClick={onUpdateDamageType} disabled={disabled || isUpdatingDamageType}>
            {isUpdatingDamageType ? 'Đang lưu...' : 'Lưu loại hư hỏng'}
          </WebButton>
        </div>
      </Panel>

      <Panel style={styles.highlightedStatusPanel}>
        <div style={styles.highlightedHeader}>
          <h3 style={styles.highlightedTitle}>Cập nhật trạng thái xử lý</h3>
          <span style={styles.highlightedBadge}>Thao tác chính</span>
        </div>

        <div style={styles.formStack}>
          <label style={styles.formLabel}>
            <span style={styles.formLabelText}>Trạng thái mới</span>
            <select
              value={statusDraft}
              onChange={(event) => setStatusDraft(event.target.value)}
              disabled={disabled || isUpdatingStatus}
              style={styles.highlightedSelect}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <label style={styles.formLabel}>
            <span style={styles.formLabelText}>Ghi chú xử lý</span>
            <textarea
              value={adminNoteDraft}
              onChange={(event) => setAdminNoteDraft(event.target.value)}
              disabled={disabled || isUpdatingStatus}
              rows={4}
              placeholder="Nhập nội dung xác minh hoặc tiến độ xử lý..."
              style={styles.textarea}
            />
          </label>

          <WebButton
            onClick={onUpdateStatus}
            disabled={disabled || isUpdatingStatus}
            style={styles.highlightedSaveBtn}
          >
            {isUpdatingStatus ? 'Đang cập nhật...' : 'Lưu trạng thái xử lý'}
          </WebButton>
        </div>
      </Panel>
    </>
  );
}

const styles = {
  formStack: {
    display: 'grid',
    gap: 14,
    marginTop: 14,
  },
  highlightedStatusPanel: {
    border: '1.5px solid #2563EB',
    background: 'linear-gradient(180deg, #F8FAFF 0%, #FFFFFF 36%)',
    boxShadow: '0 8px 22px rgba(37, 99, 235, 0.10)',
  },
  highlightedHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  highlightedTitle: {
    margin: 0,
    color: '#1E3A8A',
    fontSize: 18,
    fontWeight: 900,
  },
  highlightedBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '4px 10px',
    borderRadius: 999,
    background: '#DBEAFE',
    color: '#1D4ED8',
    fontSize: 11,
    fontWeight: 800,
    whiteSpace: 'nowrap',
  },
  highlightedSelect: {
    minHeight: 44,
    height: 'auto',
    lineHeight: '20px',
    padding: '10px 14px',
    boxSizing: 'border-box',
    borderRadius: 12,
    border: '1.5px solid #93C5FD',
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    fontSize: 14,
    fontWeight: 700,
    outline: 'none',
  },
  highlightedSaveBtn: {
    minHeight: 46,
    fontSize: 14,
    fontWeight: 800,
    boxShadow: '0 6px 16px rgba(37, 99, 235, 0.22)',
  },
  formLabel: {
    display: 'grid',
    gap: 8,
  },
  formLabelText: {
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 900,
  },
  select: {
    minHeight: 44,
    height: 'auto',
    lineHeight: '20px',
    padding: '10px 14px',
    boxSizing: 'border-box',
    borderRadius: 12,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    fontSize: 14,
    outline: 'none',
  },
  textarea: {
    width: '100%',
    minHeight: 110,
    padding: 12,
    borderRadius: 12,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    fontSize: 14,
    lineHeight: 1.5,
    resize: 'vertical',
    boxSizing: 'border-box',
    outline: 'none',
  },
  aiInfoBox: {
    display: 'grid',
    gap: 6,
    padding: 14,
    borderRadius: 14,
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surfaceMuted,
  },
  aiInfoTitle: {
    color: UI_COLORS.textMuted,
    fontSize: 12,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  aiInfoValue: {
    color: UI_COLORS.text,
    fontSize: 15,
    fontWeight: 900,
  },
  aiInfoMeta: {
    color: UI_COLORS.textMuted,
    fontSize: 13,
    lineHeight: 1.5,
  },
};
