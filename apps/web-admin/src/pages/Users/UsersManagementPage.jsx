import { useState } from 'react';
import { FiUserPlus } from 'react-icons/fi';
import { useNavigate } from 'react-router-dom';
import PageHeader from '../../components/PageHeader';
import ConfirmDialog from '../../components/ConfirmDialog';
import { useToast } from '../../components/ToastProvider';
import { UI_COLORS } from '../../constants/statusColors';
import useAsyncData from '../../hooks/useAsyncData';
import { useAuth } from '../../hooks/useAuth';
import { getProvinceMergerSummary } from '../../constants/userConstants';
import { normalizeProvinceName } from '../../utils/formatters';
import {
  fetchAdminUsers,
  createAdminUser,
  updateAdminUser,
  toggleUserStatus,
  resetUserPassword,
  getUserErrorMessage,
} from '../../services/userAdminService';
import UserStatsCards from '../../components/users/UserStatsCards';
import UserFilterBar from '../../components/users/UserFilterBar';
import UserTable from '../../components/users/UserTable';
import UserCreateModal from '../../components/users/modals/UserCreateModal';
import UserEditModal from '../../components/users/modals/UserEditModal';
import UserReportHistoryModal from '../../components/users/modals/UserReportHistoryModal';
import UserResetPasswordModal from '../../components/users/modals/UserResetPasswordModal';

export default function UsersManagementPage() {
  const navigate = useNavigate();
  const { user: currentUser, managedProvince, isProvinceOfficer } = useAuth();
  const { showToast } = useToast();

  // Filters state
  const [roleFilter, setRoleFilter] = useState('all');
  const [provinceFilter, setProvinceFilter] = useState('all');
  const [districtFilter, setDistrictFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchKeyword, setSearchKeyword] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isResetPwdModalOpen, setIsResetPwdModalOpen] = useState(false);
  const [historyUser, setHistoryUser] = useState(null);
  const [selectedUser, setSelectedUser] = useState(null);

  // Form states
  const [createForm, setCreateForm] = useState({
    fullName: '',
    email: '',
    password: '',
    phone: '',
    role: 'province_officer',
    managedProvince: 'TP. Hồ Chí Minh',
    managedDistrict: '',
    managedWard: '',
  });
  const [editForm, setEditForm] = useState({
    fullName: '',
    phone: '',
    role: 'field_engineer',
    managedProvince: '',
    managedDistrict: '',
    managedWard: '',
  });
  const [resetPwdForm, setResetPwdForm] = useState({
    newPassword: '',
    confirmPassword: '',
  });

  // Action status state
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState('');

  // Fetch users data
  const {
    data,
    isLoading,
    isError,
    error,
  } = useAsyncData(async () => {
    return await fetchAdminUsers({
      page,
      pageSize: 15,
      role: roleFilter,
      province: isProvinceOfficer ? (managedProvince || '') : provinceFilter,
      district: districtFilter,
      status: statusFilter,
      search: appliedSearch,
    });
  }, [page, roleFilter, provinceFilter, districtFilter, statusFilter, appliedSearch, reloadKey, isProvinceOfficer, managedProvince]);

  const userItems = data?.items || [];
  const stats = data?.stats || {};
  const total = data?.total || 0;
  const provinceManagersInView = userItems.filter(
    (u) => ['province_officer', 'provincial_admin', 'provincial_manager'].includes((u.role || '').toLowerCase()),
  );

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setPage(1);
    setAppliedSearch(searchKeyword.trim());
  };

  const handleClearSearch = () => {
    setSearchKeyword('');
    setAppliedSearch('');
    setPage(1);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (actionLoading) return;
    if (!createForm.fullName.trim() || !createForm.email.trim() || !createForm.password.trim()) {
      setActionError('Vui lòng điền đầy đủ họ tên, email và mật khẩu.');
      return;
    }
    if (createForm.password.length < 6) {
      setActionError('Mật khẩu khởi tạo phải có ít nhất 6 ký tự.');
      return;
    }

    if (
      (createForm.role === 'province_officer' || createForm.role === 'field_engineer')
      && !((isProvinceOfficer ? (managedProvince || createForm.managedProvince) : createForm.managedProvince) || '').trim()
    ) {
      setActionError('Vui lòng chọn vùng Tỉnh / Thành phố phụ trách.');
      return;
    }

    const payloadToCreate = isProvinceOfficer
      ? { ...createForm, managedProvince: managedProvince || createForm.managedProvince }
      : createForm;

    setActionLoading(true);
    setActionError('');
    try {
      await createAdminUser(payloadToCreate);
      const roleDisplayNames = {
        field_engineer: 'Kỹ sư hiện trường',
        reporter: 'Người phản ánh (Citizen)',
        district_officer: 'Cán bộ địa bàn',
        province_officer: 'Quản trị viên cấp tỉnh',
        admin: 'Quản trị viên hệ thống',
      };
      showToast(`Đã tạo thành công tài khoản ${roleDisplayNames[createForm.role] || 'người dùng'}!`);
      setIsCreateModalOpen(false);
      setCreateForm({
        fullName: '',
        email: '',
        password: '',
        phone: '',
        role: isProvinceOfficer ? 'field_engineer' : 'province_officer',
        managedProvince: isProvinceOfficer ? (managedProvince || 'TP. Hồ Chí Minh') : 'TP. Hồ Chí Minh',
        managedDistrict: '',
        managedWard: '',
      });
      setReloadKey((prev) => prev + 1);
    } catch (err) {
      setActionError(getUserErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!selectedUser || actionLoading) return;

    const effectiveEditProvince = isProvinceOfficer
      ? (managedProvince || editForm.managedProvince)
      : editForm.managedProvince;

    if (
      (editForm.role === 'province_officer' || editForm.role === 'field_engineer')
      && !(effectiveEditProvince || '').trim()
    ) {
      setActionError('Vui lòng chọn vùng Tỉnh / Thành phố phụ trách.');
      return;
    }

    setActionLoading(true);
    setActionError('');
    try {
      await updateAdminUser(selectedUser.id, {
        ...editForm,
        ...(isProvinceOfficer ? { managedProvince: effectiveEditProvince } : null),
      });
      showToast('Đã cập nhật thông tin người dùng thành công!');
      setIsEditModalOpen(false);
      setSelectedUser(null);
      setReloadKey((prev) => prev + 1);
    } catch (err) {
      setActionError(getUserErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  };

  const [pendingToggleUser, setPendingToggleUser] = useState(null);
  const [isTogglingStatus, setIsTogglingStatus] = useState(false);

  const handleToggleStatus = (user) => {
    setPendingToggleUser(user);
  };

  const handleConfirmToggleStatus = async () => {
    if (!pendingToggleUser || isTogglingStatus) return;
    const user = pendingToggleUser;
    const isCurrentlyActive = user.isActive !== false;
    const actionText = isCurrentlyActive ? 'khóa' : 'mở khóa';
    setIsTogglingStatus(true);

    try {
      await toggleUserStatus(user.id, !isCurrentlyActive);
      showToast(`Đã ${actionText} tài khoản thành công!`);
      setPendingToggleUser(null);
      setReloadKey((prev) => prev + 1);
    } catch (err) {
      showToast(getUserErrorMessage(err), 'error');
    } finally {
      setIsTogglingStatus(false);
    }
  };

  const handleResetPasswordSubmit = async (e) => {
    e.preventDefault();
    if (!selectedUser || actionLoading) return;
    if (!resetPwdForm.newPassword.trim() || resetPwdForm.newPassword.length < 6) {
      setActionError('Mật khẩu mới phải có ít nhất 6 ký tự và không được chỉ chứa khoảng trắng.');
      return;
    }
    if (resetPwdForm.newPassword !== resetPwdForm.confirmPassword) {
      setActionError('Mật khẩu xác nhận không khớp.');
      return;
    }

    setActionLoading(true);
    setActionError('');
    try {
      await resetUserPassword(selectedUser.id, resetPwdForm.newPassword);
      showToast(`Đã đặt lại mật khẩu cho tài khoản ${selectedUser.email} thành công!`);
      setIsResetPwdModalOpen(false);
      setSelectedUser(null);
      setResetPwdForm({ newPassword: '', confirmPassword: '' });
    } catch (err) {
      setActionError(getUserErrorMessage(err));
    } finally {
      setActionLoading(false);
    }
  };

  const openEditModal = (user) => {
    const rawProv = user.managedProvince || user.managed_province || '';
    setSelectedUser(user);
    setEditForm({
      fullName: user.fullName || user.full_name || '',
      phone: user.phone || '',
      role: user.role || 'field_engineer',
      managedProvince: normalizeProvinceName(rawProv) || rawProv,
      managedDistrict: user.managedDistrict || user.managed_district || '',
      managedWard: user.managedWard || user.managed_ward || '',
    });
    setActionError('');
    setIsEditModalOpen(true);
  };

  const openResetPwdModal = (user) => {
    setSelectedUser(user);
    setResetPwdForm({ newPassword: '', confirmPassword: '' });
    setActionError('');
    setIsResetPwdModalOpen(true);
  };

  const openCreateModal = () => {
    setCreateForm({
      fullName: '',
      email: '',
      password: '',
      phone: '',
      role: isProvinceOfficer ? 'field_engineer' : 'province_officer',
      managedProvince: isProvinceOfficer ? (managedProvince || 'TP. Hồ Chí Minh') : 'TP. Hồ Chí Minh',
      managedDistrict: '',
      managedWard: '',
    });
    setActionError('');
    setIsCreateModalOpen(true);
  };

  return (
    <div style={styles.container}>
      {/* Page Header */}
      <PageHeader
        title="Quản lý tài khoản & Phân quyền"
        subtitle="Quản lý người dùng, cấp tài khoản và cấu hình địa bàn phụ trách."
        action={
          <button
            type="button"
            id="btn-create-user"
            onClick={openCreateModal}
            style={styles.primaryBtn}
          >
            <FiUserPlus size={18} />
            <span>+ Cấp tài khoản mới</span>
          </button>
        }
      />

      {/* Overview Stat Cards */}
      <UserStatsCards stats={stats} isProvinceOfficer={isProvinceOfficer} />

      {/* Post-merger Province Allocation Bar (NQ 202/2025/QH15) */}
      {!isProvinceOfficer ? (
        <div style={styles.provinceScopeCard}>
          <div style={styles.provinceScopeHeader}>
            <div>
              <div style={styles.provinceScopeTitle}>
                Phân bổ Quản lý cấp tỉnh theo địa giới sáp nhập (NQ 202/2025 · 34 Tỉnh/TP)
              </div>
              <div style={styles.provinceScopeSubtitle}>
                {provinceManagersInView.length > 0
                  ? `Đang hiển thị ${provinceManagersInView.length} tài khoản quản lý cấp tỉnh. Bấm vào từng tài khoản để đổi vùng phụ trách mới nhất.`
                  : 'Bấm "Chỉ xem Quản lý cấp tỉnh" để rà soát và phân chia lại vùng phụ trách cho từng tỉnh/TP mới.'}
              </div>
            </div>
            <button
              type="button"
              id="btn-filter-province-managers"
              onClick={() => {
                setPage(1);
                setRoleFilter((prev) => (prev === 'province_officer' ? 'all' : 'province_officer'));
              }}
              style={{
                ...styles.scopeToggleBtn,
                ...(roleFilter === 'province_officer' ? styles.scopeToggleBtnActive : null),
              }}
            >
              {roleFilter === 'province_officer' ? 'Hiện tất cả vai trò' : 'Chỉ xem Quản lý cấp tỉnh'}
            </button>
          </div>
          {provinceManagersInView.length > 0 ? (
            <div style={styles.provinceChipGrid}>
              {provinceManagersInView.map((mgr) => {
                const provName = normalizeProvinceName(mgr.managedProvince || mgr.managed_province) || mgr.managedProvince || 'Chưa gán';
                const mergerNote = getProvinceMergerSummary(provName);
                return (
                  <button
                    key={mgr.id}
                    type="button"
                    onClick={() => openEditModal(mgr)}
                    style={styles.provinceAllocChip}
                    title={`Nhấn để phân chia lại vùng quản lý cho ${mgr.email}`}
                  >
                    <span style={styles.allocProvinceName}>🗺️ {provName}</span>
                    <span style={styles.allocManagerEmail}>{mgr.email}</span>
                    {mergerNote ? <span style={styles.allocMergerNote}>{mergerNote}</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Filter & Search Bar */}
      <UserFilterBar
        searchKeyword={searchKeyword}
        setSearchKeyword={setSearchKeyword}
        roleFilter={roleFilter}
        setRoleFilter={(val) => {
          setPage(1);
          setRoleFilter(val);
        }}
        provinceFilter={provinceFilter}
        setProvinceFilter={(val) => {
          setPage(1);
          setProvinceFilter(val);
        }}
        isProvinceLocked={isProvinceOfficer}
        isProvinceOfficer={isProvinceOfficer}
        lockedProvince={managedProvince || ''}
        districtFilter={districtFilter}
        setDistrictFilter={(val) => {
          setPage(1);
          setDistrictFilter(val);
        }}
        statusFilter={statusFilter}
        setStatusFilter={(val) => {
          setPage(1);
          setStatusFilter(val);
        }}
        onSearchSubmit={handleSearchSubmit}
        onClearSearch={handleClearSearch}
        onRefresh={() => setReloadKey((prev) => prev + 1)}
      />

      {/* Users Table */}
      <UserTable
        isLoading={isLoading}
        isError={isError}
        error={error}
        userItems={userItems}
        total={total}
        page={page}
        setPage={setPage}
        currentUser={currentUser}
        onViewReportHistory={(u) => setHistoryUser(u)}
        onEditUser={openEditModal}
        onResetPassword={openResetPwdModal}
        onToggleStatus={handleToggleStatus}
        onRetry={() => setReloadKey((prev) => prev + 1)}
      />

      {/* Modal: User Report / Inspection History */}
      <UserReportHistoryModal
        key={historyUser?.id || 'closed'}
        isOpen={Boolean(historyUser)}
        onClose={() => setHistoryUser(null)}
        selectedUser={historyUser}
        onViewReportDetail={(reportId) => {
          if (reportId) {
            navigate(`/reports/${reportId}`);
          }
        }}
      />

      {/* Modal: Create User / Engineer */}
      <UserCreateModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        createForm={createForm}
        setCreateForm={setCreateForm}
        onSubmit={handleCreateSubmit}
        actionLoading={actionLoading}
        actionError={actionError}
        isProvinceOfficer={isProvinceOfficer}
        lockedProvince={managedProvince || ''}
      />

      {/* Modal: Edit User */}
      <UserEditModal
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        selectedUser={selectedUser}
        editForm={editForm}
        setEditForm={setEditForm}
        onSubmit={handleEditSubmit}
        actionLoading={actionLoading}
        actionError={actionError}
        isProvinceOfficer={isProvinceOfficer}
        lockedProvince={managedProvince || ''}
      />

      {/* Modal: Reset Password */}
      <UserResetPasswordModal
        isOpen={isResetPwdModalOpen}
        onClose={() => setIsResetPwdModalOpen(false)}
        selectedUser={selectedUser}
        resetPwdForm={resetPwdForm}
        setResetPwdForm={setResetPwdForm}
        onSubmit={handleResetPasswordSubmit}
        actionLoading={actionLoading}
        actionError={actionError}
      />

      <ConfirmDialog
        isOpen={Boolean(pendingToggleUser)}
        title={pendingToggleUser?.isActive !== false ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
        message={
          pendingToggleUser
            ? `Bạn có chắc chắn muốn ${pendingToggleUser.isActive !== false ? 'khóa' : 'mở khóa'} tài khoản "${pendingToggleUser.fullName || pendingToggleUser.email}"?`
            : ''
        }
        confirmLabel={pendingToggleUser?.isActive !== false ? 'Khóa tài khoản' : 'Mở khóa'}
        tone={pendingToggleUser?.isActive !== false ? 'danger' : 'primary'}
        isProcessing={isTogglingStatus}
        onConfirm={handleConfirmToggleStatus}
        onCancel={() => setPendingToggleUser(null)}
      />
    </div>
  );
}

const styles = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
    minWidth: 0,
    width: '100%',
    boxSizing: 'border-box',
    position: 'relative',
  },
  primaryBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    background: UI_COLORS.primary,
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 10,
    padding: '10px 18px',
    fontSize: 14,
    fontWeight: 700,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    cursor: 'pointer',
    boxShadow: '0 2px 6px rgba(15, 118, 110, 0.25)',
    transition: 'background-color 0.2s ease, box-shadow 0.2s ease',
  },
  provinceScopeCard: {
    background: '#F0F9FF',
    border: '1px solid #BAE6FD',
    borderRadius: 12,
    padding: '14px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  provinceScopeHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    flexWrap: 'wrap',
  },
  provinceScopeTitle: {
    fontSize: 14,
    fontWeight: 800,
    color: '#0C4A6E',
  },
  provinceScopeSubtitle: {
    fontSize: 12.5,
    color: '#0369A1',
    marginTop: 2,
  },
  scopeToggleBtn: {
    padding: '7px 13px',
    borderRadius: 8,
    border: '1px solid #0284C7',
    background: '#FFFFFF',
    color: '#0369A1',
    fontSize: 12.5,
    fontWeight: 700,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  scopeToggleBtnActive: {
    background: '#0284C7',
    color: '#FFFFFF',
  },
  provinceChipGrid: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
  },
  provinceAllocChip: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    gap: 2,
    padding: '8px 12px',
    borderRadius: 10,
    border: '1px solid #7DD3FC',
    background: '#FFFFFF',
    cursor: 'pointer',
    textAlign: 'left',
    minWidth: 220,
    boxShadow: '0 1px 2px rgba(2, 132, 199, 0.08)',
  },
  allocProvinceName: {
    fontSize: 13,
    fontWeight: 800,
    color: '#0F172A',
  },
  allocManagerEmail: {
    fontSize: 12,
    color: '#475569',
    fontWeight: 600,
  },
  allocMergerNote: {
    fontSize: 11,
    color: '#0284C7',
    fontWeight: 600,
  },
};
