import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import type { Locale } from '../types/domain';
import { LOCALE_META, SUPPORTED_LOCALES } from '../i18n/strings';

interface LanguagePickerProps {
  locale: Locale;
  menuAria: string;
  onSelectLocale: (locale: Locale) => void;
}

export function LanguagePicker({ locale, menuAria, onSelectLocale }: LanguagePickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeMeta = LOCALE_META[locale];

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        data-testid="lang-toggle"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={menuAria}
        className="pressable h-9 px-3 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <Languages className="w-3.5 h-3.5 shrink-0" />
        <span>{activeMeta.nativeLabel}</span>
        <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={menuAria}
          className="absolute end-0 mt-2 w-44 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 z-50"
          style={{ boxShadow: 'var(--shadow-floating)' }}
        >
          {SUPPORTED_LOCALES.map((code) => {
            const meta = LOCALE_META[code];
            const isSelected = code === locale;
            return (
              <button
                key={code}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                data-testid={`lang-option-${code}`}
                onClick={() => {
                  onSelectLocale(code);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between px-3.5 py-2 text-[13px] transition-colors ${
                  isSelected
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] font-semibold'
                    : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <span dir={meta.dir}>{meta.nativeLabel}</span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
