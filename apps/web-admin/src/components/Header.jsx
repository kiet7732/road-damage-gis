import { FiArrowLeft, FiBell, FiChevronDown, FiMenu } from 'react-icons/fi';
import { useLocation, useNavigate } from 'react-router-dom';
import { UI_COLORS } from '../constants/statusColors';
import { useAuth } from '../hooks/useAuth';

const NAV_ICON_SIZE = 24;
const INLINE_ICON_SIZE = 18;

const getRoleLabel = (role) => {
  const normalized = (role || '').trim().toLowerCase();
  if (normalized === 'province_officer' || normalized === 'provincial_admin' || normalized === 'provincial_manager') {
    return 'Quản trị viên cấp tỉnh';
  }
  if (normalized === 'district_officer' || normalized === 'officer') {
    return 'Cán bộ địa bàn';
  }
  if (normalized === 'admin' || normalized === 'system_admin' || normalized === 'super_admin') {
    return 'Quản trị viên hệ thống';
  }
  return role || 'Quản trị viên hệ thống';
};

export default function Header({ compact = false, onMenuClick, onLogout }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user: currentUser } = useAuth();
  const pathname = location.pathname || '/';
  const showBackButton = pathname !== '/' && pathname !== '/login';

  const handleGoBack = () => {
    const historyIdx = typeof window !== 'undefined' ? Number(window.history.state?.idx) : 0;
    if (Number.isFinite(historyIdx) && historyIdx > 0) {
      navigate(-1);
      return;
    }
    if (pathname.startsWith('/reports/') && pathname !== '/reports/manual-review') {
      navigate('/reports');
      return;
    }
    navigate('/');
  };

  const displayName = currentUser?.fullName?.trim() || currentUser?.name?.trim() || 'Tài khoản';
  const displayRole = getRoleLabel(currentUser?.role);
  const managedProvince = currentUser?.managed_province || currentUser?.managedProvince;
  const managedDistrict = currentUser?.managed_district || currentUser?.managedDistrict;
  const managedScopeLabel = managedProvince
    ? `Vùng: ${managedProvince}`
    : managedDistrict
    ? managedDistrict
    : null;
  const avatarText = displayName.charAt(0).toUpperCase();

  return (
    <header style={{ ...styles.header, ...(compact ? styles.headerCompact : null) }}>
      <div style={styles.leftArea}>
        {compact ? (
          <button type="button" style={styles.menuButton} aria-label="Mở menu" onClick={onMenuClick}>
            <FiMenu size={NAV_ICON_SIZE} aria-hidden="true" />
          </button>
        ) : null}

        {showBackButton ? (
          <button
            type="button"
            className="road-admin-back-btn"
            style={compact ? styles.backButtonCompact : styles.backButton}
            aria-label="Quay lại trang trước"
            title="Quay lại trang trước"
            onClick={handleGoBack}
          >
            <FiArrowLeft size={17} aria-hidden="true" />
            {!compact ? <span className="road-admin-back-btn-label">Quay lại</span> : null}
          </button>
        ) : null}

        <div style={styles.titleBlock}>
          <h1 className="road-admin-header-title" style={{ ...styles.title, fontSize: compact ? 16 : 20 }}>
            Hệ thống quản lý tình trạng mặt đường
          </h1>
          {!compact ? (
            <p style={styles.subtitle}>Theo dõi phản ánh, xác minh hiện trạng và quản lý dữ liệu bản đồ.</p>
          ) : null}
        </div>
      </div>

      <div className="road-admin-header-actions" style={styles.actions}>
        <button
          type="button"
          style={styles.notificationButton}
          aria-label="Xem phản ánh cần thẩm định"
          title="Xem danh sách phản ánh AI phát hiện cần xác minh"
          onClick={() => navigate('/reports/manual-review')}
        >
          <FiBell size={NAV_ICON_SIZE} aria-hidden="true" />
          <span style={styles.notificationDot} />
        </button>

        <button type="button" style={styles.userButton} onClick={onLogout} title="Mở xác nhận đăng xuất">
          <div style={styles.avatar}>{avatarText}</div>
          {!compact ? (
            <div style={styles.userText}>
              <div style={styles.userName}>{displayName}</div>
              <div className="road-admin-user-role" style={styles.userRole}>
                <span>{displayRole}</span>
                {managedScopeLabel ? (
                  <span style={styles.districtBadge}>{managedScopeLabel}</span>
                ) : null}
              </div>
            </div>
          ) : null}
          <span style={styles.inlineIcon}>
            <FiChevronDown size={INLINE_ICON_SIZE} color={UI_COLORS.textMuted} aria-hidden="true" />
          </span>
        </button>
      </div>
    </header>
  );
}

const styles = {
  header: {
    height: 76,
    flex: '0 0 76px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 20,
    padding: '0 28px',
    background: UI_COLORS.surface,
    borderBottom: `1px solid ${UI_COLORS.border}`,
    boxSizing: 'border-box',
  },
  headerCompact: {
    padding: '0 12px',
    gap: 10,
  },
  leftArea: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  menuButton: {
    width: 44,
    height: 44,
    flex: '0 0 44px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 14,
    background: UI_COLORS.surface,
    color: UI_COLORS.text,
    cursor: 'pointer',
  },
  backButton: {
    height: 38,
    flex: '0 0 auto',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: '0 12px',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 12,
    background: '#F8FAFC',
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 700,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    transition: 'background 0.15s ease, border-color 0.15s ease, color 0.15s ease',
  },
  backButtonCompact: {
    width: 40,
    height: 40,
    flex: '0 0 40px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 0,
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 12,
    background: '#F8FAFC',
    color: UI_COLORS.text,
    cursor: 'pointer',
    transition: 'background 0.15s ease, border-color 0.15s ease, color 0.15s ease',
  },
  titleBlock: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    margin: 0,
    color: UI_COLORS.text,
    fontWeight: 900,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  subtitle: {
    margin: '4px 0 0',
    color: UI_COLORS.textMuted,
    fontSize: 13,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  actions: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    flex: '0 0 auto',
  },
  notificationButton: {
    position: 'relative',
    width: 42,
    height: 42,
    flex: '0 0 42px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 14,
    background: UI_COLORS.surface,
    color: '#334155',
    cursor: 'pointer',
  },
  notificationDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 9,
    height: 9,
    borderRadius: 999,
    background: UI_COLORS.danger,
    border: `2px solid ${UI_COLORS.surface}`,
  },
  userButton: {
    minHeight: 42,
    maxWidth: '100%',
    minWidth: 0,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '0 10px 0 0',
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 16,
    background: UI_COLORS.surface,
    cursor: 'pointer',
  },
  avatar: {
    width: 40,
    height: 40,
    flex: '0 0 40px',
    borderRadius: 14,
    display: 'grid',
    placeItems: 'center',
    background: '#E6F0FF',
    color: UI_COLORS.primary,
    fontWeight: 900,
  },
  userText: {
    textAlign: 'left',
    minWidth: 0,
  },
  userName: {
    color: UI_COLORS.text,
    fontSize: 14,
    fontWeight: 800,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  userRole: {
    marginTop: 2,
    color: UI_COLORS.textMuted,
    fontSize: 12,
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    whiteSpace: 'nowrap',
  },
  districtBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '1px 6px',
    borderRadius: 6,
    background: '#EFF6FF',
    color: UI_COLORS.primary,
    border: '1px solid #BFDBFE',
    fontSize: 11,
    fontWeight: 700,
    lineHeight: '14px',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  inlineIcon: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
};
