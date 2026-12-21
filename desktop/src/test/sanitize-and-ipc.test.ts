import { describe, expect, it, beforeEach } from 'vitest';
import { buildArchivePathPreview, sanitizeSegmentPreview } from '../lib/sanitize';
import { ipc, resetMockStore, getMockStore } from '../lib/ipc';
import { createInitialMockStore } from '../lib/mockData';

describe('Windows filename sanitizer preview (protocol/spec.md §7)', () => {
  it('strips forbidden characters, traversal dots, and trailing dots/spaces', () => {
    expect(sanitizeSegmentPreview('2026:01/..\\file*?  .', 'no-ref', 40)).toBe('2026 01 file');
  });

  it('prefixes Windows reserved device names including after truncation', () => {
    expect(sanitizeSegmentPreview('CON', 'no-ref', 40)).toBe('_CON');
    expect(sanitizeSegmentPreview('nul.txt', 'untitled', 100)).toBe('_nul.txt');
    expect(sanitizeSegmentPreview('COM1', 'no-ref', 40)).toBe('_COM1');
    // Regression: truncation drops trailing 'X' and trim leaves bare 'CON'
    expect(sanitizeSegmentPreview('CON' + ' .'.repeat(19) + 'X', 'no-ref', 40)).toBe('_CON');
  });

  it('falls back when input becomes empty', () => {
    expect(sanitizeSegmentPreview('   ...///   ', 'no-ref', 40)).toBe('no-ref');
    expect(sanitizeSegmentPreview('', 'untitled', 100)).toBe('untitled');
  });

  it('builds portable relative archive path with Arabic direction', () => {
    expect(buildArchivePathPreview('2026-412', 'طلب اعتماد ميزانية', '2026-12-21', 'وارد')).toBe(
      '2026-12/وارد/2026-412 - طلب اعتماد ميزانية - 2026-12-21.pdf'
    );
  });

  it('truncates long Arabic subjects without exceeding UTF-16 limit', () => {
    const longArabic = 'مذكرة إدارية داخلية '.repeat(12);
    const out = sanitizeSegmentPreview(longArabic, 'untitled', 100);
    expect(out.length).toBeLessThanOrEqual(100);
    expect(out.length).toBeGreaterThan(0);
  });
});

describe('Typed Tauri IPC contract (mock runtime)', () => {
  beforeEach(() => {
    resetMockStore();
  });

  it('enforces max 4 approved Trusted Scanners and handles kick lifecycle', async () => {
    const store = getMockStore();
    // Approve pending #3 (now 3 approved)
    const approved3 = await ipc.approveScanner(store.scanners[2].scanner_id);
    expect(approved3.status).toBe('approved');

    // Add #4 and #5 pending
    store.scanners.push(
      {
        scanner_id: 'scn-4',
        scanner_name: 'Scanner 4',
        status: 'pending',
        online: true,
        transport: 'wifi',
        last_seen_at: null,
        approved_at: null,
        page_count_in_session: 0,
      },
      {
        scanner_id: 'scn-5',
        scanner_name: 'Scanner 5',
        status: 'pending',
        online: true,
        transport: 'wifi',
        last_seen_at: null,
        approved_at: null,
        page_count_in_session: 0,
      }
    );

    await ipc.approveScanner('scn-4');
    await expect(ipc.approveScanner('scn-5')).rejects.toMatchObject({ code: 'CAPACITY_FULL' });

    const kicked = await ipc.kickScanner('scn-4');
    expect(kicked.status).toBe('kicked');
    expect(kicked.online).toBe(false);

    // After kicking #4, #5 can now be approved
    const approved5 = await ipc.approveScanner('scn-5');
    expect(approved5.status).toBe('approved');
  });

  it('protects archived Document mutations behind Admin PIN unlock token', async () => {
    await expect(
      ipc.updateDocumentMetadata({
        document_id: 101,
        unlock_token: 'invalid-token',
        ref_number: '2026-412',
        subject: 'Updated',
        document_date: '2026-12-19',
        direction: 'وارد',
        sender_entity: 'A',
        recipient_entity: 'B',
        tags: [],
        notes: '',
      })
    ).rejects.toMatchObject({ code: 'PIN_LOCKED' });

    await expect(ipc.unlockAdminPin('9999')).rejects.toMatchObject({ code: 'PIN_INVALID' });

    const status = await ipc.unlockAdminPin('1234');
    expect(status.is_unlocked).toBe(true);
    expect(status.unlock_token).toBeTruthy();

    const updated = await ipc.updateDocumentMetadata({
      document_id: 101,
      unlock_token: status.unlock_token!,
      ref_number: '2026-412',
      subject: 'موضوع محدّث',
      document_date: '2026-12-19',
      direction: 'وارد',
      sender_entity: 'الإدارة المالية',
      recipient_entity: 'مكتب المدير العام',
      tags: ['ميزانية'],
      notes: 'تم التعديل',
    });
    expect(updated.subject).toBe('موضوع محدّث');
    expect(updated.relative_path).toContain('موضوع محدّث');
  });

  it('supports first-run Admin PIN setup when no PIN is configured', async () => {
    const fresh = createInitialMockStore();
    fresh.pin = null;
    fresh.station.admin_pin_configured = false;
    resetMockStore(fresh);

    const statusBefore = await ipc.getAdminPinStatus();
    expect(statusBefore.is_configured).toBe(false);

    const setup = await ipc.setupAdminPin('5678');
    expect(setup.is_configured).toBe(true);
    expect(setup.is_unlocked).toBe(true);
    expect(setup.unlock_token).toBeTruthy();
  });

  it('archives Scan Session Pages and clears staged session', async () => {
    const store = getMockStore();
    const session = store.sessions[0];
    const pageCountBefore = session.pages.length;
    expect(pageCountBefore).toBeGreaterThan(0);

    const doc = await ipc.archiveScanSession({
      session_id: session.session_id,
      ordered_page_ids: session.pages.map((p) => p.page_id),
      ref_number: '2026-500',
      subject: 'مذكرة اختبار',
      document_date: '2026-12-21',
      direction: 'صادر',
      sender_entity: 'إدارة العمليات',
      recipient_entity: 'مكتب المدير العام',
      tags: ['عاجل'],
      notes: '',
      compression_preset: 'high',
      export_images: false,
      archived_by_scanner_id: session.scanner_id,
    });

    expect(doc.page_count).toBe(pageCountBefore);
    expect(doc.relative_path).toBe('2026-12/صادر/2026-500 - مذكرة اختبار - 2026-12-21.pdf');

    const refreshed = await ipc.getScanSession(session.session_id);
    expect(refreshed.pages).toHaveLength(0);
  });
});
