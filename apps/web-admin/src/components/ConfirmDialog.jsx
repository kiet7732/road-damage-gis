import { useEffect } from 'react';
import { FiAlertTriangle, FiX } from 'react-icons/fi';
import { UI_COLORS } from '../constants/statusColors';

export default function ConfirmDialog({
  isOpen,
  title = 'Xác nhận thao tác',
  message = '',
  confirmLabel = 'Xác nhận',
  cancelLabel = 'Hủy',
  tone = 'danger',
  isProcessing = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !isProcessing) {
        onCancel?.();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isProcessing, onCancel]);

  if (!isOpen) return null;

  const isDanger = tone === 'danger';

  return (
    <div
      style={styles.backdrop}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      onClick={() => {
        if (!isProcessing) onCancel?.();
      }}
    >
      <div style={styles.card} onClick={(e) => e.stopPropagation()}>
        <div style={styles.header}>
          <div style={styles.headerLeft}>
            <div
              style={{
                ...styles.iconWrap,
                backgroundColor: isDanger ? '#FEE2E2' : '#EFF6FF',
                color: isDanger ? '#DC2626' : UI_COLORS.primary,
              }}
            >
              <FiAlertTriangle size={20} />
            </div>
            <h3 id="confirm-dialog-title" style={styles.title}>
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={isProcessing}
            style={styles.closeBtn}
            aria-label="Đóng hộp thoại"
          >
            <FiX size={18} />
          </button>
        </div>

        <p style={styles.message}>{message}</p>

        <div style={styles.footer}>
          <button
            type="button"
            onClick={onCancel}
            disabled={isProcessing}
            style={styles.cancelBtn}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isProcessing}
            style={{
              ...styles.confirmBtn,
              backgroundColor: isDanger ? '#DC2626' : UI_COLORS.primary,
              opacity: isProcessing ? 0.7 : 1,
            }}
          >
            {isProcessing ? 'Đang xử lý...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

const styles = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 2500,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    backdropFilter: 'blur(3px)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  card: {
    width: 'min(440px, 100%)',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    border: `1px solid ${UI_COLORS.border}`,
    boxShadow: '0 24px 48px rgba(15, 23, 42, 0.24)',
    padding: 20,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    minWidth: 0,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  title: {
    margin: 0,
    fontSize: 16,
    fontWeight: 800,
    color: UI_COLORS.text,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    border: 'none',
    background: 'transparent',
    color: UI_COLORS.textMuted,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  message: {
    margin: 0,
    fontSize: 14,
    lineHeight: 1.55,
    color: UI_COLORS.textMuted,
  },
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 4,
  },
  cancelBtn: {
    minHeight: 38,
    padding: '0 14px',
    borderRadius: 10,
    border: `1px solid ${UI_COLORS.border}`,
    backgroundColor: '#FFFFFF',
    color: UI_COLORS.text,
    fontSize: 13,
    fontWeight: 700,
    cursor: 'pointer',
  },
  confirmBtn: {
    minHeight: 38,
    padding: '0 16px',
    borderRadius: 10,
    border: 'none',
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: 800,
    cursor: 'pointer',
  },
};
