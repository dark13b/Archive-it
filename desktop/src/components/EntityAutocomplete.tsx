import { useMemo, useState } from 'react';
import type { EntityDto } from '../types/domain';

interface EntityAutocompleteProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  entities: EntityDto[];
  placeholder: string;
  label: string;
}

export function EntityAutocomplete({
  id,
  value,
  onChange,
  entities,
  placeholder,
  label,
}: EntityAutocompleteProps) {
  const [open, setOpen] = useState(false);

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    return entities
      .filter((e) => !q || e.name.toLowerCase().includes(q))
      .slice(0, 6);
  }, [entities, value]);

  return (
    <div className="relative">
      <label htmlFor={id} className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => {
          // Delay briefly so option click fires before closing
          window.setTimeout(() => setOpen(false), 140);
        }}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false);
          }
        }}
        className="w-full h-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
      />
      {open && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-30 mt-1 w-full rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1 max-h-48 overflow-y-auto"
          style={{ boxShadow: 'var(--shadow-floating)' }}
        >
          {suggestions.map((entity) => (
            <li key={entity.id} role="option" aria-selected={entity.name === value}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(entity.name);
                  setOpen(false);
                }}
                className="w-full flex items-center justify-between px-3 py-1.5 text-start text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
              >
                <span className="truncate">{entity.name}</span>
                <span className="text-[11px] text-[var(--text-tertiary)] tabular-nums-strict ms-2">
                  {entity.usage_count}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
