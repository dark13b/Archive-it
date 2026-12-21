import {
  FolderOpen,
  Wifi,
  Usb,
  QrCode,
  AlertTriangle,
  ScanLine,
  Archive as ArchiveIcon,
} from 'lucide-react';
import { LanguagePicker } from './LanguagePicker';
import type {
  AppScreen,
  ArchiveInfoDto,
  Locale,
  StationStateDto,
  TrustedScannerDto,
} from '../types/domain';
import type { Translations } from '../i18n/strings';

interface TopBarProps {
  t: Translations;
  locale: Locale;
  activeScreen: AppScreen;
  station: StationStateDto | null;
  archiveInfo: ArchiveInfoDto | null;
  scanners: TrustedScannerDto[];
  onNavigate: (screen: AppScreen) => void;
  onSelectLocale: (locale: Locale) => void;
  onOpenPairing: () => void;
  onChooseArchive: () => void;
}

function extractFolderName(path: string | null | undefined): string {
  if (!path) return '';
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export function TopBar({
  t,
  locale,
  activeScreen,
  station,
  archiveInfo,
  scanners,
  onNavigate,
  onSelectLocale,
  onOpenPairing,
  onChooseArchive,
}: TopBarProps) {
  const onlineWifiCount = scanners.filter(
    (s) => s.status === 'approved' && s.online && s.transport === 'wifi'
  ).length;
  const pendingCount = scanners.filter((s) => s.status === 'pending').length;
  const usbActive = Boolean(station?.adb.reverse_active && station.adb.connected_devices.length > 0);
  const archiveFolder = extractFolderName(archiveInfo?.archive_root ?? station?.archive_root);
  const missingCount = archiveInfo?.missing_file_count ?? 0;

  return (
    <header className="glass-topbar sticky top-0 z-30 h-16 shrink-0 border-b border-[var(--border-subtle)] px-5 flex items-center justify-between gap-4">
      {/* Start: Brand mark + Primary screen navigation */}
      <div className="flex items-center gap-5 min-w-0">
        <button
          type="button"
          onClick={() => onNavigate('scan-session')}
          className="pressable flex items-center gap-2.5 text-start shrink-0 rounded-[10px] py-1 px-1"
          aria-label={t.appName}
        >
          <span
            className="w-8 h-8 rounded-[9px] flex items-center justify-center shrink-0"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <rect x="4" y="4" width="16" height="16" rx="3.5" stroke="#FFFFFF" strokeWidth="2" />
              <path d="M8 9.5H16M8 13.5H13.5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div className="flex flex-col leading-none">
            <div className="flex items-center gap-1.5">
              <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                {t.appName}
              </span>
              <span
                className="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none whitespace-nowrap"
                dir="ltr"
                data-testid="version-badge"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent-primary)',
                  border: '1px solid var(--accent-border)',
                }}
              >
                {t.versionBadge}
              </span>
            </div>
            <span className="text-[11px] font-medium text-[var(--text-tertiary)] mt-0.5 truncate max-w-[140px]">
              {station?.station_name ?? t.stationLabel}
            </span>
          </div>
        </button>

        <nav
          className="flex items-center gap-1 rounded-[11px] bg-[var(--bg-subtle)] p-1"
          aria-label={t.nav.mainAria}
        >
          <button
            type="button"
            onClick={() => onNavigate('scan-session')}
            className={`pressable h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-[13px] font-medium ${
              activeScreen === 'scan-session'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span>{t.nav.scanSession}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('archive')}
            className={`pressable h-8 px-3 rounded-[8px] flex items-center gap-1.5 text-[13px] font-medium ${
              activeScreen === 'archive' || activeScreen === 'document-viewer'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ArchiveIcon className="w-3.5 h-3.5" />
            <span>{t.nav.archive}</span>
          </button>
        </nav>
      </div>

      {/* Center: Archive selector pill + Missing alert */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onChooseArchive}
          title={archiveInfo?.archive_root ?? t.archiveBar.noArchive}
          className="pressable h-9 max-w-[260px] flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 text-[12px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <FolderOpen className="w-3.5 h-3.5 shrink-0 text-[var(--accent-primary)]" />
          <span className="truncate">{archiveFolder || t.archiveBar.chooseArchive}</span>
        </button>

        {missingCount > 0 && (
          <button
            type="button"
            onClick={() => onNavigate('archive')}
            className="pressable h-8 flex items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap"
            style={{
              backgroundColor: 'var(--status-warning-soft)',
              color: 'var(--status-warning)',
              border: '1px solid var(--status-warning-border)',
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span className="tabular-nums-strict">{t.archiveBar.missingAlert(missingCount)}</span>
          </button>
        )}
      </div>

      {/* End: Transport pills + Pairing modal + Language toggle */}
      <div className="flex items-center gap-2 shrink-0">
        <div
          className="hidden xl:flex items-center gap-1.5 h-8 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap"
          style={{
            backgroundColor: onlineWifiCount > 0 ? 'var(--status-success-soft)' : 'var(--status-neutral-bg)',
            color: onlineWifiCount > 0 ? 'var(--status-success)' : 'var(--status-neutral-fg)',
            border: `1px solid ${onlineWifiCount > 0 ? 'var(--status-success-border)' : 'var(--status-neutral-border)'}`,
          }}
        >
          <Wifi className="w-3.5 h-3.5 shrink-0" />
          <span className="tabular-nums-strict">
            {t.transport.wifi} · {onlineWifiCount}
          </span>
        </div>

        <div
          className="hidden xl:flex items-center gap-1.5 h-8 rounded-full px-2.5 text-[12px] font-medium whitespace-nowrap"
          style={{
            backgroundColor: usbActive ? 'var(--status-info-soft)' : 'var(--status-neutral-bg)',
            color: usbActive ? 'var(--status-info)' : 'var(--status-neutral-fg)',
            border: `1px solid ${usbActive ? 'var(--status-info-border)' : 'var(--status-neutral-border)'}`,
          }}
        >
          <Usb className="w-3.5 h-3.5 shrink-0" />
          <span>{usbActive ? t.transport.usbActive : t.transport.usbStandby}</span>
        </div>

        <button
          type="button"
          onClick={onOpenPairing}
          className="pressable relative h-9 px-3.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]"
        >
          <QrCode className="w-4 h-4 text-[var(--accent-primary)]" />
          <span>{t.nav.pairing}</span>
          {pendingCount > 0 && (
            <span
              className="inline-flex items-center justify-center min-w-[20px] h-5 rounded-full px-1.5 text-[11px] font-semibold tabular-nums-strict"
              style={{
                backgroundColor: 'var(--status-warning)',
                color: '#FFFFFF',
              }}
            >
              {pendingCount}
            </span>
          )}
        </button>

        <LanguagePicker
          locale={locale}
          menuAria={t.common.languageMenuAria}
          onSelectLocale={onSelectLocale}
        />
      </div>
    </header>
  );
}
