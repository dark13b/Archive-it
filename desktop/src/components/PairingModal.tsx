import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  X,
  Wifi,
  Usb,
  Copy,
  Check,
  RefreshCw,
  ShieldCheck,
  UserMinus,
  Trash2,
} from 'lucide-react';
import type { QrPairingPayload, StationStateDto, TrustedScannerDto } from '../types/domain';
import type { Translations } from '../i18n/strings';

interface PairingModalProps {
  t: Translations;
  station: StationStateDto;
  qrPayload: QrPairingPayload;
  scanners: TrustedScannerDto[];
  onClose: () => void;
  onApprove: (scannerId: string) => Promise<void>;
  onKick: (scannerId: string) => Promise<void>;
  onRemove: (scannerId: string) => Promise<void>;
  onRotateToken: () => Promise<void>;
  onRefreshAdb: () => Promise<void>;
}

export function PairingModal({
  t,
  station,
  qrPayload,
  scanners,
  onClose,
  onApprove,
  onKick,
  onRemove,
  onRotateToken,
  onRefreshAdb,
}: PairingModalProps) {
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);

  const payloadString = JSON.stringify(qrPayload);
  const approvedCount = scanners.filter((s) => s.status === 'approved').length;
  const capacityFull = approvedCount >= station.max_scanners;
  const usbActive = station.adb.reverse_active && station.adb.connected_devices.length > 0;

  useEffect(() => {
    let active = true;
    QRCode.toString(payloadString, {
      type: 'svg',
      margin: 1,
      width: 220,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((svg) => {
        if (active) setQrSvg(svg);
      })
      .catch(() => {
        if (active) setQrSvg('');
      });
    return () => {
      active = false;
    };
  }, [payloadString]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(payloadString);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in some sandboxed test runners
    }
  };

  const handleRotate = async () => {
    setRotating(true);
    try {
      await onRotateToken();
    } finally {
      setRotating(false);
    }
  };

  const handleAction = async (id: string, fn: (scannerId: string) => Promise<void>) => {
    setBusyId(id);
    try {
      await fn(id);
    } finally {
      setBusyId(null);
    }
  };

  const statusMeta = (status: TrustedScannerDto['status']) => {
    switch (status) {
      case 'approved':
        return {
          label: t.pairing.statusApproved,
          bg: 'var(--status-success-soft)',
          fg: 'var(--status-success)',
          border: 'var(--status-success-border)',
        };
      case 'pending':
        return {
          label: t.pairing.statusPending,
          bg: 'var(--status-warning-soft)',
          fg: 'var(--status-warning)',
          border: 'var(--status-warning-border)',
        };
      case 'kicked':
        return {
          label: t.pairing.statusKicked,
          bg: 'var(--status-danger-soft)',
          fg: 'var(--status-danger)',
          border: 'var(--status-danger-border)',
        };
      default:
        return {
          label: t.pairing.statusRejected,
          bg: 'var(--status-neutral-bg)',
          fg: 'var(--status-neutral-fg)',
          border: 'var(--status-neutral-border)',
        };
    }
  };

  return (
    <div
      className="modal-backdrop glass-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pairing-modal-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-panel w-full max-w-4xl rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] overflow-hidden flex flex-col max-h-[90vh]"
        style={{ boxShadow: 'var(--shadow-modal)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border-subtle)]">
          <div>
            <div className="flex items-center gap-2">
              <h2 id="pairing-modal-title" className="text-[18px] font-semibold text-[var(--text-primary)]">
                {t.pairing.title}
              </h2>
              <span
                className="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold leading-none whitespace-nowrap"
                dir="ltr"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent-primary)',
                  border: '1px solid var(--accent-border)',
                }}
              >
                {t.versionBadge}
              </span>
            </div>
            <p className="text-[13px] text-[var(--text-secondary)] mt-0.5">{t.pairing.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="pressable w-9 h-9 rounded-full flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            aria-label={t.pairing.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 md:grid-cols-12 overflow-y-auto">
          {/* QR & Network pane */}
          <div className="md:col-span-5 p-6 bg-[var(--bg-surface-secondary)] md:border-e border-b md:border-b-0 border-[var(--border-subtle)] flex flex-col items-center">
            <div className="w-full flex items-center justify-between mb-3">
              <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                {t.pairing.qrHeading}
              </span>
              <span
                className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                style={{
                  backgroundColor: usbActive ? 'var(--status-info-soft)' : 'var(--status-neutral-bg)',
                  color: usbActive ? 'var(--status-info)' : 'var(--status-neutral-fg)',
                  border: `1px solid ${usbActive ? 'var(--status-info-border)' : 'var(--status-neutral-border)'}`,
                }}
              >
                <Usb className="w-3 h-3" />
                {usbActive ? t.transport.usbActive : t.transport.usbStandby}
              </span>
            </div>

            {/* Offline SVG QR */}
            <div
              className="w-[236px] h-[236px] rounded-[16px] bg-white border border-[var(--border-subtle)] p-2 flex items-center justify-center"
              style={{ boxShadow: 'var(--shadow-paper)' }}
              aria-label={t.pairing.qrHeading}
              data-testid="pairing-qr-svg"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />

            <p className="text-[12px] text-[var(--text-secondary)] text-center mt-3 leading-5 max-w-[260px]">
              {t.pairing.qrHint}
            </p>

            {/* Connection facts */}
            <div className="w-full mt-4 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)] text-[12px]">
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[var(--text-secondary)]">{t.pairing.lanAddress}</span>
                <span className="font-semibold text-[var(--text-primary)] tabular-nums-strict" dir="ltr">
                  {qrPayload.host}:{qrPayload.port}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                <span className="text-[var(--text-secondary)] shrink-0">{t.pairing.tokenLabel}</span>
                <span
                  className="font-medium text-[var(--text-primary)] truncate text-[11px] tabular-nums-strict"
                  dir="ltr"
                  title={qrPayload.pairing_token}
                >
                  {qrPayload.pairing_token}
                </span>
              </div>
              <div className="flex items-center justify-between px-3.5 py-2.5">
                <span className="text-[var(--text-secondary)]">{t.pairing.usbStatus}</span>
                <button
                  type="button"
                  onClick={onRefreshAdb}
                  className="pressable inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--accent-primary)] hover:underline"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span dir="ltr" className="tabular-nums-strict">
                    {usbActive ? `127.0.0.1:${qrPayload.port}` : t.transport.usbStandby}
                  </span>
                </button>
              </div>
            </div>

            {/* Actions */}
            <div className="w-full mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="pressable flex-1 h-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] flex items-center justify-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)]"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[var(--status-success)]" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? t.pairing.copied : t.pairing.copyPayload}</span>
              </button>
              <button
                type="button"
                onClick={handleRotate}
                disabled={rotating}
                className="pressable h-9 px-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] flex items-center justify-center gap-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t.pairing.rotateToken}</span>
              </button>
            </div>
          </div>

          {/* Trusted Scanners list */}
          <div className="md:col-span-7 p-6 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-[14px] font-semibold text-[var(--text-primary)] tabular-nums-strict">
                {t.pairing.scannersHeading(approvedCount, station.max_scanners)}
              </h3>
              <div className="flex items-center gap-1" aria-hidden="true">
                {Array.from({ length: station.max_scanners }).map((_, idx) => (
                  <span
                    key={idx}
                    className="w-2.5 h-2.5 rounded-full"
                    style={{
                      backgroundColor: idx < approvedCount ? 'var(--accent-primary)' : 'var(--border-subtle)',
                    }}
                  />
                ))}
              </div>
            </div>

            {capacityFull && (
              <div
                className="mb-3 rounded-[10px] px-3.5 py-2 text-[12px] font-medium"
                style={{
                  backgroundColor: 'var(--status-warning-soft)',
                  color: 'var(--status-warning)',
                  border: '1px solid var(--status-warning-border)',
                }}
              >
                {t.pairing.capacityFull}
              </div>
            )}

            {scanners.length === 0 ? (
              <div className="flex-1 min-h-[220px] rounded-[14px] border border-dashed border-[var(--border-strong)] flex flex-col items-center justify-center text-center p-6">
                <p className="text-[13px] font-medium text-[var(--text-secondary)]">
                  {t.pairing.noScanners}
                </p>
              </div>
            ) : (
              <ul className="flex flex-col gap-2.5">
                {scanners.map((scanner) => {
                  const meta = statusMeta(scanner.status);
                  const isBusy = busyId === scanner.scanner_id;
                  return (
                    <li
                      key={scanner.scanner_id}
                      className="rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: scanner.online
                                ? 'var(--status-success-dot)'
                                : 'var(--status-neutral-dot)',
                            }}
                          />
                          <span className="text-[14px] font-semibold text-[var(--text-primary)] truncate">
                            {scanner.scanner_name}
                          </span>
                          <span
                            className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: meta.bg,
                              color: meta.fg,
                              border: `1px solid ${meta.border}`,
                            }}
                          >
                            {meta.label}
                          </span>
                          {scanner.transport && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                              {scanner.transport === 'usb' ? (
                                <Usb className="w-3 h-3" />
                              ) : (
                                <Wifi className="w-3 h-3" />
                              )}
                              {scanner.transport === 'usb' ? t.pairing.transportUsb : t.pairing.transportWifi}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[var(--text-tertiary)] mt-1 truncate tabular-nums-strict" dir="ltr">
                          {t.pairing.idPrefix}: {scanner.scanner_id}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {scanner.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy || capacityFull}
                            onClick={() => handleAction(scanner.scanner_id, onApprove)}
                            className="pressable h-8 px-3 rounded-[9px] text-[12px] font-semibold text-white flex items-center gap-1 disabled:opacity-45"
                            style={{ backgroundColor: 'var(--accent-primary)' }}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>{t.pairing.approve}</span>
                          </button>
                        )}
                        {scanner.status === 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAction(scanner.scanner_id, onKick)}
                            className="pressable h-8 px-3 rounded-[9px] border text-[12px] font-medium flex items-center gap-1 disabled:opacity-45"
                            style={{
                              backgroundColor: 'var(--status-danger-soft)',
                              color: 'var(--status-danger)',
                              borderColor: 'var(--status-danger-border)',
                            }}
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            <span>{t.pairing.kick}</span>
                          </button>
                        )}
                        {scanner.status !== 'approved' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAction(scanner.scanner_id, onRemove)}
                            className="pressable h-8 w-8 rounded-[9px] border border-[var(--border-subtle)] text-[var(--text-tertiary)] hover:text-[var(--status-danger)] hover:border-[var(--status-danger-border)] flex items-center justify-center disabled:opacity-45"
                            aria-label={t.common.delete}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
