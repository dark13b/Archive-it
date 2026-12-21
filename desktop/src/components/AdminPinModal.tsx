import { useState, type FormEvent } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import type { Translations } from '../i18n/strings';

interface AdminPinModalProps {
  mode: 'setup' | 'unlock';
  t: Translations;
  onSubmit: (pin: string) => Promise<void>;
  onClose: () => void;
}

export function AdminPinModal({ mode, t, onSubmit, onClose }: AdminPinModalProps) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!/^\d{4,12}$/.test(pin)) {
      setError(t.pin.tooShort);
      return;
    }
    if (mode === 'setup' && pin !== confirmPin) {
      setError(t.pin.mismatch);
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(pin);
    } catch (err) {
      const msg = err && typeof err === 'object' && 'code' in err && err.code === 'PIN_INVALID'
        ? t.pin.invalidPin
        : err instanceof Error
          ? err.message
          : t.pin.invalidPin;
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="modal-backdrop glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-pin-title"
    >
      <div
        className="modal-panel w-full max-w-sm rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden"
        style={{ boxShadow: 'var(--shadow-modal)' }}
      >
        <div className="flex items-start justify-between gap-3 px-6 pt-5 pb-3">
          <div className="flex items-center gap-3">
            <span
              className="w-10 h-10 rounded-[12px] flex items-center justify-center shrink-0"
              style={{
                backgroundColor: mode === 'setup' ? 'var(--accent-soft)' : 'var(--status-warning-soft)',
                color: mode === 'setup' ? 'var(--accent-primary)' : 'var(--status-warning)',
              }}
            >
              {mode === 'setup' ? <ShieldCheck className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
            </span>
            <div>
              <h2 id="admin-pin-title" className="text-[16px] font-semibold text-[var(--text-primary)]">
                {mode === 'setup' ? t.pin.setupTitle : t.pin.unlockTitle}
              </h2>
              <p className="text-[12px] text-[var(--text-secondary)] mt-0.5 leading-5">
                {mode === 'setup' ? t.pin.setupBody : t.pin.unlockBody}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="pressable rounded-full p-1.5 text-[var(--text-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            aria-label={t.pin.cancel}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-6 pb-6 pt-2 flex flex-col gap-3.5">
          <div>
            <label
              htmlFor="admin-pin-input"
              className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
            >
              {t.pin.enterPin}
            </label>
            <input
              id="admin-pin-input"
              type="password"
              inputMode="numeric"
              pattern="\d*"
              autoFocus
              maxLength={12}
              value={pin}
              onChange={(e) => {
                setPin(e.target.value.replace(/\D/g, ''));
                setError(null);
              }}
              dir="ltr"
              placeholder="••••"
              className="w-full h-11 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3.5 text-center text-[18px] tracking-[0.35em] tabular-nums-strict text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
            />
          </div>

          {mode === 'setup' && (
            <div>
              <label
                htmlFor="admin-pin-confirm"
                className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5"
              >
                {t.pin.confirmPin}
              </label>
              <input
                id="admin-pin-confirm"
                type="password"
                inputMode="numeric"
                pattern="\d*"
                maxLength={12}
                value={confirmPin}
                onChange={(e) => {
                  setConfirmPin(e.target.value.replace(/\D/g, ''));
                  setError(null);
                }}
                dir="ltr"
                placeholder="••••"
                className="w-full h-11 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3.5 text-center text-[18px] tracking-[0.35em] tabular-nums-strict text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
              />
            </div>
          )}

          {error && (
            <p
              role="alert"
              className="rounded-[10px] px-3 py-2 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--status-danger-soft)',
                color: 'var(--status-danger)',
                border: '1px solid var(--status-danger-border)',
              }}
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="pressable h-10 px-4 rounded-[10px] text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              {t.pin.cancel}
            </button>
            <button
              type="submit"
              disabled={submitting || pin.length < 4}
              className="pressable h-10 px-5 rounded-[10px] text-[13px] font-semibold text-white disabled:opacity-50"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              {mode === 'setup' ? t.pin.setupSubmit : t.pin.confirm}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
