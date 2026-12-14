import { NavLink } from 'react-router-dom';
import { FiAlertCircle, FiBarChart2, FiGrid, FiList, FiMap, FiSlash, FiUser, FiUsers, FiX } from 'react-icons/fi';
import { UI_COLORS } from '../constants/statusColors';
import { useAuth } from '../hooks/useAuth';

const SIDEBAR_ICON_SIZE = 24;

const menuItems = [
  { label: 'Dashboard', path: '/', icon: FiGrid },
  { label: 'Bản đồ GIS', path: '/map', icon: FiMap },
  { label: 'Đường hạn chế', path: '/restrictions', icon: FiSlash },
  { label: 'Tất cả báo cáo', path: '/reports', icon: FiList },
  { label: 'AI phát hiện hư hỏng', path: '/reports/manual-review', icon: FiAlertCircle },
  { label: 'AI không phát hiện hư hỏng', path: '/statistics', icon: FiBarChart2 },
  { label: 'Quản lý tài khoản', path: '/users', icon: FiUsers, systemAdminOnly: true },
  { label: 'Tài khoản', path: '/account', icon: FiUser },
];

export default function Sidebar({ drawer = false, onClose }) {
  const { isSuperAdmin } = useAuth();
  const visibleMenuItems = menuItems.filter((item) => !item.systemAdminOnly || isSuperAdmin);

  return (
    <aside className={drawer ? 'road-sidebar-drawer' : undefined} style={styles.sidebar}>
      <div style={styles.brand}>
        <img src="/logo.png" alt="Road Damage GIS" style={styles.logoMark} />
        <div style={styles.brandCopy}>
          <div style={styles.brandTitle}>Road Damage GIS</div>
          <div style={styles.brandSubtitle}>Admin Console</div>
        </div>

        {drawer ? (
          <button type="button" style={styles.closeButton} aria-label="Đóng menu" onClick={onClose}>
            <FiX size={SIDEBAR_ICON_SIZE} aria-hidden="true" />
          </button>
        ) : null}
      </div>

      <nav style={styles.menu} aria-label="Điều hướng quản trị">
        {visibleMenuItems.map((item) => {
          const Icon = item.icon;

          return (
            <NavLink
              key={item.path}
              to={item.path}
              end
              onClick={drawer ? onClose : undefined}
              className="road-sidebar-menu-item"
              style={({ isActive }) => ({
                ...styles.menuItem,
                ...(isActive ? styles.menuItemActive : null),
              })}
            >
              <span style={styles.menuIcon}>
                <Icon size={SIDEBAR_ICON_SIZE} aria-hidden="true" />
              </span>
              <span style={styles.menuLabel}>{item.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </aside>
  );
}

const styles = {
  sidebar: {
    width: 272,
    flex: '0 0 272px',
    height: '100vh',
    overflowY: 'auto',
    background: UI_COLORS.sidebar,
    color: UI_COLORS.surface,
    borderRight: '1px solid rgba(255,255,255,0.08)',
    padding: 16,
    boxSizing: 'border-box',
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    paddingBottom: 24,
    borderBottom: '1px solid rgba(255,255,255,0.1)',
  },
  brandCopy: {
    minWidth: 0,
    flex: 1,
  },
  logoMark: {
    width: 44,
    height: 44,
    flex: '0 0 44px',
    borderRadius: 12,
    objectFit: 'cover',
    background: '#E6F4FE',
    boxShadow: '0 4px 12px rgba(15, 23, 42, 0.25)',
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: 800,
    whiteSpace: 'nowrap',
  },
  brandSubtitle: {
    marginTop: 3,
    color: UI_COLORS.sidebarText,
    fontSize: 13,
  },
  closeButton: {
    width: 44,
    height: 44,
    flex: '0 0 44px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: '1px solid rgba(255,255,255,0.18)',
    borderRadius: 14,
    background: 'rgba(255,255,255,0.08)',
    color: UI_COLORS.surface,
    cursor: 'pointer',
  },
  menu: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    paddingTop: 20,
  },
  menuItem: {
    minHeight: 46,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 12px',
    borderRadius: 12,
    color: UI_COLORS.sidebarText,
    textDecoration: 'none',
    fontSize: 13.5,
    fontWeight: 700,
    lineHeight: 1.3,
    outline: 'none',
  },
  menuItemActive: {
    color: UI_COLORS.surface,
    background: UI_COLORS.primary,
    boxShadow: 'inset 4px 0 0 rgba(255,255,255,0.35)',
  },
  menuIcon: {
    width: 22,
    height: 22,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flex: '0 0 22px',
  },
  menuLabel: {
    flex: 1,
    minWidth: 0,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
};
