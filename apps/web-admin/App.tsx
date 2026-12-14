import { BrowserRouter } from 'react-router-dom';
import { useEffect, useState } from 'react';
import AppRouter from './src/app/AppRouter';
import ApiErrorNotifier from './src/components/ApiErrorNotifier';
import AppErrorBoundary from './src/components/AppErrorBoundary';
import { ToastProvider } from './src/components/ToastProvider';
import WebButton from './src/components/WebButton';
import { UI_COLORS } from './src/constants/statusColors';
import { configureWebApiClient } from './src/services/configureApiClient';
import {
  bootstrapAdminSession,
  logoutAdmin,
} from './src/services/authService';
import './src/styles/responsive.css';

export default function App() {
  const hasSessionHint =
    typeof window !== 'undefined' &&
    localStorage.getItem('rd_admin_session') === 'true' &&
    window.location.pathname !== '/login';

  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(!hasSessionHint);
  const [authBootstrapError, setAuthBootstrapError] = useState('');
  const [authBootstrapAttempt, setAuthBootstrapAttempt] = useState(0);

  useEffect(() => {
    configureWebApiClient(() => {
      setIsAuthenticated(false);
      setAuthBootstrapError('');
      if (typeof window !== 'undefined') {
        localStorage.removeItem('rd_admin_session');
      }
    });

    if (!hasSessionHint && authBootstrapAttempt === 0) {
      setIsAuthReady(true);
      return;
    }

    // Impose strict 3.5s timeout on bootstrap so it NEVER hangs indefinitely
    const timeoutId = setTimeout(() => {
      setIsAuthReady(true);
      setIsAuthenticated(false);
    }, 3500);

    bootstrapAdminSession()
      .then((result) => {
        clearTimeout(timeoutId);
        if (result.status === 'authenticated') {
          setIsAuthenticated(true);
          setAuthBootstrapError('');
          return;
        }

        if (result.status === 'retry_required') {
          setIsAuthenticated(false);
          setAuthBootstrapError(result.message);
          return;
        }

        setIsAuthenticated(false);
        setAuthBootstrapError('');
      })
      .catch(() => {
        clearTimeout(timeoutId);
        setIsAuthenticated(false);
        setAuthBootstrapError('Không thể khởi tạo phiên đăng nhập quản trị.');
      })
      .finally(() => {
        clearTimeout(timeoutId);
        setIsAuthReady(true);
      });

    return () => clearTimeout(timeoutId);
  }, [authBootstrapAttempt, hasSessionHint]);

  const handleLogout = async () => {
    await logoutAdmin();
    setIsAuthenticated(false);
  };

  if (!isAuthReady) {
    return (
      <main style={styles.page}>
        <style>{`@keyframes rdAuthSpin { to { transform: rotate(360deg); } }`}</style>
        <section style={styles.card}>
          <div style={styles.logo}>RD</div>
          <h1 style={styles.title}>Road Damage GIS</h1>
          <p style={styles.subtitle}>Đang xác thực phiên làm việc quản trị...</p>
          <div style={styles.spinnerRow}>
            <div style={styles.spinner} />
            <span style={styles.spinnerText}>Vui lòng chờ trong giây lát...</span>
          </div>
        </section>
      </main>
    );
  }

  if (authBootstrapError) {
    return (
      <AppErrorBoundary>
        <main style={styles.page}>
          <section style={styles.card}>
            <div style={styles.logo}>RD</div>
            <h1 style={styles.title}>Chưa thể kiểm tra phiên đăng nhập</h1>
            <p style={styles.subtitle}>{authBootstrapError}</p>
            <WebButton
              style={styles.button}
              type="button"
              onClick={() => {
                setIsAuthReady(false);
                setAuthBootstrapError('');
                setAuthBootstrapAttempt((currentValue) => currentValue + 1);
              }}
            >
              Thử lại
            </WebButton>
          </section>
        </main>
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary>
      <BrowserRouter>
        <ToastProvider>
          <ApiErrorNotifier />
          <style>
            {`
              @keyframes roadDamageSkeleton {
                0% { background-position: 200% 0; }
                100% { background-position: -200% 0; }
              }
            `}
          </style>
          <AppRouter
            isAuthenticated={isAuthenticated}
            onLogin={() => setIsAuthenticated(true)}
            onLogout={handleLogout}
          />
        </ToastProvider>
      </BrowserRouter>
    </AppErrorBoundary>
  );
}

const styles = {
  page: {
    minHeight: '100vh',
    display: 'grid',
    placeItems: 'center',
    padding: 24,
    background: UI_COLORS.background,
    boxSizing: 'border-box',
  },
  card: {
    width: 'min(100%, 460px)',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    padding: 28,
    border: `1px solid ${UI_COLORS.border}`,
    borderRadius: 22,
    background: UI_COLORS.surface,
    boxShadow: '0 20px 60px rgba(15, 23, 42, 0.12)',
    boxSizing: 'border-box',
    textAlign: 'center',
  },
  logo: {
    width: 56,
    height: 56,
    display: 'grid',
    placeItems: 'center',
    margin: '0 auto',
    borderRadius: 18,
    background: UI_COLORS.primary,
    color: UI_COLORS.surface,
    fontWeight: 900,
  },
  title: {
    margin: 0,
    color: UI_COLORS.text,
    fontSize: 24,
    fontWeight: 900,
  },
  subtitle: {
    margin: 0,
    color: UI_COLORS.textMuted,
    fontSize: 14,
    lineHeight: 1.6,
  },
  button: {
    width: '100%',
  },
  spinnerRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 8,
  },
  spinner: {
    width: 20,
    height: 20,
    border: `2.5px solid ${UI_COLORS.border}`,
    borderTopColor: UI_COLORS.primary,
    borderRadius: '50%',
    animation: 'rdAuthSpin 0.8s linear infinite',
  },
  spinnerText: {
    fontSize: 13,
    color: UI_COLORS.textMuted,
    fontWeight: 500,
  },
} as const;
