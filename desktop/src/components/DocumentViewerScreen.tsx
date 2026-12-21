import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  ArrowLeft,
  Lock,
  Unlock,
  FolderOpen,
  Printer,
  Trash2,
  Plus,
  ChevronUp,
  ChevronDown,
  ZoomIn,
  ZoomOut,
  AlertTriangle,
  Link2,
  Save,
  X,
  Edit3,
} from 'lucide-react';
import type {
  ArchivedDocumentDto,
  Direction,
  EntityDto,
  Locale,
  ScanSessionDto,
} from '../types/domain';
import type { Translations } from '../i18n/strings';
import { ipc, isTauriRuntime } from '../lib/ipc';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { ensurePdfWorkerConfigured } from '../lib/pdfWorker';
import { base64ToUint8Array, makePagePlaceholderSvg } from '../lib/sanitize';
import { DirectionBadge } from './DirectionBadge';
import { EntityAutocomplete } from './EntityAutocomplete';

interface DocumentViewerScreenProps {
  t: Translations;
  locale: Locale;
  document: ArchivedDocumentDto;
  entities: EntityDto[];
  sessions: ScanSessionDto[];
  pinConfigured: boolean;
  unlockToken: string | null;
  onBack: () => void;
  onRequestUnlock: () => void;
  onLockPin: () => Promise<void>;
  onReveal: (docId: number) => Promise<void>;
  onPrint: (docId: number) => Promise<void>;
  onRelink: (docId: number) => Promise<void>;
  onSaveMetadata: (payload: {
    document_id: number;
    unlock_token: string;
    ref_number: string;
    subject: string;
    document_date: string;
    direction: Direction;
    sender_entity: string;
    recipient_entity: string;
    tags: string[];
    notes: string;
  }) => Promise<void>;
  onAppendFromDisk: (docId: number, unlockToken: string) => Promise<void>;
  onAppendFromSession: (docId: number, unlockToken: string, pageIds: string[]) => Promise<void>;
  onDeletePage: (docId: number, unlockToken: string, pageIndex: number) => Promise<void>;
  onReorderPages: (docId: number, unlockToken: string, orderedIndices: number[]) => Promise<void>;
  onDeleteDocument: (docId: number, unlockToken: string) => Promise<void>;
}

const DIRECTIONS: Direction[] = ['وارد', 'صادر', 'داخلي'];

export function DocumentViewerScreen({
  t,
  locale,
  document: doc,
  entities,
  sessions,
  pinConfigured,
  unlockToken,
  onBack,
  onRequestUnlock,
  onLockPin,
  onReveal,
  onPrint,
  onRelink,
  onSaveMetadata,
  onAppendFromDisk,
  onAppendFromSession,
  onDeletePage,
  onReorderPages,
  onDeleteDocument,
}: DocumentViewerScreenProps) {
  const isUnlocked = Boolean(unlockToken);
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pdfPageImages, setPdfPageImages] = useState<string[]>([]);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [pdfLoading, setPdfLoading] = useState(false);

  // Edit metadata state
  const [editingMeta, setEditingMeta] = useState(false);
  const [subject, setSubject] = useState(doc.subject);
  const [refNumber, setRefNumber] = useState(doc.ref_number);
  const [documentDate, setDocumentDate] = useState(doc.document_date);
  const [direction, setDirection] = useState<Direction>(doc.direction);
  const [senderEntity, setSenderEntity] = useState(doc.sender_entity);
  const [recipientEntity, setRecipientEntity] = useState(doc.recipient_entity);
  const [tagsDraft, setTagsDraft] = useState(doc.tags.join(', '));
  const [notes, setNotes] = useState(doc.notes);
  const [saving, setSaving] = useState(false);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSubject(doc.subject);
    setRefNumber(doc.ref_number);
    setDocumentDate(doc.document_date);
    setDirection(doc.direction);
    setSenderEntity(doc.sender_entity);
    setRecipientEntity(doc.recipient_entity);
    setTagsDraft(doc.tags.join(', '));
    setNotes(doc.notes);
    setSelectedPageIdx((prev) => Math.min(prev, Math.max(0, doc.page_count - 1)));
  }, [doc]);

  // Render PDF pages locally via bundled pdfjs-dist worker (zero CDN!)
  useEffect(() => {
    let cancelled = false;
    let activeTask: PDFDocumentLoadingTask | null = null;
    let activePdf: PDFDocumentProxy | null = null;

    if (!doc.file_exists) {
      setPdfPageImages([]);
      setPdfError(null);
      return;
    }

    const loadPages = async () => {
      setPdfLoading(true);
      setPdfError(null);

      if (!isTauriRuntime()) {
        // Simulated pages matching doc.page_count in browser preview & Vitest
        const simulated = Array.from({ length: doc.page_count }, (_, i) =>
          makePagePlaceholderSvg(`${doc.ref_number || 'DOC'} · ${i + 1}`)
        );
        if (!cancelled) {
          setPdfPageImages(simulated);
          setPdfLoading(false);
        }
        return;
      }

      try {
        const binary = await ipc.getDocumentPdfBytes(doc.id);
        if (cancelled) return;
        const bytes = base64ToUint8Array(binary.data_base64);
        const pdfjs = ensurePdfWorkerConfigured();
        const task = pdfjs.getDocument({ data: bytes });
        activeTask = task;
        const pdf = await task.promise;
        activePdf = pdf;
        const rendered: string[] = [];
        for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
          if (cancelled) break;
          const page = await pdf.getPage(pageNum);
          try {
            const viewport = page.getViewport({ scale: 1.5 });
            const canvas = document.createElement('canvas');
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              await page.render({ canvasContext: ctx, viewport }).promise;
              rendered.push(canvas.toDataURL('image/jpeg', 0.9));
            }
          } finally {
            page.cleanup();
          }
        }
        if (!cancelled) setPdfPageImages(rendered);
      } catch {
        if (!cancelled) {
          setPdfError(t.viewer.pdfLoadError);
          setPdfPageImages([]);
        }
      } finally {
        if (activePdf) {
          void activePdf.destroy().catch(() => {});
          activePdf = null;
        }
        if (activeTask) {
          void activeTask.destroy().catch(() => {});
          activeTask = null;
        }
        if (!cancelled) setPdfLoading(false);
      }
    };

    void loadPages();
    return () => {
      cancelled = true;
      if (activePdf) {
        void activePdf.destroy().catch(() => {});
        activePdf = null;
      }
      if (activeTask) {
        void activeTask.destroy().catch(() => {});
        activeTask = null;
      }
    };
  }, [doc.id, doc.file_exists, doc.page_count, doc.updated_at, doc.ref_number, t.viewer.pdfLoadError]);

  const stagedPagesAvailable = sessions.flatMap((s) => s.pages);

  const handleSaveMetadata = async (e: FormEvent) => {
    e.preventDefault();
    if (!unlockToken) return;
    setSaving(true);
    try {
      const parsedTags = tagsDraft
        .split(/[,،]/)
        .map((s) => s.trim())
        .filter(Boolean);
      await onSaveMetadata({
        document_id: doc.id,
        unlock_token: unlockToken,
        ref_number: refNumber.trim(),
        subject: subject.trim(),
        document_date: documentDate,
        direction,
        sender_entity: senderEntity.trim(),
        recipient_entity: recipientEntity.trim(),
        tags: parsedTags,
        notes: notes.trim(),
      });
      setEditingMeta(false);
    } finally {
      setSaving(false);
    }
  };

  const handleMovePage = async (fromIdx: number, delta: -1 | 1) => {
    if (!unlockToken) return;
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= doc.page_count) return;
    const order = Array.from({ length: doc.page_count }, (_, i) => i);
    const [moved] = order.splice(fromIdx, 1);
    order.splice(toIdx, 0, moved);
    await onReorderPages(doc.id, unlockToken, order);
    setSelectedPageIdx(toIdx);
  };

  const BackIcon = locale === 'ar' ? ArrowRight : ArrowLeft;
  const activeImg = pdfPageImages[selectedPageIdx];

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Contextual Viewer Header */}
      <div className="shrink-0 h-14 px-5 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="pressable h-8 px-3 rounded-[9px] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)] shrink-0"
          >
            <BackIcon className="w-3.5 h-3.5" />
            <span>{t.viewer.backToArchive}</span>
          </button>
          <span className="h-5 w-px bg-[var(--border-subtle)] shrink-0" />
          <span className="text-[13px] font-semibold text-[var(--text-secondary)] tabular-nums-strict shrink-0">
            {doc.ref_number || t.common.none}
          </span>
          <h1 className="text-[15px] font-semibold text-[var(--text-primary)] truncate">
            {doc.subject}
          </h1>
          <DirectionBadge direction={doc.direction} t={t} />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!doc.file_exists}
            onClick={() => onReveal(doc.id)}
            className="pressable h-8 px-3 rounded-[9px] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 disabled:opacity-45"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t.viewer.revealExplorer}</span>
          </button>
          <button
            type="button"
            disabled={!doc.file_exists}
            onClick={() => onPrint(doc.id)}
            className="pressable h-8 px-3 rounded-[9px] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 disabled:opacity-45"
          >
            <Printer className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{t.viewer.printDocument}</span>
          </button>

          {isUnlocked ? (
            <button
              type="button"
              onClick={onLockPin}
              data-testid="pin-lock-btn"
              className="pressable h-8 px-3.5 rounded-full text-[12px] font-semibold flex items-center gap-1.5 border"
              style={{
                backgroundColor: 'var(--status-success-soft)',
                color: 'var(--status-success)',
                borderColor: 'var(--status-success-border)',
              }}
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>{t.viewer.unlockedState}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onRequestUnlock}
              data-testid="pin-unlock-btn"
              className="pressable h-8 px-3.5 rounded-full text-[12px] font-semibold text-white flex items-center gap-1.5"
              style={{ backgroundColor: 'var(--accent-primary)' }}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>{pinConfigured ? t.viewer.unlockToEdit : t.viewer.setupPinFirst}</span>
            </button>
          )}
        </div>
      </div>

      {/* 3-pane viewer body */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Thumbnail Strip (168px start) */}
        <aside className="w-[176px] shrink-0 border-e border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] flex flex-col overflow-hidden">
          <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] text-[12px] font-semibold text-[var(--text-secondary)] tabular-nums-strict">
            {t.viewer.pagesHeading(doc.page_count)}
          </div>
          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5">
            {Array.from({ length: doc.page_count }).map((_, idx) => {
              const selected = idx === selectedPageIdx;
              const thumb = pdfPageImages[idx];
              return (
                <div
                  key={idx}
                  className={`rounded-[10px] overflow-hidden border transition-colors ${
                    selected
                      ? 'border-[var(--accent-primary)] bg-[var(--bg-surface)] shadow-sm'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedPageIdx(idx)}
                    className="w-full p-1.5 block"
                  >
                    <div className="aspect-[3/4] rounded-[6px] bg-[var(--bg-surface-secondary)] overflow-hidden flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={t.viewer.pageLabel(idx + 1)}
                          className="w-full h-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-[var(--text-tertiary)] tabular-nums-strict">
                          {idx + 1}
                        </span>
                      )}
                    </div>
                    <span className="block text-[11px] font-medium text-[var(--text-secondary)] mt-1 tabular-nums-strict">
                      {t.viewer.pageLabel(idx + 1)}
                    </span>
                  </button>

                  {isUnlocked && unlockToken && (
                    <div className="flex items-center justify-between border-t border-[var(--border-hairline)] px-1.5 py-1 bg-[var(--bg-surface-secondary)]">
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => void handleMovePage(idx, -1)}
                          title={t.viewer.moveEarlier}
                          aria-label={t.viewer.moveEarlier}
                          className="pressable p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ChevronUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx >= doc.page_count - 1}
                          onClick={() => void handleMovePage(idx, 1)}
                          title={t.viewer.moveLater}
                          aria-label={t.viewer.moveLater}
                          className="pressable p-1 rounded hover:bg-[var(--bg-hover)] disabled:opacity-30"
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={doc.page_count <= 1}
                        onClick={() => void onDeletePage(doc.id, unlockToken, idx)}
                        title={t.viewer.deletePage}
                        aria-label={`${t.viewer.deletePage} ${idx + 1}`}
                        className="pressable p-1 rounded text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] disabled:opacity-30"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {isUnlocked && unlockToken && (
              <div className="flex flex-col gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => void onAppendFromDisk(doc.id, unlockToken)}
                  className="pressable w-full h-8 rounded-[9px] border border-dashed border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[11px] font-semibold flex items-center justify-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t.viewer.appendFromDisk}</span>
                </button>
                {stagedPagesAvailable.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      void onAppendFromSession(
                        doc.id,
                        unlockToken,
                        stagedPagesAvailable.map((p) => p.page_id)
                      )
                    }
                    className="pressable w-full h-8 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] text-[11px] font-medium flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span className="truncate">
                      {t.viewer.appendFromScanner} ({stagedPagesAvailable.length})
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </aside>

        {/* Main PDF Page Canvas */}
        <main className="flex-1 bg-[var(--bg-canvas-subtle)] flex flex-col min-w-0 overflow-hidden">
          {!doc.file_exists ? (
            <div className="flex-1 flex items-center justify-center p-8">
              <div className="max-w-md rounded-[16px] bg-[var(--bg-surface)] border border-[var(--status-danger-border)] p-8 text-center">
                <AlertTriangle className="w-10 h-10 mx-auto text-[var(--status-danger)] mb-3" />
                <h2 className="text-[16px] font-semibold text-[var(--text-primary)]">
                  {t.viewer.fileMissingTitle}
                </h2>
                <p className="text-[13px] text-[var(--text-secondary)] mt-1.5 leading-6">
                  {t.viewer.fileMissingBody}
                </p>
                <button
                  type="button"
                  onClick={() => onRelink(doc.id)}
                  className="pressable mt-5 h-9 px-4 rounded-[10px] text-[13px] font-semibold text-white inline-flex items-center gap-1.5"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{t.archive.relink}</span>
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-auto p-6 flex justify-center" ref={canvasRef}>
                {pdfLoading ? (
                  <div className="self-center text-[13px] text-[var(--text-tertiary)]">
                    {t.common.loading}
                  </div>
                ) : pdfError ? (
                  <div className="self-center rounded-[12px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 text-center text-[13px] text-[var(--text-secondary)]">
                    {pdfError}
                  </div>
                ) : activeImg ? (
                  <img
                    src={activeImg}
                    alt={t.viewer.pageLabel(selectedPageIdx + 1)}
                    className="rounded-[6px] bg-white self-start transition-transform origin-top"
                    style={{
                      width: `${Math.round(640 * zoom)}px`,
                      maxWidth: zoom <= 1 ? '100%' : 'none',
                      boxShadow: 'var(--shadow-paper)',
                    }}
                  />
                ) : null}
              </div>

              {/* Zoom control bar */}
              <div className="shrink-0 py-2.5 flex items-center justify-center">
                <div className="glass-topbar rounded-full border border-[var(--border-subtle)] px-3 py-1 flex items-center gap-2 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
                    aria-label={t.viewer.zoomOut}
                    className="pressable p-1 rounded-full hover:bg-[var(--bg-subtle)]"
                  >
                    <ZoomOut className="w-3.5 h-3.5" />
                  </button>
                  <span className="text-[12px] font-medium tabular-nums-strict min-w-[44px] text-center">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)))}
                    aria-label={t.viewer.zoomIn}
                    className="pressable p-1 rounded-full hover:bg-[var(--bg-subtle)]"
                  >
                    <ZoomIn className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </main>

        {/* Metadata Inspector & Admin PIN-Guarded Editor Sidebar */}
        <aside className="w-[340px] shrink-0 border-s border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col overflow-y-auto">
          <div className="px-5 py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              {t.metadata.heading}
            </h2>
            {isUnlocked && !editingMeta && (
              <button
                type="button"
                onClick={() => setEditingMeta(true)}
                data-testid="edit-metadata-btn"
                className="pressable h-7 px-2.5 rounded-[8px] bg-[var(--accent-soft)] text-[var(--accent-primary)] text-[12px] font-medium flex items-center gap-1"
              >
                <Edit3 className="w-3 h-3" />
                <span>{t.viewer.editMetadata}</span>
              </button>
            )}
          </div>

          {!isUnlocked && (
            <div className="mx-5 mt-4 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] p-3 flex items-center gap-2.5 text-[12px] text-[var(--text-secondary)]">
              <Lock className="w-4 h-4 shrink-0 text-[var(--text-tertiary)]" />
              <span>{t.viewer.lockedState}</span>
            </div>
          )}

          {editingMeta && isUnlocked ? (
            <form onSubmit={handleSaveMetadata} className="p-5 flex flex-col gap-3">
              <div>
                <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  {t.metadata.direction}
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {DIRECTIONS.map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setDirection(dir)}
                      className={`pressable h-8 rounded-[8px] text-[12px] font-semibold border ${
                        direction === dir
                          ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-primary)]'
                          : 'bg-[var(--bg-surface-secondary)] border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {t.directionsShort[dir]}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  {t.metadata.subject}
                </label>
                <input
                  type="text"
                  required
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] px-3 text-[13px]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    {t.metadata.refNumber}
                  </label>
                  <input
                    type="text"
                    value={refNumber}
                    onChange={(e) => setRefNumber(e.target.value)}
                    className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] px-3 text-[13px] tabular-nums-strict"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                    {t.metadata.date}
                  </label>
                  <input
                    type="date"
                    value={documentDate}
                    onChange={(e) => setDocumentDate(e.target.value)}
                    className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] px-2 text-[13px] tabular-nums-strict"
                  />
                </div>
              </div>
              <EntityAutocomplete
                id="edit-sender"
                label={t.metadata.senderEntity}
                value={senderEntity}
                onChange={setSenderEntity}
                entities={entities}
                placeholder={t.metadata.senderPlaceholder}
              />
              <EntityAutocomplete
                id="edit-recipient"
                label={t.metadata.recipientEntity}
                value={recipientEntity}
                onChange={setRecipientEntity}
                entities={entities}
                placeholder={t.metadata.recipientPlaceholder}
              />
              <div>
                <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  {t.metadata.tags}
                </label>
                <input
                  type="text"
                  value={tagsDraft}
                  onChange={(e) => setTagsDraft(e.target.value)}
                  className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] px-3 text-[13px]"
                />
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
                  {t.metadata.notes}
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-[9px] border border-[var(--border-subtle)] px-3 py-2 text-[13px] resize-none"
                />
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="pressable flex-1 h-9 rounded-[9px] text-[13px] font-semibold text-white flex items-center justify-center gap-1.5"
                  style={{ backgroundColor: 'var(--accent-primary)' }}
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{t.viewer.saveMetadata}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingMeta(false)}
                  className="pressable h-9 px-3 rounded-[9px] border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-secondary)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </form>
          ) : (
            <dl className="p-5 flex flex-col gap-3.5 text-[13px]">
              <div>
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.metadata.refNumber}</dt>
                <dd className="font-semibold text-[var(--text-primary)] tabular-nums-strict mt-0.5">
                  {doc.ref_number || t.common.none}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.metadata.date}</dt>
                <dd className="text-[var(--text-primary)] tabular-nums-strict mt-0.5">{doc.document_date}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.metadata.senderEntity}</dt>
                <dd className="text-[var(--text-primary)] mt-0.5">{doc.sender_entity || t.common.none}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.metadata.recipientEntity}</dt>
                <dd className="text-[var(--text-primary)] mt-0.5">{doc.recipient_entity || t.common.none}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.metadata.tags}</dt>
                <dd className="flex flex-wrap gap-1.5 mt-1">
                  {doc.tags.length === 0 ? (
                    <span className="text-[var(--text-tertiary)]">{t.common.none}</span>
                  ) : (
                    doc.tags.map((tg) => (
                      <span
                        key={tg}
                        className="rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                      >
                        {tg}
                      </span>
                    ))
                  )}
                </dd>
              </div>
              {doc.notes && (
                <div>
                  <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.metadata.notes}</dt>
                  <dd className="text-[var(--text-secondary)] mt-0.5 leading-5">{doc.notes}</dd>
                </div>
              )}
              <div className="pt-2 border-t border-[var(--border-hairline)]">
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.viewer.attributedTo}</dt>
                <dd className="text-[var(--text-primary)] font-medium mt-0.5">
                  {doc.archived_by_scanner_name || t.common.none}
                </dd>
              </div>
              <div>
                <dt className="text-[11px] font-medium text-[var(--text-tertiary)]">{t.viewer.relativePath}</dt>
                <dd className="text-[11px] text-[var(--text-secondary)] break-all mt-0.5 leading-4" dir="ltr">
                  {doc.relative_path}
                </dd>
              </div>
            </dl>
          )}

          {/* Guarded Delete Document action */}
          {isUnlocked && unlockToken && (
            <div className="mt-auto p-5 border-t border-[var(--border-subtle)]">
              {confirmDeleteDoc ? (
                <div
                  className="rounded-[12px] p-3 flex flex-col gap-2.5"
                  style={{
                    backgroundColor: 'var(--status-danger-soft)',
                    border: '1px solid var(--status-danger-border)',
                  }}
                >
                  <p className="text-[12px] font-medium text-[var(--status-danger)] leading-5">
                    {t.viewer.deleteDocumentConfirm}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onDeleteDocument(doc.id, unlockToken)}
                      className="pressable flex-1 h-8 rounded-[8px] text-[12px] font-semibold text-white"
                      style={{ backgroundColor: 'var(--status-danger)' }}
                    >
                      {t.common.confirm}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDoc(false)}
                      className="pressable h-8 px-3 rounded-[8px] bg-white border border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-primary)]"
                    >
                      {t.common.cancel}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteDoc(true)}
                  className="pressable w-full h-9 rounded-[10px] border text-[12px] font-semibold flex items-center justify-center gap-1.5"
                  style={{
                    backgroundColor: 'var(--status-danger-soft)',
                    color: 'var(--status-danger)',
                    borderColor: 'var(--status-danger-border)',
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t.viewer.deleteDocument}</span>
                </button>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
