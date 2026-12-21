import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Camera,
  RotateCw,
  Trash2,
  Maximize2,
  X,
  Users,
  User,
  Wifi,
  Usb,
  QrCode,
  FolderOpen,
  GripVertical,
  Archive as ArchiveIcon,
  Plus,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type {
  CompressionPreset,
  Direction,
  EntityDto,
  Locale,
  ScanSessionDto,
  SessionMode,
  SessionPageDto,
  TagDto,
  TrustedScannerDto,
} from '../types/domain';
import type { Translations } from '../i18n/strings';
import { ipc, formatIpcError } from '../lib/ipc';
import { binaryPayloadToDataUrl, buildArchivePathPreview } from '../lib/sanitize';
import { EntityAutocomplete } from './EntityAutocomplete';

interface ScanSessionScreenProps {
  t: Translations;
  locale: Locale;
  archiveRoot: string | null;
  sessionMode: SessionMode;
  scanners: TrustedScannerDto[];
  sessions: ScanSessionDto[];
  activeSessionId: string;
  entities: EntityDto[];
  tags: TagDto[];
  onSelectSession: (sessionId: string) => void;
  onChangeSessionMode: (mode: SessionMode) => Promise<void>;
  onRemoteCapture: (scannerId: string, sessionId: string) => Promise<void>;
  onRotatePage: (sessionId: string, pageId: string, delta: 90 | -90 | 180) => Promise<void>;
  onDeletePage: (sessionId: string, pageId: string) => Promise<void>;
  onReorderPages: (sessionId: string, orderedPageIds: string[]) => Promise<void>;
  onClearSession: (sessionId: string) => Promise<void>;
  onArchiveDocument: (payload: {
    session_id: string;
    ordered_page_ids: string[];
    ref_number: string;
    subject: string;
    document_date: string;
    direction: Direction;
    sender_entity: string;
    recipient_entity: string;
    tags: string[];
    notes: string;
    compression_preset: CompressionPreset;
    export_images: boolean;
    archived_by_scanner_id: string | null;
  }) => Promise<void>;
  onOpenPairing: () => void;
  onChooseArchive: () => void;
  modalOpen?: boolean;
}

const DIRECTIONS: Direction[] = ['وارد', 'صادر', 'داخلي'];
const COMPRESSION_PRESETS: CompressionPreset[] = ['high', 'balanced', 'small'];

const DIRECTION_CHIP_STYLE: Record<Direction, { activeBg: string; activeFg: string; border: string }> = {
  وارد: { activeBg: '#ECFDF3', activeFg: '#15803D', border: '#BBF7D0' },
  صادر: { activeBg: '#EBF3FF', activeFg: '#0A58CA', border: '#BFDBFE' },
  داخلي: { activeBg: '#FFFBEB', activeFg: '#B45309', border: '#FDE68A' },
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function ScanSessionScreen({
  t,
  locale,
  archiveRoot,
  sessionMode,
  scanners,
  sessions,
  activeSessionId,
  entities,
  tags,
  onSelectSession,
  onChangeSessionMode,
  onRemoteCapture,
  onRotatePage,
  onDeletePage,
  onReorderPages,
  onClearSession,
  onArchiveDocument,
  onOpenPairing,
  onChooseArchive,
  modalOpen = false,
}: ScanSessionScreenProps) {
  const approvedScanners = useMemo(
    () => scanners.filter((s) => s.status === 'approved'),
    [scanners]
  );
  const pendingCount = useMemo(
    () => scanners.filter((s) => s.status === 'pending').length,
    [scanners]
  );

  const activeSession: ScanSessionDto | null = useMemo(() => {
    if (sessionMode === 'shared') {
      return sessions.find((s) => s.session_id === 'shared') ?? null;
    }
    if (activeSessionId !== 'shared') {
      const found = sessions.find((s) => s.session_id === activeSessionId);
      if (found) return found;
    }
    const firstApproved = approvedScanners[0];
    if (firstApproved) {
      return (
        sessions.find((s) => s.session_id === `scanner:${firstApproved.scanner_id}`) ?? null
      );
    }
    return sessions.find((s) => s.mode === 'individual') ?? null;
  }, [sessions, activeSessionId, sessionMode, approvedScanners]);

  const pages = activeSession?.pages ?? [];
  const [selectedPageId, setSelectedPageId] = useState<string | null>(null);
  const [previewPageId, setPreviewPageId] = useState<string | null>(null);
  const [draggedPageId, setDraggedPageId] = useState<string | null>(null);
  const [dragOverPageId, setDragOverPageId] = useState<string | null>(null);
  const [pageDataUrls, setPageDataUrls] = useState<Record<string, string>>({});

  // Metadata indexing state
  const [subject, setSubject] = useState('');
  const [refNumber, setRefNumber] = useState('');
  const [documentDate, setDocumentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [direction, setDirection] = useState<Direction>('وارد');
  const [senderEntity, setSenderEntity] = useState('');
  const [recipientEntity, setRecipientEntity] = useState('');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [notes, setNotes] = useState('');
  const [compression, setCompression] = useState<CompressionPreset>('balanced');
  const [exportImages, setExportImages] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [archiving, setArchiving] = useState(false);

  // Keep selectedPageId pointing at a valid Page in the active Scan Session
  useEffect(() => {
    if (pages.length === 0) {
      setSelectedPageId(null);
      setPreviewPageId(null);
      return;
    }
    if (!selectedPageId || !pages.some((p) => p.page_id === selectedPageId)) {
      setSelectedPageId(pages[0].page_id);
    }
  }, [pages, selectedPageId]);

  // Evict cached base64 strings for Pages removed by delete, clear, or archive
  useEffect(() => {
    const liveIds = new Set(sessions.flatMap((s) => s.pages.map((p) => p.page_id)));
    setPageDataUrls((prev) => {
      const keys = Object.keys(prev);
      if (keys.every((k) => liveIds.has(k))) return prev;
      const next: Record<string, string> = {};
      for (const key of keys) {
        if (liveIds.has(key)) next[key] = prev[key];
      }
      return next;
    });
  }, [sessions]);

  // Fetch staged Page image bytes via IPC (cached per page_id)
  useEffect(() => {
    let cancelled = false;
    const missing = pages.filter((p) => !pageDataUrls[p.page_id]);
    if (missing.length === 0) return;

    Promise.all(
      missing.map(async (p) => {
        try {
          const payload = await ipc.getStagedPageData(p.page_id);
          return [p.page_id, binaryPayloadToDataUrl(payload.mime_type, payload.data_base64)] as const;
        } catch {
          return null;
        }
      })
    ).then((entries) => {
      if (cancelled) return;
      const updates: Record<string, string> = {};
      for (const entry of entries) {
        if (entry) updates[entry[0]] = entry[1];
      }
      if (Object.keys(updates).length > 0) {
        setPageDataUrls((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [pages, pageDataUrls]);

  const pathPreview = useMemo(
    () => buildArchivePathPreview(refNumber, subject, documentDate, direction),
    [refNumber, subject, documentDate, direction]
  );

  const activeScanner = useMemo(() => {
    if (!activeSession?.scanner_id) return approvedScanners[0] ?? null;
    return approvedScanners.find((s) => s.scanner_id === activeSession.scanner_id) ?? null;
  }, [activeSession, approvedScanners]);

  const submitArchive = useCallback(async () => {
    setFormError(null);
    if (!archiveRoot) {
      setFormError(t.metadata.validationArchiveRequired);
      return;
    }
    if (!activeSession || pages.length === 0) {
      setFormError(t.metadata.validationPagesRequired);
      return;
    }
    if (!subject.trim()) {
      setFormError(t.metadata.validationSubjectRequired);
      return;
    }

    setArchiving(true);
    try {
      await onArchiveDocument({
        session_id: activeSession.session_id,
        ordered_page_ids: pages.map((p) => p.page_id),
        ref_number: refNumber.trim(),
        subject: subject.trim(),
        document_date: documentDate,
        direction,
        sender_entity: senderEntity.trim(),
        recipient_entity: recipientEntity.trim(),
        tags: selectedTags,
        notes: notes.trim(),
        compression_preset: compression,
        export_images: exportImages,
        archived_by_scanner_id: activeSession.scanner_id ?? pages[0]?.scanner_id ?? null,
      });
      setSubject('');
      setRefNumber('');
      setNotes('');
      setSelectedTags([]);
      setTagDraft('');
    } catch (err) {
      setFormError(formatIpcError(err));
    } finally {
      setArchiving(false);
    }
  }, [
    activeSession,
    archiveRoot,
    compression,
    direction,
    documentDate,
    exportImages,
    notes,
    onArchiveDocument,
    pages,
    recipientEntity,
    refNumber,
    selectedTags,
    senderEntity,
    subject,
    t,
  ]);

  // Keyboard shortcuts: R rotate, Delete remove, Ctrl+Enter archive, Escape close preview
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpen) return;

      if (e.key === 'Escape' && previewPageId) {
        e.preventDefault();
        setPreviewPageId(null);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        void submitArchive();
        return;
      }

      if (isTypingTarget(e.target) || !activeSession || !selectedPageId) return;

      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        void onRotatePage(activeSession.session_id, selectedPageId, 90);
      } else if (e.key === 'Delete') {
        e.preventDefault();
        void onDeletePage(activeSession.session_id, selectedPageId);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeSession, modalOpen, onDeletePage, onRotatePage, previewPageId, selectedPageId, submitArchive]);

  const handleDropOnPage = async (targetPageId: string) => {
    const sourceId = draggedPageId;
    setDraggedPageId(null);
    setDragOverPageId(null);
    if (!activeSession || !sourceId || sourceId === targetPageId) return;

    const currentIds = pages.map((p) => p.page_id);
    const fromIdx = currentIds.indexOf(sourceId);
    const toIdx = currentIds.indexOf(targetPageId);
    if (fromIdx < 0 || toIdx < 0) return;

    const nextIds = [...currentIds];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    await onReorderPages(activeSession.session_id, nextIds);
  };

  const addTag = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (!selectedTags.includes(clean)) {
      setSelectedTags((prev) => [...prev, clean]);
    }
    setTagDraft('');
  };

  const previewIndex = previewPageId ? pages.findIndex((p) => p.page_id === previewPageId) : -1;
  const previewPage: SessionPageDto | null = previewIndex >= 0 ? pages[previewIndex] : null;

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitArchive();
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden">
      {/* Main Page Stream Workspace */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Session toolbar */}
        <div className="shrink-0 px-6 pt-4 pb-3 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <h1 className="text-[22px] font-semibold text-[var(--text-primary)] leading-[30px]">
                {t.session.title}
              </h1>
              <span className="text-[13px] font-medium text-[var(--text-tertiary)] tabular-nums-strict">
                {t.session.pageCount(pages.length)}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {/* Individual / Shared session routing segmented toggle */}
              <div
                className="flex items-center gap-1 rounded-[10px] bg-[var(--bg-subtle)] p-1"
                role="group"
                aria-label={t.session.modeAria}
              >
                <button
                  type="button"
                  onClick={() => onChangeSessionMode('individual')}
                  className={`pressable h-7 px-3 rounded-[7px] flex items-center gap-1.5 text-[12px] font-medium ${
                    sessionMode === 'individual'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>{t.session.modeIndividual}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeSessionMode('shared')}
                  className={`pressable h-7 px-3 rounded-[7px] flex items-center gap-1.5 text-[12px] font-medium ${
                    sessionMode === 'shared'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>{t.session.modeShared}</span>
                </button>
              </div>

              {activeScanner && (
                <button
                  type="button"
                  disabled={!activeScanner.online || !activeSession}
                  onClick={() =>
                    activeSession && onRemoteCapture(activeScanner.scanner_id, activeSession.session_id)
                  }
                  className="pressable h-9 px-3.5 rounded-[10px] border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)] hover:bg-[var(--accent-soft-hover)] flex items-center gap-1.5 text-[13px] font-semibold disabled:opacity-45"
                >
                  <Camera className="w-4 h-4" />
                  <span>{t.session.remoteCapture}</span>
                </button>
              )}

              {activeSession && pages.length > 0 && (
                <button
                  type="button"
                  onClick={() => onClearSession(activeSession.session_id)}
                  className="pressable h-9 px-3 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--status-danger)] hover:border-[var(--status-danger-border)]"
                >
                  {t.session.clearSession}
                </button>
              )}
            </div>
          </div>

          {/* Pending approval alert */}
          {pendingCount > 0 && (
            <div
              className="rounded-[10px] px-3.5 py-2 flex items-center justify-between gap-3 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--status-warning-soft)',
                color: 'var(--status-warning)',
                border: '1px solid var(--status-warning-border)',
              }}
            >
              <span>{t.session.pendingApprovalBanner(pendingCount)}</span>
              <button
                type="button"
                onClick={onOpenPairing}
                className="pressable underline font-semibold whitespace-nowrap"
              >
                {t.session.reviewDevices}
              </button>
            </div>
          )}

          {/* Trusted Scanner tabs (Individual mode) or Shared badge */}
          {sessionMode === 'individual' ? (
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5" role="tablist">
              {approvedScanners.map((scanner) => {
                const sid = `scanner:${scanner.scanner_id}`;
                const sess = sessions.find((s) => s.session_id === sid);
                const count = sess?.pages.length ?? scanner.page_count_in_session;
                const isActive = (activeSession?.session_id ?? activeSessionId) === sid;
                return (
                  <button
                    key={scanner.scanner_id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => onSelectSession(sid)}
                    className={`pressable h-9 px-3.5 rounded-full border flex items-center gap-2 text-[13px] font-medium whitespace-nowrap ${
                      isActive
                        ? 'bg-[var(--bg-surface)] border-[var(--accent-primary)] text-[var(--text-primary)] shadow-sm'
                        : 'bg-[var(--bg-surface-secondary)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{
                        backgroundColor: scanner.online
                          ? 'var(--status-success-dot)'
                          : 'var(--status-neutral-dot)',
                      }}
                    />
                    <span>{scanner.scanner_name}</span>
                    {scanner.transport && (
                      <span className="text-[var(--text-tertiary)]">
                        {scanner.transport === 'usb' ? (
                          <Usb className="w-3 h-3" />
                        ) : (
                          <Wifi className="w-3 h-3" />
                        )}
                      </span>
                    )}
                    <span className="tabular-nums-strict rounded-full bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                      {count}
                    </span>
                  </button>
                );
              })}

              {approvedScanners.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenPairing}
                  className="pressable h-9 px-3.5 rounded-full border border-dashed border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-primary)] hover:border-[var(--accent-primary)] flex items-center gap-1.5"
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>{t.session.openPairing}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-2 h-8 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] px-3 text-[12px] font-semibold text-[var(--accent-primary)]">
                <Users className="w-3.5 h-3.5" />
                <span>{t.session.sharedTab}</span>
              </span>
              {approvedScanners.map((sc) => (
                <span
                  key={sc.scanner_id}
                  className="inline-flex items-center gap-1.5 h-7 rounded-full bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{
                      backgroundColor: sc.online
                        ? 'var(--status-success-dot)'
                        : 'var(--status-neutral-dot)',
                    }}
                  />
                  {sc.scanner_name}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Page stream grid */}
        <div className="flex-1 overflow-y-auto p-6">
          {approvedScanners.length === 0 && pages.length === 0 ? (
            <div className="h-full min-h-[360px] flex flex-col items-center justify-center text-center max-w-sm mx-auto">
              <QrCode className="w-11 h-11 text-[var(--text-disabled)] mb-3" />
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                {t.session.allScannersEmptyTitle}
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 leading-6">
                {t.session.allScannersEmptyBody}
              </p>
              <button
                type="button"
                onClick={onOpenPairing}
                className="pressable mt-5 h-10 px-5 rounded-[10px] text-[13px] font-semibold text-white"
                style={{ backgroundColor: 'var(--accent-primary)' }}
              >
                {t.session.openPairing}
              </button>
            </div>
          ) : pages.length === 0 ? (
            <div className="h-full min-h-[360px] rounded-[16px] border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-secondary)] flex flex-col items-center justify-center text-center p-8">
              <Camera className="w-10 h-10 text-[var(--text-disabled)] mb-3" />
              <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                {t.session.noPagesTitle}
              </h2>
              <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 max-w-md leading-6">
                {t.session.noPagesBody}
              </p>
              {activeScanner && activeScanner.online && activeSession && (
                <button
                  type="button"
                  onClick={() => onRemoteCapture(activeScanner.scanner_id, activeSession.session_id)}
                  className="pressable mt-5 h-10 px-5 rounded-[10px] text-[13px] font-semibold text-white flex items-center gap-2"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                >
                  <Camera className="w-4 h-4" />
                  <span>{t.session.remoteCapture}</span>
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between text-[12px] text-[var(--text-tertiary)] mb-3">
                <span>{t.session.dragHint}</span>
                <span className="tabular-nums-strict hidden sm:inline" dir="ltr">
                  {t.session.shortcutsHint}
                </span>
              </div>
              <div
                className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4"
                data-testid="session-page-grid"
              >
                {pages.map((page, index) => {
                  const isSelected = page.page_id === selectedPageId;
                  const isDragOver = page.page_id === dragOverPageId;
                  const imgSrc = pageDataUrls[page.page_id];
                  return (
                    <article
                      key={page.page_id}
                      data-testid={`page-card-${page.page_id}`}
                      draggable
                      tabIndex={0}
                      onClick={() => setSelectedPageId(page.page_id)}
                      onFocus={() => setSelectedPageId(page.page_id)}
                      onDragStart={(e) => {
                        setDraggedPageId(page.page_id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', page.page_id);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDragOverPageId(page.page_id);
                      }}
                      onDragLeave={() => {
                        if (dragOverPageId === page.page_id) setDragOverPageId(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        void handleDropOnPage(page.page_id);
                      }}
                      onDragEnd={() => {
                        setDraggedPageId(null);
                        setDragOverPageId(null);
                      }}
                      className={`group rounded-[14px] overflow-hidden cursor-grab active:cursor-grabbing flex flex-col transition-transform ${
                        isSelected ? 'paper-card-selected' : 'paper-card'
                      } ${isDragOver ? 'scale-[1.02] ring-2 ring-[var(--accent-primary)]' : ''} ${
                        draggedPageId === page.page_id ? 'opacity-50' : ''
                      }`}
                    >
                      {/* Thumbnail stage */}
                      <div className="relative aspect-[3/4] bg-[var(--bg-surface-secondary)] overflow-hidden flex items-center justify-center p-2">
                        {imgSrc ? (
                          <img
                            src={imgSrc}
                            alt={t.session.pageIndex(index + 1)}
                            draggable={false}
                            className="w-full h-full object-contain rounded-[6px] select-none transition-transform duration-150"
                            style={{ transform: `rotate(${page.rotation}deg)` }}
                          />
                        ) : (
                          <div className="w-full h-full rounded-[6px] bg-[var(--bg-subtle)]" />
                        )}

                        {/* Page sequence badge */}
                        <span
                          className="absolute top-2 start-2 w-6 h-6 rounded-full text-[11px] font-semibold tabular-nums-strict flex items-center justify-center text-white shadow-sm"
                          style={{
                            backgroundColor: isSelected ? 'var(--accent-primary)' : '#0F172A',
                          }}
                        >
                          {index + 1}
                        </span>

                        {/* Quick overlay controls */}
                        <div className="absolute top-2 end-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewPageId(page.page_id);
                            }}
                            title={t.session.preview}
                            aria-label={t.session.preview}
                            className="pressable w-7 h-7 rounded-[8px] glass-topbar border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center justify-center"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              activeSession && void onRotatePage(activeSession.session_id, page.page_id, 90);
                            }}
                            title={t.session.rotate}
                            aria-label={`${t.session.rotate} ${index + 1}`}
                            className="pressable w-7 h-7 rounded-[8px] glass-topbar border border-[var(--border-subtle)] text-[var(--text-primary)] flex items-center justify-center"
                          >
                            <RotateCw className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              activeSession && void onDeletePage(activeSession.session_id, page.page_id);
                            }}
                            title={t.session.deletePage}
                            aria-label={`${t.session.deletePage} ${index + 1}`}
                            className="pressable w-7 h-7 rounded-[8px] glass-topbar border border-[var(--status-danger-border)] text-[var(--status-danger)] flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {page.rotation !== 0 && (
                          <span
                            className="absolute bottom-2 start-2 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums-strict glass-topbar text-[var(--text-primary)] border border-[var(--border-subtle)]"
                            dir="ltr"
                          >
                            {page.rotation}°
                          </span>
                        )}
                      </div>

                      {/* Footer attribution */}
                      <div className="px-3 py-2 flex items-center justify-between gap-2 border-t border-[var(--border-hairline)]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <GripVertical className="w-3.5 h-3.5 text-[var(--text-disabled)] shrink-0" />
                          <span className="text-[12px] font-semibold text-[var(--text-primary)] tabular-nums-strict">
                            {t.session.pageIndex(index + 1)}
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--text-tertiary)] truncate">
                          {page.scanner_name}
                        </span>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </main>

      {/* Metadata Indexing Sidebar (360px fixed) */}
      <aside className="w-[360px] shrink-0 border-s border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border-subtle)] shrink-0">
          <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
            {t.metadata.heading}
          </h2>
        </div>

        <form onSubmit={handleFormSubmit} className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-3.5">
            {!archiveRoot && (
              <button
                type="button"
                onClick={onChooseArchive}
                className="pressable w-full rounded-[10px] px-3 py-2.5 flex items-center gap-2 text-[12px] font-medium text-start"
                style={{
                  backgroundColor: 'var(--status-warning-soft)',
                  color: 'var(--status-warning)',
                  border: '1px solid var(--status-warning-border)',
                }}
              >
                <FolderOpen className="w-4 h-4 shrink-0" />
                <span>{t.metadata.validationArchiveRequired}</span>
              </button>
            )}

            {/* Direction segmented control */}
            <div>
              <span className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                {t.metadata.direction}
              </span>
              <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label={t.metadata.direction}>
                {DIRECTIONS.map((dir) => {
                  const active = direction === dir;
                  const chip = DIRECTION_CHIP_STYLE[dir];
                  return (
                    <button
                      key={dir}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setDirection(dir)}
                      className="pressable h-9 rounded-[10px] text-[13px] font-semibold border"
                      style={{
                        backgroundColor: active ? chip.activeBg : 'var(--bg-surface-secondary)',
                        color: active ? chip.activeFg : 'var(--text-secondary)',
                        borderColor: active ? chip.border : 'var(--border-subtle)',
                      }}
                    >
                      {t.directionsShort[dir]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Subject */}
            <div>
              <label htmlFor="meta-subject" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                {t.metadata.subject}
              </label>
              <input
                id="meta-subject"
                type="text"
                value={subject}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setFormError(null);
                }}
                placeholder={t.metadata.subjectPlaceholder}
                className="w-full h-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
              />
            </div>

            {/* Ref Number & Date */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="meta-ref" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  {t.metadata.refNumber}
                </label>
                <input
                  id="meta-ref"
                  type="text"
                  value={refNumber}
                  onChange={(e) => setRefNumber(e.target.value)}
                  placeholder={t.metadata.refPlaceholder}
                  className="w-full h-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] tabular-nums-strict text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
                />
              </div>
              <div>
                <label htmlFor="meta-date" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  {t.metadata.date}
                </label>
                <input
                  id="meta-date"
                  type="date"
                  value={documentDate}
                  onChange={(e) => setDocumentDate(e.target.value)}
                  className="w-full h-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[13px] tabular-nums-strict text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
                />
              </div>
            </div>

            {/* Sender & Recipient Entities */}
            <EntityAutocomplete
              id="meta-sender"
              label={t.metadata.senderEntity}
              value={senderEntity}
              onChange={setSenderEntity}
              entities={entities}
              placeholder={t.metadata.senderPlaceholder}
            />
            <EntityAutocomplete
              id="meta-recipient"
              label={t.metadata.recipientEntity}
              value={recipientEntity}
              onChange={setRecipientEntity}
              entities={entities}
              placeholder={t.metadata.recipientPlaceholder}
            />

            {/* Tags chip editor */}
            <div>
              <label htmlFor="meta-tag-input" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                {t.metadata.tags}
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="meta-tag-input"
                  type="text"
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addTag(tagDraft);
                    }
                  }}
                  placeholder={t.metadata.tagPlaceholder}
                  className="flex-1 h-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
                />
                <button
                  type="button"
                  onClick={() => addTag(tagDraft)}
                  aria-label={t.metadata.addTag}
                  className="pressable h-9 w-9 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] hover:bg-[var(--bg-subtle)] flex items-center justify-center text-[var(--text-primary)]"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
              {selectedTags.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {selectedTags.map((tg) => (
                    <span
                      key={tg}
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--accent-primary)]"
                    >
                      <span>{tg}</span>
                      <button
                        type="button"
                        onClick={() => setSelectedTags((prev) => prev.filter((item) => item !== tg))}
                        aria-label={t.metadata.removeTagAria(tg)}
                        className="hover:opacity-70"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-2">
                  {tags
                    .filter((tg) => !selectedTags.includes(tg.name))
                    .slice(0, 6)
                    .map((tg) => (
                      <button
                        key={tg.id}
                        type="button"
                        onClick={() => addTag(tg.name)}
                        className="pressable rounded-full bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        + {tg.name}
                      </button>
                    ))}
                </div>
              )}
            </div>

            {/* Notes */}
            <div>
              <label htmlFor="meta-notes" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                {t.metadata.notes}
              </label>
              <textarea
                id="meta-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t.metadata.notesPlaceholder}
                className="w-full rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] resize-none focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
              />
            </div>

            {/* Compression presets */}
            <div>
              <span className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1.5">
                {t.metadata.compression}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {COMPRESSION_PRESETS.map((preset) => {
                  const active = compression === preset;
                  const meta = t.metadata.compressionLabels[preset];
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCompression(preset)}
                      title={meta.hint}
                      className={`pressable rounded-[10px] py-2 px-2 text-center border ${
                        active
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-secondary)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="text-[12px] font-semibold">{meta.title}</div>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--text-tertiary)] mt-1">
                {t.metadata.compressionLabels[compression].hint}
              </p>
            </div>

            {/* Optional JPG/PNG export toggle */}
            <label className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 py-2.5 cursor-pointer">
              <span className="text-[12px] font-medium text-[var(--text-primary)]">
                {t.metadata.exportImages}
              </span>
              <input
                type="checkbox"
                checked={exportImages}
                onChange={(e) => setExportImages(e.target.checked)}
                className="w-4 h-4 rounded accent-[var(--accent-primary)]"
              />
            </label>

            {/* Live archive path preview */}
            <div className="rounded-[10px] bg-[var(--bg-surface-secondary)] border border-[var(--border-subtle)] px-3 py-2">
              <span className="block text-[11px] font-medium text-[var(--text-tertiary)] mb-0.5">
                {t.metadata.pathPreview}
              </span>
              <p className="text-[11px] text-[var(--text-secondary)] break-all leading-4" dir="ltr">
                {pathPreview}
              </p>
            </div>

            {formError && (
              <div
                role="alert"
                className="rounded-[10px] px-3 py-2 flex items-start gap-2 text-[12px] font-medium"
                style={{
                  backgroundColor: 'var(--status-danger-soft)',
                  color: 'var(--status-danger)',
                  border: '1px solid var(--status-danger-border)',
                }}
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}
          </div>

          {/* Archive CTA */}
          <div className="px-5 py-4 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] shrink-0">
            <button
              type="submit"
              disabled={archiving}
              className="pressable w-full h-11 rounded-[12px] text-[14px] font-semibold text-white flex items-center justify-center gap-2 disabled:opacity-55"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              <ArchiveIcon className="w-4 h-4" />
              <span>{archiving ? t.metadata.archiving : t.metadata.archiveCta}</span>
              <kbd
                className="hidden sm:inline-flex items-center rounded-[5px] bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white/90 tabular-nums-strict ms-1"
                dir="ltr"
              >
                Ctrl+Enter
              </kbd>
            </button>
          </div>
        </form>
      </aside>

      {/* Full-screen Page Lightbox Preview */}
      {previewPage && activeSession && (
        <div
          className="modal-backdrop glass-scrim fixed inset-0 z-50 flex flex-col items-center justify-center p-6"
          role="dialog"
          aria-modal="true"
          aria-label={t.session.preview}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPreviewPageId(null);
          }}
        >
          <div className="glass-topbar mb-4 rounded-full border border-[var(--border-subtle)] px-4 py-2 flex items-center gap-3 shadow-lg">
            <span className="text-[13px] font-semibold text-[var(--text-primary)] tabular-nums-strict">
              {t.session.pageIndex(previewIndex + 1)} / {pages.length}
            </span>
            <span className="h-4 w-px bg-[var(--border-subtle)]" />
            <button
              type="button"
              disabled={previewIndex <= 0}
              onClick={() => setPreviewPageId(pages[previewIndex - 1]?.page_id ?? null)}
              aria-label={t.viewer.prevPage}
              className="pressable p-1.5 rounded-full hover:bg-[var(--bg-subtle)] disabled:opacity-35"
            >
              {locale === 'ar' ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
            <button
              type="button"
              disabled={previewIndex >= pages.length - 1}
              onClick={() => setPreviewPageId(pages[previewIndex + 1]?.page_id ?? null)}
              aria-label={t.viewer.nextPage}
              className="pressable p-1.5 rounded-full hover:bg-[var(--bg-subtle)] disabled:opacity-35"
            >
              {locale === 'ar' ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => void onRotatePage(activeSession.session_id, previewPage.page_id, 90)}
              aria-label={t.session.rotate}
              className="pressable p-1.5 rounded-full hover:bg-[var(--bg-subtle)]"
            >
              <RotateCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void onDeletePage(activeSession.session_id, previewPage.page_id)}
              aria-label={t.session.deletePage}
              className="pressable p-1.5 rounded-full text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)]"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setPreviewPageId(null)}
              aria-label={t.session.closePreview}
              className="pressable p-1.5 rounded-full hover:bg-[var(--bg-subtle)]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 flex items-center justify-center max-w-4xl w-full">
            {pageDataUrls[previewPage.page_id] && (
              <img
                src={pageDataUrls[previewPage.page_id]}
                alt={t.session.pageIndex(previewIndex + 1)}
                className="max-h-full max-w-full object-contain rounded-[10px] bg-white transition-transform duration-150"
                style={{
                  transform: `rotate(${previewPage.rotation}deg)`,
                  boxShadow: 'var(--shadow-modal)',
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
