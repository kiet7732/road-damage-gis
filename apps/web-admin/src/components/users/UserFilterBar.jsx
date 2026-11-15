import { FiSearch, FiRefreshCw, FiX } from 'react-icons/fi';
import { UI_COLORS } from '../../constants/statusColors';
import {
  DISTRICT_OPTIONS,
  PROVINCE_OPTIONS,
  getProvinceOptionLabel,
} from '../../constants/userConstants';

export default function UserFilterBar({
  searchKeyword,
  setSearchKeyword,
  roleFilter,
  setRoleFilter,
  provinceFilter = 'all',
  setProvinceFilter,
  isProvinceLocked = false,
  isProvinceOfficer = false,
  lockedProvince = '',
  districtFilter,
  setDistrictFilter,
  statusFilter,
  setStatusFilter,
  onSearchSubmit,
  onClearSearch,
  onRefresh,
}) {
  return (
    <div style={styles.filterCard}>
      <form onSubmit={onSearchSubmit} style={styles.filterRow}>
        <div style={styles.searchBox}>
          <FiSearch size={16} color={UI_COLORS.textMuted} />
          <input
            type="text"
            id="user-search-input"
            value={searchKeyword}
            onChange={(e) => setSearchKeyword(e.target.value)}
            placeholder="Tìm theo họ tên, email, SĐT..."
            style={styles.searchInput}
          />
          {searchKeyword && (
            <button
              type="button"
              onClick={onClearSearch}
              style={styles.clearBtn}
            >
              <FiX size={14} />
            </button>
          )}
        </div>

        {/* Role Filter */}
        <select
          id="user-role-filter"
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          style={styles.select}
        >
          <option value="all">Tất cả vai trò</option>
          {!isProvinceOfficer && <option value="admin">Quản trị viên hệ thống</option>}
          {!isProvinceOfficer && <option value="province_officer">Quản trị viên cấp tỉnh</option>}
          {!isProvinceOfficer && <option value="officer">Cán bộ địa bàn</option>}
          <option value="field_engineer">Kỹ sư hiện trường</option>
          {!isProvinceOfficer && <option value="reporter">Người phản ánh</option>}
        </select>

        {/* Province Filter (34 Merged Regions NQ 202/2025) */}
        <select
          id="user-province-filter"
          value={isProvinceLocked ? (lockedProvince || 'all') : provinceFilter}
          onChange={(e) => setProvinceFilter?.(e.target.value)}
          disabled={isProvinceLocked}
          style={styles.select}
          title="Lọc theo vùng Tỉnh / Thành phố sau sáp nhập (NQ 202/2025)"
        >
          {isProvinceLocked ? (
            <option value={lockedProvince || 'all'}>
              {lockedProvince || 'Vùng được phân công'}
            </option>
          ) : (
            <>
              <option value="all">Tất cả Tỉnh/TP (34 vùng mới)</option>
              {PROVINCE_OPTIONS.map((p) => (
                <option key={p} value={p}>
                  {getProvinceOptionLabel(p)}
                </option>
              ))}
            </>
          )}
        </select>

        {/* District Filter */}
        <select
          id="user-district-filter"
          value={districtFilter}
          onChange={(e) => setDistrictFilter(e.target.value)}
          style={styles.select}
        >
          <option value="all">Tất cả địa bàn</option>
          {DISTRICT_OPTIONS.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        {/* Status Filter */}
        <select
          id="user-status-filter"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={styles.select}
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="active">Đang hoạt động</option>
          <option value="locked">Tạm khóa</option>
        </select>

        <button type="submit" id="btn-search-users" style={styles.searchSubmitBtn}>
          <FiSearch size={15} />
          <span>Tìm kiếm</span>
        </button>

        <button
          type="button"
          id="btn-refresh-users"
          onClick={onRefresh}
          style={styles.refreshBtn}
          title="Làm mới danh sách"
        >
          <FiRefreshCw size={15} />
        </button>
      </form>
    </div>
  );
}

const styles = {
  filterCard: {
    background: '#FFFFFF',
    borderRadius: 12,
    padding: 16,
    border: '1px solid #E2E8F0',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
  },
  filterRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
  },
  searchBox: {
    flex: '1 1 220px',
    minWidth: 0,
    maxWidth: '100%',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    background: '#F8FAFC',
    border: '1px solid #CBD5E1',
    borderRadius: 8,
    padding: '8px 12px',
  },
  searchInput: {
    border: 'none',
    background: 'transparent',
    outline: 'none',
    width: '100%',
    minWidth: 0,
    fontSize: 14,
    color: '#0F172A',
  },
  clearBtn: {
    border: 'none',
    background: 'transparent',
    cursor: 'pointer',
    color: '#94A3B8',
    padding: 0,
    display: 'flex',
    flexShrink: 0,
  },
  select: {
    flex: '1 1 150px',
    minWidth: 140,
    maxWidth: '100%',
    padding: '8px 12px',
    borderRadius: 8,
    border: '1px solid #CBD5E1',
    background: '#FFFFFF',
    fontSize: 14,
    color: '#0F172A',
    outline: 'none',
    cursor: 'pointer',
  },
  searchSubmitBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: '8px 16px',
    borderRadius: 8,
    background: '#0F172A',
    color: '#FFFFFF',
    border: 'none',
    fontSize: 13,
    fontWeight: 600,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    cursor: 'pointer',
  },
  refreshBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 36,
    height: 36,
    flexShrink: 0,
    borderRadius: 8,
    background: '#F1F5F9',
    border: '1px solid #CBD5E1',
    color: '#475569',
    cursor: 'pointer',
  },
};
