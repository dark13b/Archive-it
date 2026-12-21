import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { ipc, resetMockStore } from '../lib/ipc';
import { createInitialMockStore } from '../lib/mockData';

describe('Archive it Station Desktop UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockStore();
  });

  it('defaults to Arabic RTL, shows Alpha 0.0.1 badge, and switches across languages with dir/lang & persistence', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'جلسة المسح' })).toBeInTheDocument();
    });
    expect(screen.getByTestId('version-badge')).toHaveTextContent('Alpha 0.0.1');
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');

    // Open language menu -> English (LTR)
    await user.click(screen.getByTestId('lang-toggle'));
    await user.click(screen.getByTestId('lang-option-en'));
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('en');
    expect(screen.getByRole('heading', { name: 'Scan Session' })).toBeInTheDocument();
    expect(window.localStorage.getItem('archive-it.locale')).toBe('en');

    // Switch to Turkish (LTR)
    await user.click(screen.getByTestId('lang-toggle'));
    await user.click(screen.getByTestId('lang-option-tr'));
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.lang).toBe('tr');
    expect(screen.getByRole('heading', { name: 'Tarama Oturumu' })).toBeInTheDocument();

    // Switch back to Arabic (RTL)
    await user.click(screen.getByTestId('lang-toggle'));
    await user.click(screen.getByTestId('lang-option-ar'));
    expect(document.documentElement.dir).toBe('rtl');
    expect(document.documentElement.lang).toBe('ar');
    expect(screen.getByRole('heading', { name: 'جلسة المسح' })).toBeInTheDocument();
  });

  it('rotates, reorders via drag-and-drop, and deletes Scan Session Pages', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('session-page-grid')).toBeInTheDocument();
    });

    const p1Id = '550e8400-e29b-41d4-a716-446655440001';
    const p2Id = '550e8400-e29b-41d4-a716-446655440002';

    const card1 = screen.getByTestId(`page-card-${p1Id}`);
    const card2 = screen.getByTestId(`page-card-${p2Id}`);

    // Rotate page 1 via button
    await user.click(within(card1).getByRole('button', { name: /تدوير 90°/ }));
    await waitFor(() => {
      expect(within(card1).getByText('90°')).toBeInTheDocument();
    });

    // Reorder page 1 onto page 2 via drag-and-drop
    const dataTransfer = {
      effectAllowed: 'move',
      dropEffect: 'move',
      setData: () => {},
      getData: () => p1Id,
    };
    fireEvent.dragStart(card1, { dataTransfer });
    fireEvent.dragOver(card2, { dataTransfer });
    fireEvent.drop(card2, { dataTransfer });

    await waitFor(() => {
      const grid = screen.getByTestId('session-page-grid');
      const cards = within(grid).getAllByRole('article');
      expect(cards[0]).toHaveAttribute('data-testid', `page-card-${p2Id}`);
      expect(cards[1]).toHaveAttribute('data-testid', `page-card-${p1Id}`);
    });

    // Delete page 2
    const updatedCard2 = screen.getByTestId(`page-card-${p2Id}`);
    await user.click(within(updatedCard2).getByRole('button', { name: /حذف الصفحة/ }));

    await waitFor(() => {
      expect(screen.queryByTestId(`page-card-${p2Id}`)).not.toBeInTheDocument();
    });
  });

  it('filters Archive Documents by Direction and text query', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'الأرشيف' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'الأرشيف' }));

    await waitFor(() => {
      expect(screen.getByText('طلب اعتماد الميزانية التشغيلية للربع الأول')).toBeInTheDocument();
    });
    expect(screen.getByText('مفقودة')).toBeInTheDocument();

    // Filter to Outgoing (صادر)
    await user.click(screen.getByRole('button', { name: 'صادر' }));
    await waitFor(() => {
      expect(screen.getByText('خطاب تجديد عقد صيانة الشبكات')).toBeInTheDocument();
      expect(
        screen.queryByText('طلب اعتماد الميزانية التشغيلية للربع الأول')
      ).not.toBeInTheDocument();
    });
  });

  it('locks Document editing behind Admin PIN and unlocks on valid PIN', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'الأرشيف' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'الأرشيف' }));

    await waitFor(() => {
      expect(screen.getByText('طلب اعتماد الميزانية التشغيلية للربع الأول')).toBeInTheDocument();
    });
    await user.click(screen.getByText('طلب اعتماد الميزانية التشغيلية للربع الأول'));

    await waitFor(() => {
      expect(screen.getByTestId('pin-unlock-btn')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('edit-metadata-btn')).not.toBeInTheDocument();

    // Open Admin PIN modal & try wrong PIN
    await user.click(screen.getByTestId('pin-unlock-btn'));
    const dialog = screen.getByRole('dialog');
    const pinInput = within(dialog).getByLabelText(/4 إلى 12/);
    await user.type(pinInput, '0000');
    await user.click(screen.getByRole('button', { name: 'فتح التعديل' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });

    // Enter valid PIN (1234)
    await user.clear(pinInput);
    await user.type(pinInput, '1234');
    await user.click(screen.getByRole('button', { name: 'فتح التعديل' }));

    await waitFor(() => {
      expect(screen.getByTestId('pin-lock-btn')).toBeInTheDocument();
      expect(screen.getByTestId('edit-metadata-btn')).toBeInTheDocument();
    });
  });

  it('renders offline QR SVG and approves/kicks Trusted Scanners in Pairing modal', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /الإقران والأجهزة/ })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: /الإقران والأجهزة/ }));

    await waitFor(() => {
      expect(screen.getByTestId('pairing-qr-svg')).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(screen.getByTestId('pairing-qr-svg').innerHTML).toContain('<svg');
    });

    // Approve pending Scanner
    const approveBtn = screen.getByRole('button', { name: 'موافقة' });
    await user.click(approveBtn);

    await waitFor(() => {
      expect(screen.getByText(/الماسحات الموثوقة \(3 \/ 4\)/)).toBeInTheDocument();
    });
  });

  it('ignores Scan Session keyboard shortcuts while PairingModal is open', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByTestId('session-page-grid')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /الإقران والأجهزة/ }));
    await waitFor(() => {
      expect(screen.getByTestId('pairing-qr-svg')).toBeInTheDocument();
    });

    fireEvent.keyDown(window, { key: 'r' });
    await user.click(screen.getByRole('button', { name: 'إغلاق' }));

    const p1Card = screen.getByTestId('page-card-550e8400-e29b-41d4-a716-446655440001');
    expect(within(p1Card).queryByText('90°')).not.toBeInTheDocument();
  });

  it('switches away from shared session when first Scanner is approved in individual mode', async () => {
    const fresh = createInitialMockStore();
    fresh.scanners = [
      {
        scanner_id: 'scn-first',
        scanner_name: 'أول ماسح',
        status: 'pending',
        online: true,
        transport: 'wifi',
        last_seen_at: '2026-12-21T16:00:00Z',
        approved_at: null,
        page_count_in_session: 0,
      },
    ];
    fresh.sessions = [
      {
        session_id: 'shared',
        mode: 'shared',
        scanner_id: null,
        scanner_name: null,
        pages: [],
        updated_at: '2026-12-21T16:00:00Z',
      },
    ];
    fresh.station.approved_count = 0;
    fresh.station.session_mode = 'individual';
    resetMockStore(fresh);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('لا يوجد ماسح موثوق متصل')).toBeInTheDocument();
    });

    await ipc.approveScanner('scn-first');

    await waitFor(() => {
      const tab = screen.getByRole('tab', { name: /أول ماسح/ });
      expect(tab).toHaveAttribute('aria-selected', 'true');
    });
  });
});
