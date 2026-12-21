/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"IBM Plex Sans Arabic"', '"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
        latin: ['"Inter"', '"IBM Plex Sans Arabic"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        elevated: 'var(--bg-elevated)',
        subtle: 'var(--bg-subtle)',
        'ink-primary': 'var(--text-primary)',
        'ink-secondary': 'var(--text-secondary)',
        'ink-tertiary': 'var(--text-tertiary)',
        border: 'var(--border-subtle)',
        'border-strong': 'var(--border-strong)',
        accent: 'var(--accent-primary)',
        'accent-hover': 'var(--accent-hover)',
        'accent-soft': 'var(--accent-soft)',
        'accent-ink': 'var(--accent-ink)',
        success: 'var(--status-success)',
        'success-soft': 'var(--status-success-soft)',
        warning: 'var(--status-warning)',
        'warning-soft': 'var(--status-warning-soft)',
        danger: 'var(--status-danger)',
        'danger-soft': 'var(--status-danger-soft)',
      },
      borderRadius: {
        card: 'var(--radius-card)',
        control: 'var(--radius-control)',
        modal: 'var(--radius-modal)',
      },
      boxShadow: {
        floating: 'var(--shadow-floating)',
        modal: 'var(--shadow-modal)',
        thumb: 'var(--shadow-thumb)',
      },
      transitionTimingFunction: {
        'ease-out-strong': 'cubic-bezier(0.23, 1, 0.32, 1)',
        'ease-drawer': 'cubic-bezier(0.32, 0.72, 0, 1)',
      },
    },
  },
  plugins: [],
};
