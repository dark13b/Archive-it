import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AdbStatusDto,
  AdminPinStatusDto,
  AppendDocumentPagesRequest,
  ArchiveDocumentRequest,
  ArchivedDocumentDto,
  ArchiveInfoDto,
  ArchiveUpdatedEvent,
  BinaryPayloadDto,
  CsvExportResultDto,
  DeleteDocumentPagesRequest,
  DocumentSearchQuery,
  DocumentSearchResultDto,
  EntityDto,
  IpcError,
  Locale,
  MissingFileReportDto,
  PageReceivedEvent,
  QrPairingPayload,
  RemoteCaptureAckEvent,
  RemoteCaptureResultDto,
  ReorderDocumentPagesRequest,
  Rotation,
  ScanSessionDto,
  SessionMode,
  StationStateDto,
  TagDto,
  TrustedScannerDto,
  UpdateDocumentMetadataRequest,
} from '../types/domain';
import { createInitialMockStore, type MockStore } from './mockData';
import { buildArchivePathPreview } from './sanitize';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export function formatIpcError(err: unknown): string {
  if (err && typeof err === 'object') {
    const maybe = err as Partial<IpcError>;
    if (typeof maybe.message === 'string' && maybe.message.length > 0) {
      return maybe.message;
    }
  }
  if (err instanceof Error) return err.message;
  return String(err);
}

function makeIpcError(code: IpcError['code'], message: string): IpcError {
  return { code, message };
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

type MockListener<T> = (payload: T) => void;
const mockListeners = new Map<string, Set<MockListener<unknown>>>();
let mockStore: MockStore = createInitialMockStore();

export function resetMockStore(overrides?: Partial<MockStore>): void {
  mockStore = { ...createInitialMockStore(), ...overrides };
  mockListeners.clear();
}

export function getMockStore(): MockStore {
  return mockStore;
}

function emitMock<T>(eventName: string, payload: T): void {
  const set = mockListeners.get(eventName);
  if (!set) return;
  for (const fn of set) {
    fn(payload);
  }
}

function assertUnlocked(token: string): void {
  if (!mockStore.pin) {
    throw makeIpcError('PIN_NOT_CONFIGURED', 'Admin PIN is not configured.');
  }
  if (!mockStore.unlockToken || token !== mockStore.unlockToken) {
    throw makeIpcError('PIN_LOCKED', 'Admin PIN unlock required.');
  }
}

function computeArchiveInfo(): ArchiveInfoDto {
  const missing = mockStore.documents.filter((d) => !d.file_exists).length;
  return {
    archive_root: mockStore.station.archive_root,
    db_exists: Boolean(mockStore.station.archive_root),
    document_count: mockStore.documents.length,
    missing_file_count: missing,
  };
}

function syncApprovedCount(): void {
  mockStore.station.approved_count = mockStore.scanners.filter((s) => s.status === 'approved').length;
}

function syncSessionPageCounts(): void {
  for (const scanner of mockStore.scanners) {
    const sess = mockStore.sessions.find((s) => s.scanner_id === scanner.scanner_id);
    scanner.page_count_in_session = sess ? sess.pages.length : 0;
  }
}

function normalizeRotation(current: Rotation, delta: number): Rotation {
  const next = (((current + delta) % 360) + 360) % 360;
  return (next === 90 || next === 180 || next === 270 ? next : 0) as Rotation;
}

function randomToken(prefix: string): string {
  const rand = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  return `${prefix}_${rand.slice(0, 20)}`;
}

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>(cmd, args);
  }

  switch (cmd) {
    case 'get_station_state':
      syncApprovedCount();
      return clone(mockStore.station) as T;

    case 'get_qr_pairing_payload':
      return clone(mockStore.qr) as T;

    case 'regenerate_pairing_token':
      mockStore.qr.pairing_token = randomToken('archive_it_tok');
      return clone(mockStore.qr) as T;

    case 'set_station_name': {
      const name = String(args.name ?? '').trim();
      if (!name || name.length > 80) {
        throw makeIpcError('INVALID_INPUT', 'Station name must be 1–80 characters.');
      }
      mockStore.station.station_name = name;
      mockStore.qr.station_name = name;
      emitMock('station:status_changed', clone(mockStore.station));
      return clone(mockStore.station) as T;
    }

    case 'set_session_mode': {
      const mode = args.mode as SessionMode;
      mockStore.station.session_mode = mode;
      emitMock('station:status_changed', clone(mockStore.station));
      return clone(mockStore.station) as T;
    }

    case 'trigger_adb_reverse': {
      mockStore.station.adb.reverse_active = mockStore.station.adb.connected_devices.length > 0;
      emitMock('station:status_changed', clone(mockStore.station));
      return clone(mockStore.station.adb) as T;
    }

    case 'list_scanners':
      syncSessionPageCounts();
      return clone(mockStore.scanners) as T;

    case 'approve_scanner': {
      const scannerId = String(args.scannerId);
      const scanner = mockStore.scanners.find((s) => s.scanner_id === scannerId);
      if (!scanner) throw makeIpcError('NOT_FOUND', 'Scanner not found.');
      if (scanner.status !== 'approved') {
        const approvedCount = mockStore.scanners.filter((s) => s.status === 'approved').length;
        if (approvedCount >= mockStore.station.max_scanners) {
          throw makeIpcError('CAPACITY_FULL', 'Maximum of 4 Trusted Scanners already approved.');
        }
      }
      scanner.status = 'approved';
      scanner.approved_at = new Date().toISOString();
      syncApprovedCount();
      if (!mockStore.sessions.some((s) => s.session_id === `scanner:${scanner.scanner_id}`)) {
        mockStore.sessions.push({
          session_id: `scanner:${scanner.scanner_id}`,
          mode: 'individual',
          scanner_id: scanner.scanner_id,
          scanner_name: scanner.scanner_name,
          pages: [],
          updated_at: new Date().toISOString(),
        });
      }
      emitMock('scanner:updated', clone(scanner));
      emitMock('station:status_changed', clone(mockStore.station));
      return clone(scanner) as T;
    }

    case 'kick_scanner': {
      const scannerId = String(args.scannerId);
      const scanner = mockStore.scanners.find((s) => s.scanner_id === scannerId);
      if (!scanner) throw makeIpcError('NOT_FOUND', 'Scanner not found.');
      scanner.status = 'kicked';
      scanner.online = false;
      syncApprovedCount();
      emitMock('scanner:updated', clone(scanner));
      emitMock('station:status_changed', clone(mockStore.station));
      return clone(scanner) as T;
    }

    case 'remove_scanner': {
      const scannerId = String(args.scannerId);
      mockStore.scanners = mockStore.scanners.filter((s) => s.scanner_id !== scannerId);
      syncApprovedCount();
      emitMock('scanner:removed', { scanner_id: scannerId });
      emitMock('station:status_changed', clone(mockStore.station));
      return null as T;
    }

    case 'rename_scanner': {
      const scannerId = String(args.scannerId);
      const name = String(args.name ?? '').trim();
      const scanner = mockStore.scanners.find((s) => s.scanner_id === scannerId);
      if (!scanner) throw makeIpcError('NOT_FOUND', 'Scanner not found.');
      scanner.scanner_name = name;
      emitMock('scanner:updated', clone(scanner));
      return clone(scanner) as T;
    }

    case 'trigger_remote_capture': {
      const scannerId = String(args.scannerId);
      const scanner = mockStore.scanners.find((s) => s.scanner_id === scannerId);
      if (!scanner || !scanner.online) {
        throw makeIpcError('SCANNER_OFFLINE', 'Scanner is offline.');
      }
      const sessionId =
        (args.sessionId as string | null | undefined) ??
        (mockStore.station.session_mode === 'shared' ? 'shared' : `scanner:${scannerId}`);
      const res: RemoteCaptureResultDto = {
        request_id: randomToken('req'),
        scanner_id: scannerId,
        session_id: sessionId,
        dispatched: true,
      };
      return res as T;
    }

    case 'list_scan_sessions':
      return clone(mockStore.sessions) as T;

    case 'get_scan_session': {
      const sessionId = String(args.sessionId);
      const session = mockStore.sessions.find((s) => s.session_id === sessionId);
      if (!session) throw makeIpcError('NOT_FOUND', 'Scan Session not found.');
      return clone(session) as T;
    }

    case 'get_staged_page_data': {
      const pageId = String(args.pageId);
      const payload = mockStore.pageBytes[pageId];
      if (!payload) throw makeIpcError('NOT_FOUND', 'Page data not found.');
      return clone(payload) as T;
    }

    case 'rotate_session_page': {
      const sessionId = String(args.sessionId);
      const pageId = String(args.pageId);
      const rotationDelta = Number(args.rotationDelta);
      const session = mockStore.sessions.find((s) => s.session_id === sessionId);
      if (!session) throw makeIpcError('NOT_FOUND', 'Scan Session not found.');
      const page = session.pages.find((p) => p.page_id === pageId);
      if (!page) throw makeIpcError('NOT_FOUND', 'Page not found.');
      page.rotation = normalizeRotation(page.rotation, rotationDelta);
      session.updated_at = new Date().toISOString();
      emitMock('scan_session:updated', clone(session));
      return clone(session) as T;
    }

    case 'delete_session_page': {
      const sessionId = String(args.sessionId);
      const pageId = String(args.pageId);
      const session = mockStore.sessions.find((s) => s.session_id === sessionId);
      if (!session) throw makeIpcError('NOT_FOUND', 'Scan Session not found.');
      session.pages = session.pages
        .filter((p) => p.page_id !== pageId)
        .map((p, idx) => ({ ...p, sequence: idx + 1 }));
      delete mockStore.pageBytes[pageId];
      session.updated_at = new Date().toISOString();
      syncSessionPageCounts();
      emitMock('scan_session:updated', clone(session));
      return clone(session) as T;
    }

    case 'reorder_session_pages': {
      const sessionId = String(args.sessionId);
      const orderedPageIds = (args.orderedPageIds as string[]) ?? [];
      const session = mockStore.sessions.find((s) => s.session_id === sessionId);
      if (!session) throw makeIpcError('NOT_FOUND', 'Scan Session not found.');
      if (orderedPageIds.length !== session.pages.length) {
        throw makeIpcError('INVALID_INPUT', 'Reorder list must match session pages.');
      }
      const byId = new Map(session.pages.map((p) => [p.page_id, p]));
      const nextPages = orderedPageIds.map((id, idx) => {
        const found = byId.get(id);
        if (!found) throw makeIpcError('INVALID_INPUT', 'Unknown page_id in reorder list.');
        return { ...found, sequence: idx + 1 };
      });
      session.pages = nextPages;
      session.updated_at = new Date().toISOString();
      emitMock('scan_session:updated', clone(session));
      return clone(session) as T;
    }

    case 'clear_scan_session': {
      const sessionId = String(args.sessionId);
      const session = mockStore.sessions.find((s) => s.session_id === sessionId);
      if (!session) throw makeIpcError('NOT_FOUND', 'Scan Session not found.');
      for (const p of session.pages) {
        delete mockStore.pageBytes[p.page_id];
      }
      session.pages = [];
      session.updated_at = new Date().toISOString();
      syncSessionPageCounts();
      emitMock('scan_session:updated', clone(session));
      return clone(session) as T;
    }

    case 'get_archive_info':
      return computeArchiveInfo() as T;

    case 'set_archive_root': {
      const path = String(args.path ?? '').trim();
      if (!path) throw makeIpcError('INVALID_INPUT', 'Archive path cannot be empty.');
      mockStore.station.archive_root = path;
      emitMock('station:status_changed', clone(mockStore.station));
      return computeArchiveInfo() as T;
    }

    case 'archive_scan_session': {
      const req = args.request as ArchiveDocumentRequest;
      if (!mockStore.station.archive_root) {
        throw makeIpcError('ARCHIVE_NOT_SET', 'Archive root is not configured.');
      }
      const session = mockStore.sessions.find((s) => s.session_id === req.session_id);
      if (!session || session.pages.length === 0) {
        throw makeIpcError('INVALID_INPUT', 'Scan Session has no Pages to archive.');
      }
      const rel = buildArchivePathPreview(
        req.ref_number,
        req.subject,
        req.document_date,
        req.direction
      );
      const firstPage = session.pages[0];
      const scannerId = req.archived_by_scanner_id ?? session.scanner_id ?? firstPage.scanner_id;
      const scannerName =
        mockStore.scanners.find((s) => s.scanner_id === scannerId)?.scanner_name ??
        firstPage.scanner_name;
      const now = new Date().toISOString();
      const doc: ArchivedDocumentDto = {
        id: mockStore.nextDocId++,
        ref_number: req.ref_number,
        subject: req.subject,
        document_date: req.document_date,
        direction: req.direction,
        sender_entity: req.sender_entity,
        recipient_entity: req.recipient_entity,
        tags: [...req.tags],
        notes: req.notes,
        relative_path: rel,
        file_exists: true,
        page_count: session.pages.length,
        archived_by_scanner_id: scannerId,
        archived_by_scanner_name: scannerName,
        created_at: now,
        updated_at: now,
      };
      mockStore.documents.unshift(doc);
      // Update autocomplete Entities & Tags
      for (const entityName of [req.sender_entity, req.recipient_entity]) {
        const clean = entityName.trim();
        if (!clean) continue;
        const existing = mockStore.entities.find((e) => e.name === clean);
        if (existing) existing.usage_count += 1;
        else mockStore.entities.push({ id: Date.now() + Math.random(), name: clean, usage_count: 1 });
      }
      for (const tagName of req.tags) {
        const clean = tagName.trim();
        if (!clean) continue;
        const existing = mockStore.tags.find((t) => t.name === clean);
        if (existing) existing.usage_count += 1;
        else mockStore.tags.push({ id: Date.now() + Math.random(), name: clean, usage_count: 1 });
      }
      for (const p of session.pages) delete mockStore.pageBytes[p.page_id];
      session.pages = [];
      session.updated_at = now;
      syncSessionPageCounts();
      emitMock('scan_session:updated', clone(session));
      emitMock('archive:updated', { document_id: doc.id, action: 'created' });
      return clone(doc) as T;
    }

    case 'search_documents': {
      const q = (args.query as DocumentSearchQuery) ?? {};
      const text = (q.text ?? '').trim().toLowerCase();
      const refQ = (q.ref_number ?? '').trim().toLowerCase();
      const subjQ = (q.subject ?? '').trim().toLowerCase();
      const entityQ = (q.entity ?? '').trim().toLowerCase();
      const filtered = mockStore.documents.filter((doc) => {
        if (text) {
          const hay = [
            doc.ref_number,
            doc.subject,
            doc.sender_entity,
            doc.recipient_entity,
            doc.notes,
            ...doc.tags,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(text)) return false;
        }
        if (refQ && !doc.ref_number.toLowerCase().includes(refQ)) return false;
        if (subjQ && !doc.subject.toLowerCase().includes(subjQ)) return false;
        if (q.date_from && doc.document_date < q.date_from) return false;
        if (q.date_to && doc.document_date > q.date_to) return false;
        if (q.direction && doc.direction !== q.direction) return false;
        if (
          entityQ &&
          !doc.sender_entity.toLowerCase().includes(entityQ) &&
          !doc.recipient_entity.toLowerCase().includes(entityQ)
        ) {
          return false;
        }
        if (q.tags && q.tags.length > 0 && !q.tags.every((t) => doc.tags.includes(t))) {
          return false;
        }
        if (q.scanner_id && doc.archived_by_scanner_id !== q.scanner_id) return false;
        if (q.missing_only && doc.file_exists) return false;
        return true;
      });
      const offset = q.offset ?? 0;
      const limit = q.limit ?? 100;
      const result: DocumentSearchResultDto = {
        documents: clone(filtered.slice(offset, offset + limit)),
        total: filtered.length,
      };
      return result as T;
    }

    case 'list_entities': {
      const query = String(args.query ?? '').trim().toLowerCase();
      const limit = Number(args.limit ?? 50);
      const list = mockStore.entities
        .filter((e) => !query || e.name.toLowerCase().includes(query))
        .sort((a, b) => b.usage_count - a.usage_count)
        .slice(0, limit);
      return clone(list) as T;
    }

    case 'list_tags':
      return clone([...mockStore.tags].sort((a, b) => b.usage_count - a.usage_count)) as T;

    case 'get_document': {
      const docId = Number(args.documentId);
      const doc = mockStore.documents.find((d) => d.id === docId);
      if (!doc) throw makeIpcError('NOT_FOUND', 'Document not found.');
      return clone(doc) as T;
    }

    case 'get_document_pdf_bytes':
      // In mock/browser preview, return an error-free empty signal so viewer renders simulated pages gracefully
      throw makeIpcError('PDF_ERROR', 'PREVIEW_MODE');

    case 'scan_missing_files': {
      const missing = mockStore.documents.filter((d) => !d.file_exists);
      const report: MissingFileReportDto = {
        scanned_count: mockStore.documents.length,
        missing_documents: clone(missing),
      };
      if (missing.length > 0) emitMock('archive:missing_files_detected', report);
      return report as T;
    }

    case 'relink_document_file': {
      const docId = Number(args.documentId);
      const doc = mockStore.documents.find((d) => d.id === docId);
      if (!doc) throw makeIpcError('NOT_FOUND', 'Document not found.');
      doc.file_exists = true;
      doc.updated_at = new Date().toISOString();
      emitMock('archive:updated', { document_id: doc.id, action: 'relinked' });
      return clone(doc) as T;
    }

    case 'remove_missing_document': {
      const docId = Number(args.documentId);
      mockStore.documents = mockStore.documents.filter((d) => d.id !== docId);
      emitMock('archive:updated', { document_id: docId, action: 'removed' });
      return null as T;
    }

    case 'reveal_in_explorer':
    case 'print_document':
      return null as T;

    case 'export_archive_csv': {
      const outputPath = String(args.outputPath ?? 'archive.csv');
      const result: CsvExportResultDto = {
        output_path: outputPath,
        row_count: mockStore.documents.length,
        byte_size: 1024,
      };
      return result as T;
    }

    case 'get_admin_pin_status': {
      const status: AdminPinStatusDto = {
        is_configured: Boolean(mockStore.pin),
        is_unlocked: Boolean(mockStore.unlockToken),
        unlock_token: null,
        unlocked_until: mockStore.unlockedUntil,
      };
      return status as T;
    }

    case 'setup_admin_pin': {
      const pin = String(args.pin ?? '');
      if (mockStore.pin) throw makeIpcError('INVALID_INPUT', 'Admin PIN already configured.');
      if (!/^\d{4,12}$/.test(pin)) {
        throw makeIpcError('INVALID_INPUT', 'Admin PIN must be 4–12 digits.');
      }
      mockStore.pin = pin;
      mockStore.unlockToken = randomToken('pin_tok');
      mockStore.unlockedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
      mockStore.station.admin_pin_configured = true;
      mockStore.station.admin_pin_unlocked = true;
      const status: AdminPinStatusDto = {
        is_configured: true,
        is_unlocked: true,
        unlock_token: mockStore.unlockToken,
        unlocked_until: mockStore.unlockedUntil,
      };
      emitMock('admin_pin:status_changed', { ...status, unlock_token: null });
      return status as T;
    }

    case 'unlock_admin_pin': {
      const pin = String(args.pin ?? '');
      if (!mockStore.pin) throw makeIpcError('PIN_NOT_CONFIGURED', 'Admin PIN not configured.');
      if (pin !== mockStore.pin) throw makeIpcError('PIN_INVALID', 'Invalid Admin PIN.');
      mockStore.unlockToken = randomToken('pin_tok');
      mockStore.unlockedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
      mockStore.station.admin_pin_unlocked = true;
      const status: AdminPinStatusDto = {
        is_configured: true,
        is_unlocked: true,
        unlock_token: mockStore.unlockToken,
        unlocked_until: mockStore.unlockedUntil,
      };
      emitMock('admin_pin:status_changed', { ...status, unlock_token: null });
      return status as T;
    }

    case 'lock_admin_pin': {
      mockStore.unlockToken = null;
      mockStore.unlockedUntil = null;
      mockStore.station.admin_pin_unlocked = false;
      const status: AdminPinStatusDto = {
        is_configured: Boolean(mockStore.pin),
        is_unlocked: false,
        unlock_token: null,
        unlocked_until: null,
      };
      emitMock('admin_pin:status_changed', status);
      return status as T;
    }

    case 'change_admin_pin': {
      const currentPin = String(args.currentPin ?? '');
      const newPin = String(args.newPin ?? '');
      if (currentPin !== mockStore.pin) throw makeIpcError('PIN_INVALID', 'Invalid current Admin PIN.');
      if (!/^\d{4,12}$/.test(newPin)) {
        throw makeIpcError('INVALID_INPUT', 'Admin PIN must be 4–12 digits.');
      }
      mockStore.pin = newPin;
      mockStore.unlockToken = randomToken('pin_tok');
      mockStore.unlockedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
      const status: AdminPinStatusDto = {
        is_configured: true,
        is_unlocked: true,
        unlock_token: mockStore.unlockToken,
        unlocked_until: mockStore.unlockedUntil,
      };
      return status as T;
    }

    case 'update_document_metadata': {
      const req = args.request as UpdateDocumentMetadataRequest;
      assertUnlocked(req.unlock_token);
      const doc = mockStore.documents.find((d) => d.id === req.document_id);
      if (!doc) throw makeIpcError('NOT_FOUND', 'Document not found.');
      doc.ref_number = req.ref_number;
      doc.subject = req.subject;
      doc.document_date = req.document_date;
      doc.direction = req.direction;
      doc.sender_entity = req.sender_entity;
      doc.recipient_entity = req.recipient_entity;
      doc.tags = [...req.tags];
      doc.notes = req.notes;
      if (req.move_file_if_renamed !== false) {
        doc.relative_path = buildArchivePathPreview(
          req.ref_number,
          req.subject,
          req.document_date,
          req.direction
        );
      }
      doc.updated_at = new Date().toISOString();
      emitMock('archive:updated', { document_id: doc.id, action: 'updated' });
      return clone(doc) as T;
    }

    case 'edit_document_pages_append': {
      const req = args.request as AppendDocumentPagesRequest;
      assertUnlocked(req.unlock_token);
      const doc = mockStore.documents.find((d) => d.id === req.document_id);
      if (!doc) throw makeIpcError('NOT_FOUND', 'Document not found.');
      const added =
        (req.source_session_page_ids?.length ?? 0) + (req.source_file_paths?.length ?? 0);
      doc.page_count += Math.max(1, added);
      doc.updated_at = new Date().toISOString();
      emitMock('archive:updated', { document_id: doc.id, action: 'updated' });
      return clone(doc) as T;
    }

    case 'edit_document_pages_delete': {
      const req = args.request as DeleteDocumentPagesRequest;
      assertUnlocked(req.unlock_token);
      const doc = mockStore.documents.find((d) => d.id === req.document_id);
      if (!doc) throw makeIpcError('NOT_FOUND', 'Document not found.');
      if (doc.page_count - req.page_indices.length < 1) {
        throw makeIpcError('INVALID_INPUT', 'Document must retain at least 1 Page.');
      }
      doc.page_count -= req.page_indices.length;
      doc.updated_at = new Date().toISOString();
      emitMock('archive:updated', { document_id: doc.id, action: 'updated' });
      return clone(doc) as T;
    }

    case 'edit_document_pages_reorder': {
      const req = args.request as ReorderDocumentPagesRequest;
      assertUnlocked(req.unlock_token);
      const doc = mockStore.documents.find((d) => d.id === req.document_id);
      if (!doc) throw makeIpcError('NOT_FOUND', 'Document not found.');
      if (req.ordered_page_indices.length !== doc.page_count) {
        throw makeIpcError('INVALID_INPUT', 'Order must contain every Page index.');
      }
      doc.updated_at = new Date().toISOString();
      emitMock('archive:updated', { document_id: doc.id, action: 'updated' });
      return clone(doc) as T;
    }

    case 'delete_document': {
      const documentId = Number(args.documentId);
      const unlockToken = String(args.unlockToken ?? '');
      assertUnlocked(unlockToken);
      mockStore.documents = mockStore.documents.filter((d) => d.id !== documentId);
      emitMock('archive:updated', { document_id: documentId, action: 'deleted' });
      return null as T;
    }

    default:
      throw makeIpcError('INVALID_INPUT', `Unknown command: ${cmd}`);
  }
}

export async function subscribe<T>(
  eventName: string,
  handler: (payload: T) => void
): Promise<UnlistenFn> {
  if (isTauriRuntime()) {
    return listen<T>(eventName, (event) => handler(event.payload));
  }
  let set = mockListeners.get(eventName);
  if (!set) {
    set = new Set();
    mockListeners.set(eventName, set);
  }
  const wrapped = handler as MockListener<unknown>;
  set.add(wrapped);
  return () => {
    set?.delete(wrapped);
  };
}

/**
 * Strongly typed Tauri v2 IPC client matching protocol/tauri-ipc.md verbatim.
 */
export const ipc = {
  // Station & Pairing
  getStationState: () => call<StationStateDto>('get_station_state'),
  getQrPairingPayload: () => call<QrPairingPayload>('get_qr_pairing_payload'),
  regeneratePairingToken: () => call<QrPairingPayload>('regenerate_pairing_token'),
  setStationName: (name: string) => call<StationStateDto>('set_station_name', { name }),
  setSessionMode: (mode: SessionMode) => call<StationStateDto>('set_session_mode', { mode }),
  triggerAdbReverse: () => call<AdbStatusDto>('trigger_adb_reverse'),

  // Trusted Scanners
  listScanners: () => call<TrustedScannerDto[]>('list_scanners'),
  approveScanner: (scannerId: string) => call<TrustedScannerDto>('approve_scanner', { scannerId }),
  kickScanner: (scannerId: string) => call<TrustedScannerDto>('kick_scanner', { scannerId }),
  removeScanner: (scannerId: string) => call<null>('remove_scanner', { scannerId }),
  renameScanner: (scannerId: string, name: string) =>
    call<TrustedScannerDto>('rename_scanner', { scannerId, name }),
  triggerRemoteCapture: (scannerId: string, sessionId?: string | null) =>
    call<RemoteCaptureResultDto>('trigger_remote_capture', {
      scannerId,
      sessionId: sessionId ?? null,
    }),

  // Scan Sessions & Staged Pages
  listScanSessions: () => call<ScanSessionDto[]>('list_scan_sessions'),
  getScanSession: (sessionId: string) => call<ScanSessionDto>('get_scan_session', { sessionId }),
  getStagedPageData: (pageId: string) => call<BinaryPayloadDto>('get_staged_page_data', { pageId }),
  rotateSessionPage: (sessionId: string, pageId: string, rotationDelta: 90 | -90 | 180) =>
    call<ScanSessionDto>('rotate_session_page', { sessionId, pageId, rotationDelta }),
  deleteSessionPage: (sessionId: string, pageId: string) =>
    call<ScanSessionDto>('delete_session_page', { sessionId, pageId }),
  reorderSessionPages: (sessionId: string, orderedPageIds: string[]) =>
    call<ScanSessionDto>('reorder_session_pages', { sessionId, orderedPageIds }),
  clearScanSession: (sessionId: string) =>
    call<ScanSessionDto>('clear_scan_session', { sessionId }),

  // Archive Setup & Finalization
  getArchiveInfo: () => call<ArchiveInfoDto>('get_archive_info'),
  setArchiveRoot: (path: string) => call<ArchiveInfoDto>('set_archive_root', { path }),
  archiveScanSession: (request: ArchiveDocumentRequest) =>
    call<ArchivedDocumentDto>('archive_scan_session', { request }),

  // Archive Search, Autocomplete & Inspection
  searchDocuments: (query: DocumentSearchQuery) =>
    call<DocumentSearchResultDto>('search_documents', { query }),
  listEntities: (query?: string | null, limit?: number | null) =>
    call<EntityDto[]>('list_entities', { query: query ?? null, limit: limit ?? 50 }),
  listTags: () => call<TagDto[]>('list_tags'),
  getDocument: (documentId: number) => call<ArchivedDocumentDto>('get_document', { documentId }),
  getDocumentPdfBytes: (documentId: number) =>
    call<BinaryPayloadDto>('get_document_pdf_bytes', { documentId }),
  scanMissingFiles: () => call<MissingFileReportDto>('scan_missing_files'),
  relinkDocumentFile: (documentId: number, newPath: string) =>
    call<ArchivedDocumentDto>('relink_document_file', { documentId, newPath }),
  removeMissingDocument: (documentId: number) =>
    call<null>('remove_missing_document', { documentId }),
  revealInExplorer: (documentId: number) => call<null>('reveal_in_explorer', { documentId }),
  printDocument: (documentId: number) => call<null>('print_document', { documentId }),
  exportArchiveCsv: (query: DocumentSearchQuery, outputPath: string, locale: Locale) =>
    call<CsvExportResultDto>('export_archive_csv', { query, outputPath, locale }),

  // Admin PIN & Guarded Document Mutations
  getAdminPinStatus: () => call<AdminPinStatusDto>('get_admin_pin_status'),
  setupAdminPin: (pin: string) => call<AdminPinStatusDto>('setup_admin_pin', { pin }),
  unlockAdminPin: (pin: string) => call<AdminPinStatusDto>('unlock_admin_pin', { pin }),
  lockAdminPin: () => call<AdminPinStatusDto>('lock_admin_pin'),
  changeAdminPin: (currentPin: string, newPin: string) =>
    call<AdminPinStatusDto>('change_admin_pin', { currentPin, newPin }),
  updateDocumentMetadata: (request: UpdateDocumentMetadataRequest) =>
    call<ArchivedDocumentDto>('update_document_metadata', { request }),
  editDocumentPagesAppend: (request: AppendDocumentPagesRequest) =>
    call<ArchivedDocumentDto>('edit_document_pages_append', { request }),
  editDocumentPagesDelete: (request: DeleteDocumentPagesRequest) =>
    call<ArchivedDocumentDto>('edit_document_pages_delete', { request }),
  editDocumentPagesReorder: (request: ReorderDocumentPagesRequest) =>
    call<ArchivedDocumentDto>('edit_document_pages_reorder', { request }),
  deleteDocument: (documentId: number, unlockToken: string, deleteFile = true) =>
    call<null>('delete_document', { documentId, unlockToken, deleteFile }),

  // Events
  onStationStatusChanged: (fn: (state: StationStateDto) => void) =>
    subscribe<StationStateDto>('station:status_changed', fn),
  onScannerUpdated: (fn: (scanner: TrustedScannerDto) => void) =>
    subscribe<TrustedScannerDto>('scanner:updated', fn),
  onScannerRemoved: (fn: (payload: { scanner_id: string }) => void) =>
    subscribe<{ scanner_id: string }>('scanner:removed', fn),
  onPageReceived: (fn: (payload: PageReceivedEvent) => void) =>
    subscribe<PageReceivedEvent>('scan_session:page_received', fn),
  onScanSessionUpdated: (fn: (session: ScanSessionDto) => void) =>
    subscribe<ScanSessionDto>('scan_session:updated', fn),
  onRemoteCaptureAck: (fn: (payload: RemoteCaptureAckEvent) => void) =>
    subscribe<RemoteCaptureAckEvent>('remote_capture:ack', fn),
  onArchiveUpdated: (fn: (payload: ArchiveUpdatedEvent) => void) =>
    subscribe<ArchiveUpdatedEvent>('archive:updated', fn),
  onMissingFilesDetected: (fn: (report: MissingFileReportDto) => void) =>
    subscribe<MissingFileReportDto>('archive:missing_files_detected', fn),
  onAdminPinStatusChanged: (fn: (status: AdminPinStatusDto) => void) =>
    subscribe<AdminPinStatusDto>('admin_pin:status_changed', fn),
};
