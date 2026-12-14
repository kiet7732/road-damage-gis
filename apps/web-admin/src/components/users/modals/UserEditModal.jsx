import { useEffect } from 'react';
import { FiEdit2, FiAlertCircle, FiX } from 'react-icons/fi';
import { UI_COLORS } from '../../../constants/statusColors';
import {
  DISTRICT_OPTIONS,
  PROVINCE_OPTIONS,
  getProvinceMergerSummary,
  getProvinceOptionLabel,
} from '../../../constants/userConstants';
import { normalizeProvinceName } from '../../../utils/formatters';

export default function UserEditModal({
  isOpen,
  onClose,
  selectedUser,
  editForm,
  setEditForm,
  onSubmit,
  actionLoading,
  actionError,
  isProvinceOfficer = false,
  lockedProvince = '',
}) {
  useEffect(() => {
    if (!isOpen || !selectedUser) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !actionLoading) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, selectedUser, actionLoading, onClose]);

  if (!isOpen || !selectedUser) return null;

  const isNoScopeRole =
    editForm.role === 'reporter' || editForm.role === 'admin' || editForm.role === 'system_admin';
  const isProvinceRole = editForm.role === 'province_officer' || editForm.role === 'field_engineer';
  const normalizedSelectedProvince =
    normalizeProvinceName(isProvinceOfficer ? (lockedProvince || editForm.managedProvince) : editForm.managedProvince)
    || editForm.managedProvince
    || '';

  const handleRoleChange = (e) => {
    const newRole = e.target.value;
    setEditForm({
      ...editForm,
      role: newRole,
      ...(newRole === 'reporter' || newRole === 'admin' || newRole === 'system_admin'
        ? { managedProvince: '', managedDistrict: '', managedWard: '' }
        : newRole === 'province_officer'
        ? { managedProvince: editForm.managedProvince || 'TP. Hồ Chí Minh', managedDistrict: '', managedWard: '' }
        : newRole === 'field_engineer'
        ? {
            managedProvince: isProvinceOfficer
              ? (lockedProvince || editForm.managedProvince || 'TP. Hồ Chí Minh')
              : (editForm.managedProvince || 'TP. Hồ Chí Minh'),
            managedWard: '',
          }
        : {}),
    });
  };

  const renderRoleOptions = () => (
    <>
      {!isProvinceOfficer ? (
        <>
          <option value="province_officer">Quản trị viên cấp tỉnh</option>
          <option value="admin">Quản trị viên hệ thống</option>
        </>
      ) : null}
      <option value="field_engineer">Kỹ sư hiện trường</option>
      <option value="district_officer">Cán bộ địa bàn</option>
      <option value="reporter">Người phản ánh</option>
    </>
  );

  return (
    <div style={styles.modalOverlay} onClick={() => !actionLoading && onClose()}>
      <div style={styles.modalContent} onClick={(e) => e.stopPropagation()}>
        <div style={styles.modalHeader}>
          <div style={styles.modalTitleRow}>
            <div style={styles.modalIconCircle}>
              <FiEdit2 size={20} color={UI_COLORS.primary} />
            </div>
            <div>
              <h3 style={styles.modalTitle}>Chỉnh sửa tài khoản</h3>
              <p style={styles.modalSubtitle}>{selectedUser.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={styles.modalCloseBtn}
            disabled={actionLoading}
          >
            <FiX size={20} />
          </button>
        </div>

        {actionError && (
          <div style={styles.modalErrorBanner}>
            <FiAlertCircle size={16} color="#DC2626" />
            <span>{actionError}</span>
          </div>
        )}

        <form onSubmit={onSubmit} style={styles.modalForm}>
          <div style={styles.formGroup}>
            <label style={styles.label}>Họ và tên</label>
            <input
              type="text"
              value={editForm.fullName}
              onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
              style={styles.input}
              required
            />
          </div>

          {isNoScopeRole ? (
            <div style={styles.formGroup}>
              <label style={styles.label}>Vai trò</label>
              <select
                id="edit-user-role"
                value={editForm.role}
                onChange={handleRoleChange}
                style={styles.input}
              >
                {renderRoleOptions()}
              </select>
            </div>
          ) : isProvinceRole ? (
            <>
              <div style={styles.formRow}>
                <div style={styles.formCol}>
                  <label style={styles.label}>Vai trò</label>
                  <select
                    id="edit-user-role"
                    value={editForm.role}
                    onChange={handleRoleChange}
                    style={styles.input}
                  >
                    {renderRoleOptions()}
                  </select>
                </div>

                <div style={styles.formCol}>
                  <label style={styles.label}>Vùng phụ trách (34 Tỉnh/TP sau sáp nhập)</label>
                  <select
                    id="edit-user-province"
                    value={normalizedSelectedProvince}
                    onChange={(e) => setEditForm({ ...editForm, managedProvince: e.target.value })}
                    style={{
                      ...styles.input,
                      ...(isProvinceOfficer ? { background: '#F8FAFC', color: '#475569' } : null),
                    }}
                    disabled={isProvinceOfficer}
                    required
                  >
                    <option value="">-- Chọn Tỉnh / Thành phố --</option>
                    {PROVINCE_OPTIONS.map((p) => (
                      <option key={p} value={p}>
                        {getProvinceOptionLabel(p)}
                      </option>
                    ))}
                  </select>
                  {normalizedSelectedProvince ? (
                    <span style={{ fontSize: 11.5, color: '#0369A1', fontWeight: 600 }}>
                      Phạm vi NQ 202/2025: {getProvinceMergerSummary(normalizedSelectedProvince)}
                    </span>
                  ) : null}
                </div>
              </div>

              {editForm.role === 'field_engineer' ? (
                <div style={styles.formGroup}>
                  <label style={styles.label}>Địa bàn ưu tiên (Quận / Huyện - tùy chọn)</label>
                  <select
                    id="edit-user-district"
                    value={editForm.managedDistrict}
                    onChange={(e) => setEditForm({ ...editForm, managedDistrict: e.target.value })}
                    style={styles.input}
                  >
                    <option value="">Toàn vùng Tỉnh/TP phụ trách</option>
                    {DISTRICT_OPTIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </>
          ) : (
            <div style={styles.formRow}>
              <div style={styles.formCol}>
                <label style={styles.label}>Vai trò</label>
                <select
                  id="edit-user-role"
                  value={editForm.role}
                  onChange={handleRoleChange}
                  style={styles.input}
                >
                  {renderRoleOptions()}
                </select>
              </div>

              <div style={styles.formCol}>
                <label style={styles.label}>Địa bàn quản lý</label>
                <select
                  id="edit-user-district"
                  value={editForm.managedDistrict}
                  onChange={(e) => setEditForm({ ...editForm, managedDistrict: e.target.value })}
                  style={styles.input}
                >
                  <option value="">Toàn vùng / Không giới hạn</option>
                  {DISTRICT_OPTIONS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div style={styles.formGroup}>
            <label style={styles.label}>Số điện thoại</label>
            <input
              type="tel"
              value={editForm.phone}
              onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
              style={styles.input}
            />
          </div>

          <div style={styles.modalFooter}>
            <button
              type="button"
              onClick={onClose}
              style={styles.cancelBtn}
              disabled={actionLoading}
            >
              Hủy
            </button>
            <button
              type="submit"
              style={styles.submitBtn}
              disabled={actionLoading}
            >
              {actionLoading ? 'Đang lưu...' : 'Lưu thay đổi'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const styles = {
  modalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    background: 'rgba(15, 23, 42, 0.6)',
    display: 'grid',
    placeItems: 'center',
    zIndex: 9999,
    padding: 16,
    backdropFilter: 'blur(2px)',
  },
  modalContent: {
    background: '#FFFFFF',
    borderRadius: 16,
    width: '100%',
    maxWidth: 540,
    maxHeight: '90vh',
    overflowY: 'auto',
    boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2)',
    padding: 24,
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },
  modalHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  modalTitleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  modalIconCircle: {
    width: 40,
    height: 40,
    borderRadius: 10,
    background: '#EFF6FF',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modalTitle: {
    margin: 0,
    fontSize: 17,
    fontWeight: 800,
    color: '#0F172A',
  },
  modalSubtitle: {
    margin: '2px 0 0',
    fontSize: 13,
    color: '#64748B',
  },
  modalCloseBtn: {
    border: 'none',
    background: 'transparent',
    color: '#94A3B8',
    cursor: 'pointer',
    padding: 4,
    display: 'flex',
  },
  modalErrorBanner: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    background: '#FEF2F2',
    border: '1px solid #FECACA',
    borderRadius: 8,
    padding: 10,
    color: '#DC2626',
    fontSize: 13,
    fontWeight: 600,
  },
  modalForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  formGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  formRow: {
    display: 'flex',
    gap: 12,
  },
  formCol: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: 700,
    color: '#334155',
  },
  input: {
    padding: '10px 12px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    background: '#F8FAFC',
    fontSize: 14,
    color: '#0F172A',
    outline: 'none',
    width: '100%',
    boxSizing: 'border-box',
  },
  modalFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 8,
    paddingTop: 14,
    borderTop: '1px solid #F1F5F9',
  },
  cancelBtn: {
    padding: '9px 16px',
    borderRadius: 8,
    background: '#F1F5F9',
    border: '1px solid #CBD5E1',
    color: '#475569',
    fontSize: 13,
    fontWeight: 600,
    cursor: 'pointer',
  },
  submitBtn: {
    padding: '9px 20px',
    borderRadius: 8,
    background: UI_COLORS.primary,
    border: 'none',
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
    boxShadow: '0 2px 5px rgba(15, 118, 110, 0.2)',
  },
};
