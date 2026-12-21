import type {
  ArchivedDocumentDto,
  QrPairingPayload,
  ScanSessionDto,
  StationStateDto,
  TrustedScannerDto,
} from '../types/domain';
import { utf8ToBase64 } from './sanitize';

export interface MockStore {
  station: StationStateDto;
  qr: QrPairingPayload;
  scanners: TrustedScannerDto[];
  sessions: ScanSessionDto[];
  pageBytes: Record<string, { mime_type: string; data_base64: string; byte_size: number }>;
  documents: ArchivedDocumentDto[];
  entities: Array<{ id: number; name: string; usage_count: number }>;
  tags: Array<{ id: number; name: string; usage_count: number }>;
  pin: string | null;
  unlockToken: string | null;
  unlockedUntil: string | null;
  nextDocId: number;
}

function makeSvgPageBase64(title: string, subtitle: string, accent = '#0A58CA'): {
  mime_type: string;
  data_base64: string;
  byte_size: number;
} {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="720" viewBox="0 0 520 720">
    <rect width="520" height="720" fill="#FFFFFF"/>
    <rect x="38" y="42" width="160" height="14" rx="4" fill="${accent}" opacity="0.22"/>
    <rect x="38" y="72" width="240" height="10" rx="3" fill="#0F172A" opacity="0.14"/>
    <rect x="38" y="102" width="444" height="2" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="142" width="410" height="10" rx="3" fill="#0F172A" opacity="0.11"/>
    <rect x="38" y="170" width="438" height="10" rx="3" fill="#0F172A" opacity="0.09"/>
    <rect x="38" y="198" width="366" height="10" rx="3" fill="#0F172A" opacity="0.09"/>
    <rect x="38" y="226" width="424" height="10" rx="3" fill="#0F172A" opacity="0.09"/>
    <rect x="38" y="274" width="444" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="302" width="390" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="330" width="430" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="388" width="212" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="416" width="436" height="10" rx="3" fill="#0F172A" opacity="0.07"/>
    <rect x="38" y="444" width="340" height="10" rx="3" fill="#0F172A" opacity="0.07"/>
    <rect x="38" y="544" width="144" height="9" rx="3" fill="#0F172A" opacity="0.10"/>
    <circle cx="412" cy="580" r="46" fill="none" stroke="${accent}" stroke-width="2.5" opacity="0.28"/>
    <text x="412" y="578" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="600" fill="${accent}" opacity="0.72">${title}</text>
    <text x="412" y="596" text-anchor="middle" font-family="sans-serif" font-size="11" fill="#475569" opacity="0.72">${subtitle}</text>
  </svg>`;
  const b64 = utf8ToBase64(svg);
  return {
    mime_type: 'image/svg+xml',
    data_base64: b64,
    byte_size: svg.length,
  };
}

export function createInitialMockStore(): MockStore {
  const scn1 = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const scn2 = '11223344-5566-4788-99aa-bbccddeeff02';
  const scn3 = '99887766-5544-4322-a100-001122334403';

  const qr: QrPairingPayload = {
    v: 1,
    host: '192.168.1.42',
    port: 47821,
    pairing_token: 'archive_it_tok_demo_9f8a7b6c5d4e3f2a',
    station_name: 'Archive it Station',
  };

  const scanners: TrustedScannerDto[] = [
    {
      scanner_id: scn1,
      scanner_name: 'أحمد العتيبي',
      status: 'approved',
      online: true,
      transport: 'usb',
      last_seen_at: '2026-12-21T16:04:00Z',
      approved_at: '2026-12-01T08:15:00Z',
      page_count_in_session: 3,
    },
    {
      scanner_id: scn2,
      scanner_name: 'سارة المنصور',
      status: 'approved',
      online: true,
      transport: 'wifi',
      last_seen_at: '2026-12-21T16:03:00Z',
      approved_at: '2026-12-03T09:30:00Z',
      page_count_in_session: 1,
    },
    {
      scanner_id: scn3,
      scanner_name: 'خالد الدوسري',
      status: 'pending',
      online: true,
      transport: 'wifi',
      last_seen_at: '2026-12-21T16:05:00Z',
      approved_at: null,
      page_count_in_session: 0,
    },
  ];

  const sessions: ScanSessionDto[] = [
    {
      session_id: `scanner:${scn1}`,
      mode: 'individual',
      scanner_id: scn1,
      scanner_name: 'أحمد العتيبي',
      updated_at: '2026-12-21T16:04:10Z',
      pages: [
        {
          page_id: '550e8400-e29b-41d4-a716-446655440001',
          scanner_id: scn1,
          scanner_name: 'أحمد العتيبي',
          session_id: `scanner:${scn1}`,
          sequence: 1,
          rotation: 0,
          mime_type: 'image/jpeg',
          byte_size: 342000,
          received_at: '2026-12-21T16:02:10Z',
        },
        {
          page_id: '550e8400-e29b-41d4-a716-446655440002',
          scanner_id: scn1,
          scanner_name: 'أحمد العتيبي',
          session_id: `scanner:${scn1}`,
          sequence: 2,
          rotation: 0,
          mime_type: 'image/jpeg',
          byte_size: 298000,
          received_at: '2026-12-21T16:03:02Z',
        },
        {
          page_id: '550e8400-e29b-41d4-a716-446655440003',
          scanner_id: scn1,
          scanner_name: 'أحمد العتيبي',
          session_id: `scanner:${scn1}`,
          sequence: 3,
          rotation: 0,
          mime_type: 'image/jpeg',
          byte_size: 281000,
          received_at: '2026-12-21T16:03:45Z',
        },
      ],
    },
    {
      session_id: `scanner:${scn2}`,
      mode: 'individual',
      scanner_id: scn2,
      scanner_name: 'سارة المنصور',
      updated_at: '2026-12-21T16:03:10Z',
      pages: [
        {
          page_id: '550e8400-e29b-41d4-a716-446655440101',
          scanner_id: scn2,
          scanner_name: 'سارة المنصور',
          session_id: `scanner:${scn2}`,
          sequence: 1,
          rotation: 0,
          mime_type: 'image/jpeg',
          byte_size: 311000,
          received_at: '2026-12-21T16:03:10Z',
        },
      ],
    },
    {
      session_id: 'shared',
      mode: 'shared',
      scanner_id: null,
      scanner_name: null,
      updated_at: '2026-12-21T16:00:00Z',
      pages: [],
    },
  ];

  const pageBytes: MockStore['pageBytes'] = {
    '550e8400-e29b-41d4-a716-446655440001': makeSvgPageBase64('P1', '2026-412'),
    '550e8400-e29b-41d4-a716-446655440002': makeSvgPageBase64('P2', '2026-412'),
    '550e8400-e29b-41d4-a716-446655440003': makeSvgPageBase64('P3', '2026-412'),
    '550e8400-e29b-41d4-a716-446655440101': makeSvgPageBase64('S1', '2026-418', '#15803D'),
  };

  const documents: ArchivedDocumentDto[] = [
    {
      id: 101,
      ref_number: '2026-412',
      subject: 'طلب اعتماد الميزانية التشغيلية للربع الأول',
      document_date: '2026-12-19',
      direction: 'وارد',
      sender_entity: 'الإدارة المالية',
      recipient_entity: 'مكتب المدير العام',
      tags: ['ميزانية', 'عاجل'],
      notes: 'مرفق جدول التكاليف التقديرية.',
      relative_path: '2026-12/وارد/2026-412 - طلب اعتماد الميزانية التشغيلية للربع الأول - 2026-12-19.pdf',
      file_exists: true,
      page_count: 3,
      archived_by_scanner_id: scn1,
      archived_by_scanner_name: 'أحمد العتيبي',
      created_at: '2026-12-19T10:15:00Z',
      updated_at: '2026-12-19T10:15:00Z',
    },
    {
      id: 102,
      ref_number: '2026-418',
      subject: 'خطاب تجديد عقد صيانة الشبكات',
      document_date: '2026-12-20',
      direction: 'صادر',
      sender_entity: 'قسم تقنية المعلومات',
      recipient_entity: 'شركة الرواد للأنظمة',
      tags: ['عقود', 'تقنية'],
      notes: 'يسري التجديد لمدة 12 شهرًا.',
      relative_path: '2026-12/صادر/2026-418 - خطاب تجديد عقد صيانة الشبكات - 2026-12-20.pdf',
      file_exists: true,
      page_count: 2,
      archived_by_scanner_id: scn2,
      archived_by_scanner_name: 'سارة المنصور',
      created_at: '2026-12-20T12:40:00Z',
      updated_at: '2026-12-20T12:40:00Z',
    },
    {
      id: 103,
      ref_number: '2026-421',
      subject: 'تعميم مواعيد الجرد السنوي للمستودعات',
      document_date: '2026-12-21',
      direction: 'داخلي',
      sender_entity: 'إدارة العمليات',
      recipient_entity: 'جميع الأقسام',
      tags: ['تعميم', 'جرد'],
      notes: '',
      relative_path: '2026-12/داخلي/2026-421 - تعميم مواعيد الجرد السنوي للمستودعات - 2026-12-21.pdf',
      file_exists: true,
      page_count: 1,
      archived_by_scanner_id: scn1,
      archived_by_scanner_name: 'أحمد العتيبي',
      created_at: '2026-12-21T09:05:00Z',
      updated_at: '2026-12-21T09:05:00Z',
    },
    {
      id: 104,
      ref_number: '2026-399',
      subject: 'محضر استلام توريدات مكتبية',
      document_date: '2026-12-10',
      direction: 'وارد',
      sender_entity: 'إدارة المشتريات',
      recipient_entity: 'قسم المستودعات',
      tags: ['توريد'],
      notes: 'تم نقله يدويًا لأغراض الاختبار.',
      relative_path: '2026-12/وارد/2026-399 - محضر استلام توريدات مكتبية - 2026-12-10.pdf',
      file_exists: false,
      page_count: 2,
      archived_by_scanner_id: scn2,
      archived_by_scanner_name: 'سارة المنصور',
      created_at: '2026-12-10T14:20:00Z',
      updated_at: '2026-12-10T14:20:00Z',
    },
  ];

  const station: StationStateDto = {
    station_name: qr.station_name,
    lan_ip: qr.host,
    port: qr.port,
    server_running: true,
    session_mode: 'individual',
    approved_count: 2,
    max_scanners: 4,
    archive_root: 'D:\\Archive-it-Archive',
    adb: {
      available: true,
      connected_devices: ['R58M123456A'],
      reverse_active: true,
      last_error: null,
    },
    admin_pin_configured: true,
    admin_pin_unlocked: false,
  };

  return {
    station,
    qr,
    scanners,
    sessions,
    pageBytes,
    documents,
    entities: [
      { id: 1, name: 'الإدارة المالية', usage_count: 9 },
      { id: 2, name: 'مكتب المدير العام', usage_count: 14 },
      { id: 3, name: 'قسم تقنية المعلومات', usage_count: 6 },
      { id: 4, name: 'شركة الرواد للأنظمة', usage_count: 3 },
      { id: 5, name: 'إدارة العمليات', usage_count: 8 },
      { id: 6, name: 'جميع الأقسام', usage_count: 11 },
      { id: 7, name: 'إدارة المشتريات', usage_count: 5 },
      { id: 8, name: 'قسم المستودعات', usage_count: 4 },
      { id: 9, name: 'إدارة الموارد البشرية', usage_count: 7 },
    ],
    tags: [
      { id: 1, name: 'ميزانية', usage_count: 6 },
      { id: 2, name: 'عاجل', usage_count: 12 },
      { id: 3, name: 'عقود', usage_count: 8 },
      { id: 4, name: 'تقنية', usage_count: 5 },
      { id: 5, name: 'تعميم', usage_count: 9 },
      { id: 6, name: 'جرد', usage_count: 3 },
      { id: 7, name: 'توريد', usage_count: 4 },
    ],
    pin: '1234',
    unlockToken: null,
    unlockedUntil: null,
    nextDocId: 105,
  };
}
