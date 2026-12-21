import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';
import type { ToastMessage } from '../types/domain';

interface ToastStackProps {
  toasts: ToastMessage[];
  closeLabel: string;
  onDismiss: (id: string) => void;
}

const TONE_MAP = {
  info: {
    icon: Info,
    bg: 'var(--bg-glass-strong)',
    border: 'var(--border-subtle)',
    color: 'var(--status-info)',
  },
  success: {
    icon: CheckCircle2,
    bg: 'var(--bg-glass-strong)',
    border: 'var(--status-success-border)',
    color: 'var(--status-success)',
  },
  warning: {
    icon: AlertTriangle,
    bg: 'var(--bg-glass-strong)',
    border: 'var(--status-warning-border)',
    color: 'var(--status-warning)',
  },
  danger: {
    icon: XCircle,
    bg: 'var(--bg-glass-strong)',
    border: 'var(--status-danger-border)',
    color: 'var(--status-danger)',
  },
};

export function ToastStack({ toasts, closeLabel, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-5 start-5 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const cfg = TONE_MAP[toast.tone];
        const Icon = cfg.icon;
        return (
          <div
            key={toast.id}
            role="status"
            className="toast-enter glass-topbar pointer-events-auto flex items-start gap-2.5 rounded-[12px] px-3.5 py-2.5 text-[13px] font-medium text-[var(--text-primary)]"
            style={{
              backgroundColor: cfg.bg,
              border: `1px solid ${cfg.border}`,
              boxShadow: 'var(--shadow-floating)',
            }}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5" style={{ color: cfg.color }} />
            <span className="flex-1 leading-5">{toast.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="pressable text-[var(--text-tertiary)] hover:text-[var(--text-primary)] rounded p-0.5"
              aria-label={closeLabel}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
