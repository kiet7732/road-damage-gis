import { FiUserCheck, FiUserMinus, FiRefreshCw } from 'react-icons/fi';
import Panel from '../Panel';
import WebButton from '../WebButton';
import { UI_COLORS } from '../../constants/statusColors';

export default function ReportEngineerAssignCard({
  report,
  engineers = [],
  isLoadingEngineers = false,
  selectedEngineerId,
  setSelectedEngineerId,
  isAssigning = false,
  isRevoking = false,
  onAssignEngineer,
  onRevokeEngineer,
  disabled = false,
}) {
  if (!report) return null;

  const normalizedStatus = (report.status || '').trim().toLowerCase();
  const isTerminal = ['repaired', 'rejected', 'resolved', 'done'].includes(normalizedStatus);
  const currentAssignedId = report.assigned_engineer_id || '';
  const currentAssignedName = report.assigned_engineer_name || '';
  const currentClaimerName = report.claimed_by_engineer_name || '';
  const isReassign = Boolean(currentAssignedId && selectedEngineerId && currentAssignedId !== selectedEngineerId);

  return (
    <Panel title="Phân công Kỹ sư giám sát">
      <div style={styles.stack}>
        <div style={styles.statusBox}>
          <div style={styles.statusLabel}>Trạng thái phân công hiện tại</div>
          {currentAssignedId ? (
            <div style={styles.statusValueAssigned}>
              <FiUserCheck size={15} />
              <span>Đã giao: {currentAssignedName || currentAssignedId}</span>
            </div>
          ) : (
            <div style={styles.statusValueUnassigned}>Chưa phân công kỹ sư cụ thể</div>
          )}
          {currentClaimerName ? (
            <div style={styles.metaText}>Đang nhận kiểm tra: {currentClaimerName}</div>
          ) : null}
          {report.province ? (
            <div style={styles.metaText}>Khu vực áp dụng: {report.province}</div>
          ) : null}
        </div>

        {isTerminal ? (
          <div style={styles.terminalNote}>
            Báo cáo đang ở trạng thái đã đóng ({normalizedStatus}), không thể phân công mới.
          </div>
        ) : (
          <>
            <label style={styles.label}>
              <span style={styles.labelText}>
                Chọn kỹ sư cùng vùng ({report.province || 'Chưa xác định'})
              </span>
              <select
                id="select-assign-engineer"
                value={selectedEngineerId}
                onChange={(event) => setSelectedEngineerId(event.target.value)}
                disabled={disabled || isLoadingEngineers || isAssigning || isRevoking}
                style={styles.select}
              >
                <option value="">
                  {isLoadingEngineers
                    ? 'Đang tải danh sách kỹ sư...'
                    : engineers.length === 0
                      ? '-- Chưa có kỹ sư hoạt động trong vùng này --'
                      : '-- Chọn kỹ sư giám sát --'}
                </option>
                {engineers.map((eng) => {
                  const fullName = eng.fullName || eng.full_name || eng.email;
                  const prov = eng.managedProvince || eng.managed_province || '';
                  const dist = eng.managedDistrict || eng.managed_district || '';
                  const regionText = [dist, prov].filter(Boolean).join(', ');
                  return (
                    <option key={eng.id} value={eng.id}>
                      {fullName} {regionText ? `(${regionText})` : ''}
                    </option>
                  );
                })}
              </select>
            </label>

            <div style={styles.actionsRow}>
              <WebButton
                id="btn-assign-engineer"
                onClick={onAssignEngineer}
                disabled={
                  disabled
                  || isAssigning
                  || isRevoking
                  || !selectedEngineerId
                  || selectedEngineerId === currentAssignedId
                }
              >
                <FiRefreshCw size={14} style={{ marginRight: 6 }} />
                {isAssigning
                  ? 'Đang phân công...'
                  : isReassign
                    ? 'Đổi kỹ sư phụ trách'
                    : 'Giao kỹ sư kiểm tra'}
              </WebButton>

              {currentAssignedId || report.claimed_by_engineer_id ? (
                <WebButton
                  id="btn-revoke-engineer"
                  variant="secondary"
                  onClick={onRevokeEngineer}
                  disabled={disabled || isAssigning || isRevoking}
                >
                  <FiUserMinus size={14} style={{ marginRight: 6 }} />
                  {isRevoking ? 'Đang thu hồi...' : 'Thu hồi'}
                </WebButton>
              ) : null}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}

const styles = {
  stack: {
    display: 'grid',
    gap: 12,
    marginTop: 12,
  },
  statusBox: {
    padding: 12,
    borderRadius: 12,
    background: '#F8FAFC',
    border: '1px solid #E2E8F0',
    display: 'grid',
    gap: 4,
  },
  statusLabel: {
    fontSize: 11.5,
    fontWeight: 700,
    color: UI_COLORS.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  statusValueAssigned: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 14,
    fontWeight: 700,
    color: '#1D4ED8',
  },
  statusValueUnassigned: {
    fontSize: 13.5,
    fontWeight: 600,
    color: '#475569',
  },
  metaText: {
    fontSize: 12.5,
    color: UI_COLORS.textSecondary,
  },
  terminalNote: {
    fontSize: 12.5,
    color: '#64748B',
    background: '#F1F5F9',
    padding: '10px 12px',
    borderRadius: 10,
  },
  label: {
    display: 'grid',
    gap: 6,
  },
  labelText: {
    fontSize: 12.5,
    fontWeight: 700,
    color: UI_COLORS.textPrimary,
  },
  select: {
    width: '100%',
    height: 40,
    borderRadius: 10,
    border: '1px solid #CBD5E1',
    padding: '0 12px',
    fontSize: 13.5,
    background: '#FFFFFF',
    color: UI_COLORS.textPrimary,
  },
  actionsRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 8,
  },
};
