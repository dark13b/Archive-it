import { useMemo, useState } from 'react';
import {
  Search,
  SlidersHorizontal,
  Download,
  RefreshCw,
  AlertTriangle,
  FolderOpen,
  Printer,
  Link2,
  Trash2,
  FileText,
  X,
} from 'lucide-react';
import type {
  ArchivedDocumentDto,
  Direction,
  DocumentSearchQuery,
  EntityDto,
  TagDto,
  TrustedScannerDto,
} from '../types/domain';
import type { Translations } from '../i18n/strings';
import { DirectionBadge } from './DirectionBadge';

interface ArchiveScreenProps {
  t: Translations;
  archiveRoot: string | null;
  documents: ArchivedDocumentDto[];
  total: number;
  loading: boolean;
  entities: EntityDto[];
  tags: TagDto[];
  scanners: TrustedScannerDto[];
  query: DocumentSearchQuery;
  onQueryChange: (next: DocumentSearchQuery) => void;
  onOpenDocument: (doc: ArchivedDocumentDto) => void;
  onReveal: (docId: number) => Promise<void>;
  onPrint: (docId: number) => Promise<void>;
  onRelink: (docId: number) => Promise<void>;
  onRemoveMissing: (docId: number) => Promise<void>;
  onExportCsv: () => Promise<void>;
  onScanMissing: () => Promise<void>;
  onChooseArchive: () => void;
}

const DIRECTIONS: Direction[] = ['وارد', 'صادر', 'داخلي'];

export function ArchiveScreen({
  t,
  archiveRoot,
  documents,
  total,
  loading,
  entities,
  tags,
  scanners,
  query,
  onQueryChange,
  onOpenDocument,
  onReveal,
  onPrint,
  onRelink,
  onRemoveMissing,
  onExportCsv,
  onScanMissing,
  onChooseArchive,
}: ArchiveScreenProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (query.ref_number) n += 1;
    if (query.subject) n += 1;
    if (query.date_from) n += 1;
    if (query.date_to) n += 1;
    if (query.direction) n += 1;
    if (query.entity) n += 1;
    if (query.tags && query.tags.length > 0) n += 1;
    if (query.scanner_id) n += 1;
    if (query.missing_only) n += 1;
    return n;
  }, [query]);

  const update = (patch: Partial<DocumentSearchQuery>) => {
    onQueryChange({ ...query, ...patch, offset: 0 });
  };

  const clearAll = () => {
    onQueryChange({ text: '', limit: 100, offset: 0 });
  };

  if (!archiveRoot) {
    return (
      <main className="flex-1 flex items-center justify-center p-8">
        <div className="max-w-md w-full rounded-[18px] bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-8 text-center">
          <FolderOpen className="w-10 h-10 mx-auto text-[var(--accent-primary)] mb-3" />
          <h1 className="text-[20px] font-semibold text-[var(--text-primary)]">{t.archive.title}</h1>
          <p className="text-[14px] text-[var(--text-secondary)] mt-2 leading-6">
            {t.archive.noArchiveBody}
          </p>
          <button
            type="button"
            onClick={onChooseArchive}
            className="pressable mt-5 h-10 px-5 rounded-[10px] text-[13px] font-semibold text-white"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            {t.archiveBar.chooseArchive}
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 overflow-y-auto px-6 py-5 max-w-[1440px] w-full mx-auto">
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <div className="flex items-baseline gap-3">
          <h1 className="text-[24px] font-semibold text-[var(--text-primary)] leading-[34px]">
            {t.archive.title}
          </h1>
          <span className="text-[13px] font-medium text-[var(--text-tertiary)] tabular-nums-strict">
            {t.archive.docCount(total)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onScanMissing}
            className="pressable h-9 px-3.5 rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)] flex items-center gap-1.5 text-[13px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t.archive.scanMissing}</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            className="pressable h-9 px-4 rounded-[10px] text-[13px] font-semibold text-white flex items-center gap-1.5"
            style={{ backgroundColor: 'var(--accent-primary)' }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.archive.exportCsv}</span>
          </button>
        </div>
      </div>

      {/* Search + Quick Direction pills + Filter toggle */}
      <div className="flex flex-wrap items-center gap-2.5 mb-3">
        <div className="relative flex-1 min-w-[260px]">
          <Search className="w-4 h-4 text-[var(--text-tertiary)] absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
          <input
            type="search"
            value={query.text ?? ''}
            onChange={(e) => update({ text: e.target.value || null })}
            placeholder={t.archive.searchPlaceholder}
            className="w-full h-10 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] ps-9 pe-3 text-[13px] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:border-[var(--accent-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent-focus-ring)]"
          />
        </div>

        {/* Direction segmented pills */}
        <div className="flex items-center gap-1 rounded-[11px] bg-[var(--bg-subtle)] p-1">
          <button
            type="button"
            onClick={() => update({ direction: null })}
            className={`pressable h-8 px-3 rounded-[8px] text-[12px] font-medium ${
              !query.direction
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {t.archive.allDirections}
          </button>
          {DIRECTIONS.map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => update({ direction: query.direction === dir ? null : dir })}
              className={`pressable h-8 px-3 rounded-[8px] text-[12px] font-medium ${
                query.direction === dir
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {t.directionsShort[dir]}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          className={`pressable h-10 px-3.5 rounded-[12px] border flex items-center gap-2 text-[13px] font-medium ${
            filtersOpen || activeFilterCount > 0
              ? 'border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>{t.archive.filters}</span>
          {activeFilterCount > 0 && (
            <span className="tabular-nums-strict inline-flex items-center justify-center min-w-[20px] h-5 rounded-full bg-[var(--accent-primary)] text-white text-[11px] font-semibold px-1">
              {activeFilterCount}
            </span>
          )}
        </button>

        {(activeFilterCount > 0 || query.text) && (
          <button
            type="button"
            onClick={clearAll}
            className="pressable h-10 px-3 rounded-[12px] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" />
            <span>{t.archive.clearFilters}</span>
          </button>
        )}
      </div>

      {/* Expandable multi-criteria filter panel */}
      {filtersOpen && (
        <section className="mb-4 rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label htmlFor="flt-ref" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.refFilter}
            </label>
            <input
              id="flt-ref"
              type="text"
              value={query.ref_number ?? ''}
              onChange={(e) => update({ ref_number: e.target.value || null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="flt-subj" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.subjectFilter}
            </label>
            <input
              id="flt-subj"
              type="text"
              value={query.subject ?? ''}
              onChange={(e) => update({ subject: e.target.value || null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="flt-from" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.dateFrom}
            </label>
            <input
              id="flt-from"
              type="date"
              value={query.date_from ?? ''}
              onChange={(e) => update({ date_from: e.target.value || null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] tabular-nums-strict focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="flt-to" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.dateTo}
            </label>
            <input
              id="flt-to"
              type="date"
              value={query.date_to ?? ''}
              onChange={(e) => update({ date_to: e.target.value || null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] tabular-nums-strict focus:border-[var(--accent-primary)] focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="flt-entity" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.entityFilter}
            </label>
            <select
              id="flt-entity"
              value={query.entity ?? ''}
              onChange={(e) => update({ entity: e.target.value || null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
            >
              <option value="">{t.archive.allEntities}</option>
              {entities.map((ent) => (
                <option key={ent.id} value={ent.name}>
                  {ent.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="flt-tag" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.tagFilter}
            </label>
            <select
              id="flt-tag"
              value={query.tags?.[0] ?? ''}
              onChange={(e) => update({ tags: e.target.value ? [e.target.value] : null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
            >
              <option value="">{t.archive.allTags}</option>
              {tags.map((tg) => (
                <option key={tg.id} value={tg.name}>
                  {tg.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="flt-scanner" className="block text-[12px] font-medium text-[var(--text-secondary)] mb-1">
              {t.archive.scannerFilter}
            </label>
            <select
              id="flt-scanner"
              value={query.scanner_id ?? ''}
              onChange={(e) => update({ scanner_id: e.target.value || null })}
              className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 text-[13px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
            >
              <option value="">{t.archive.allScanners}</option>
              {scanners.map((sc) => (
                <option key={sc.scanner_id} value={sc.scanner_id}>
                  {sc.scanner_name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-end">
            <label className="w-full h-9 rounded-[9px] border border-[var(--border-subtle)] bg-[var(--bg-surface-secondary)] px-3 flex items-center gap-2 text-[13px] text-[var(--text-primary)] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(query.missing_only)}
                onChange={(e) => update({ missing_only: e.target.checked || null })}
                className="rounded accent-[var(--accent-primary)]"
              />
              <span>{t.archive.missingOnly}</span>
            </label>
          </div>
        </section>
      )}

      {/* Clean hairline ledger table (no zebra striping, generous whitespace) */}
      <div className="rounded-[14px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
        {loading ? (
          <div className="py-16 text-center text-[13px] text-[var(--text-tertiary)]">
            {t.common.loading}
          </div>
        ) : documents.length === 0 ? (
          <div className="py-16 px-6 text-center">
            <FileText className="w-9 h-9 mx-auto text-[var(--text-disabled)] mb-2.5" />
            <h2 className="text-[15px] font-semibold text-[var(--text-primary)]">
              {t.archive.emptyTitle}
            </h2>
            <p className="text-[13px] text-[var(--text-secondary)] mt-1">{t.archive.emptyBody}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-start">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[12px] font-medium text-[var(--text-tertiary)]">
                  <th className="py-3 px-4 text-start font-medium whitespace-nowrap">
                    {t.archive.columns.refNumber}
                  </th>
                  <th className="py-3 px-4 text-start font-medium">{t.archive.columns.subject}</th>
                  <th className="py-3 px-3 text-start font-medium whitespace-nowrap">
                    {t.archive.columns.direction}
                  </th>
                  <th className="py-3 px-3 text-start font-medium whitespace-nowrap">
                    {t.archive.columns.date}
                  </th>
                  <th className="py-3 px-3 text-start font-medium">{t.archive.columns.entities}</th>
                  <th className="py-3 px-3 text-start font-medium whitespace-nowrap">
                    {t.archive.columns.scanner}
                  </th>
                  <th className="py-3 px-3 text-end font-medium whitespace-nowrap">
                    {t.archive.columns.pages}
                  </th>
                  <th className="py-3 px-4 text-end font-medium whitespace-nowrap">
                    {t.archive.columns.actions}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {documents.map((doc) => (
                  <tr
                    key={doc.id}
                    className="group hover:bg-[var(--bg-surface-secondary)] transition-colors"
                  >
                    <td className="py-3.5 px-4 text-[13px] font-semibold text-[var(--text-primary)] tabular-nums-strict whitespace-nowrap">
                      {doc.ref_number || t.common.none}
                    </td>
                    <td className="py-3.5 px-4 max-w-[340px]">
                      <button
                        type="button"
                        onClick={() => onOpenDocument(doc)}
                        className="text-start text-[14px] font-medium text-[var(--text-primary)] hover:text-[var(--accent-primary)] leading-5 line-clamp-1"
                      >
                        {doc.subject}
                      </button>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        {!doc.file_exists && (
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                            style={{
                              backgroundColor: 'var(--status-danger-soft)',
                              color: 'var(--status-danger)',
                              border: '1px solid var(--status-danger-border)',
                            }}
                          >
                            <AlertTriangle className="w-3 h-3" />
                            <span>{t.archive.missingBadge}</span>
                          </span>
                        )}
                        {doc.tags.slice(0, 3).map((tag) => (
                          <span
                            key={tag}
                            className="inline-flex items-center rounded-full bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <DirectionBadge direction={doc.direction} t={t} />
                    </td>
                    <td className="py-3.5 px-3 text-[13px] text-[var(--text-secondary)] tabular-nums-strict whitespace-nowrap">
                      {doc.document_date}
                    </td>
                    <td className="py-3.5 px-3 text-[12px] text-[var(--text-secondary)] max-w-[210px]">
                      <div className="truncate">{doc.sender_entity || t.common.none}</div>
                      {doc.recipient_entity && (
                        <div className="truncate text-[var(--text-tertiary)] mt-0.5">
                          {doc.recipient_entity}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-[12px] text-[var(--text-secondary)] whitespace-nowrap">
                      {doc.archived_by_scanner_name || t.common.none}
                    </td>
                    <td className="py-3.5 px-3 text-[13px] text-[var(--text-secondary)] tabular-nums-strict text-end whitespace-nowrap">
                      {t.common.pagesUnit(doc.page_count)}
                    </td>
                    <td className="py-3.5 px-4 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {!doc.file_exists ? (
                          <>
                            <button
                              type="button"
                              onClick={() => onRelink(doc.id)}
                              title={t.archive.relink}
                              className="pressable h-7 px-2.5 rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] font-medium text-[var(--accent-primary)] hover:border-[var(--accent-border)] inline-flex items-center gap-1"
                            >
                              <Link2 className="w-3 h-3" />
                              <span>{t.archive.relink}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveMissing(doc.id)}
                              title={t.archive.removeEntry}
                              className="pressable h-7 w-7 rounded-[8px] text-[var(--status-danger)] hover:bg-[var(--status-danger-soft)] inline-flex items-center justify-center"
                              aria-label={t.archive.removeEntry}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenDocument(doc)}
                              className="pressable h-7 px-2.5 rounded-[8px] bg-[var(--bg-subtle)] hover:bg-[var(--bg-hover)] text-[12px] font-medium text-[var(--text-primary)]"
                            >
                              {t.archive.open}
                            </button>
                            <button
                              type="button"
                              onClick={() => onReveal(doc.id)}
                              title={t.archive.reveal}
                              aria-label={t.archive.reveal}
                              className="pressable h-7 w-7 rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] inline-flex items-center justify-center"
                            >
                              <FolderOpen className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onPrint(doc.id)}
                              title={t.archive.print}
                              aria-label={t.archive.print}
                              className="pressable h-7 w-7 rounded-[8px] text-[var(--text-tertiary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] inline-flex items-center justify-center"
                            >
                              <Printer className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Portable Archive footer note */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-tertiary)] px-1">
        <span>{t.archive.portableFooter}</span>
        <span className="truncate max-w-md" dir="ltr">
          {archiveRoot}
        </span>
      </div>
    </main>
  );
}
