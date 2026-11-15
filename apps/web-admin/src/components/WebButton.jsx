import { useState } from 'react';
import { UI_COLORS } from '../constants/statusColors';

export default function WebButton({
  children,
  variant = 'primary',
  disabled = false,
  style,
  ...props
}) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const interactive = !disabled && (hovered || focused);

  return (
    <button
      type="button"
      disabled={disabled}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      style={{
        ...styles.base,
        ...styles[variant],
        ...(interactive ? styles.interactive : null),
        ...(disabled ? styles.disabled : null),
        ...style,
      }}
      {...props}
    >
      {children}
    </button>
  );
}

const styles = {
  base: {
    minHeight: 44,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: '0 14px',
    borderRadius: 12,
    fontWeight: 800,
    lineHeight: 1.2,
    whiteSpace: 'nowrap',
    flexShrink: 0,
    cursor: 'pointer',
    transition: 'background-color 150ms ease, box-shadow 150ms ease, filter 150ms ease',
    outline: 'none',
    boxSizing: 'border-box',
  },
  primary: {
    border: '1px solid transparent',
    background: UI_COLORS.primary,
    color: UI_COLORS.surface,
  },
  secondary: {
    border: `1px solid ${UI_COLORS.border}`,
    background: UI_COLORS.surface,
    color: UI_COLORS.primaryDark,
  },
  interactive: {
    filter: 'brightness(0.96)',
    boxShadow: '0 6px 16px rgba(7, 93, 187, 0.16)',
    outline: `3px solid ${UI_COLORS.primary}22`,
  },
  disabled: {
    cursor: 'not-allowed',
    opacity: 0.55,
    transform: 'none',
    boxShadow: 'none',
  },
};
