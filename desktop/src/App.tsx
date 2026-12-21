import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppScreen,
  ArchiveInfoDto,
  ArchivedDocumentDto,
  CompressionPreset,
  Direction,
  DocumentSearchQuery,
  EntityDto,
  Locale,
  QrPairingPayload,
  ScanSessionDto,
  SessionMode,
  StationStateDto,
  TagDto,
  ToastMessage,
  TrustedScannerDto,
} from './types/domain';
import { getLocaleDir, isValidLocale, STRINGS } from './i18n/strings';
import { ipc, formatIpcError } from './lib/ipc';
import { pickArchiveFolder, pickCsvSavePath, pickDocumentFiles } from './lib/dialogs';
import { TopBar } from './components/TopBar';
import { ScanSessionScreen } from './components/ScanSessionScreen';
import { ArchiveScreen } from './components/ArchiveScreen';
import { DocumentViewerScreen } from './components/DocumentViewerScreen';
import { PairingModal } from './components/PairingModal';
import { AdminPinModal } from './components/AdminPinModal';
import { ToastStack } from './components/ToastStack';

const LOCALE_STORAGE_KEY = 'archive-it.locale';
const LEGACY_LOCALE_STORAGE_KEY = 'arshfa.locale';

function readInitialLocale(): Locale {
  try {
    const saved =
      window.localStorage.getItem(LOCALE_STORAGE_KEY) ??
      window.localStorage.getItem(LEGACY_LOCALE_STORAGE_KEY);
    if (isValidLocale(saved)) return saved;
  } catch {
    // localStorage may be unavailable in restricted sandboxes
  }
  return 'ar';
}

export default function App() {
  const [locale, setLocale] = useState<Locale>(readInitialLocale);
  const [activeScreen, setActiveScreen] = useState<AppScreen>('scan-session');
  const [station, setStation] = useState<StationStateDto | null>(null);
  const [qrPayload, setQrPayload] = useState<QrPairingPayload | null>(null);
  const [archiveInfo, setArchiveInfo] = useState<ArchiveInfoDto | null>(null);
  const [scanners, setScanners] = useState<TrustedScannerDto[]>([]);
  const [sessions, setSessions] = useState<ScanSessionDto[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('shared');
  const [entities, setEntities] = useState<EntityDto[]>([]);
  const [tags, setTags] = useState<TagDto[]>([]);

  // Archive browser state
  const [archiveQuery, setArchiveQuery] = useState<DocumentSearchQuery>({
    text: null,
    limit: 100,
    offset: 0,
  });
  const [documents, setDocuments] = useState<ArchivedDocumentDto[]>([]);
  const [documentsTotal, setDocumentsTotal] = useState(0);
  const [archiveLoading, setArchiveLoading] = useState(false);

  // Document viewer + Admin PIN state
  const [selectedDoc, setSelectedDoc] = useState<ArchivedDocumentDto | null>(null);
  const [pinConfigured, setPinConfigured] = useState(false);
  const [unlockToken, setUnlockToken] = useState<string | null>(null);
  const [pinModalMode, setPinModalMode] = useState<'setup' | 'unlock' | null>(null);

  // Pairing modal + toasts
  const [pairingOpen, setPairingOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const toastCounterRef = useRef(0);
  const archiveQueryRef = useRef<DocumentSearchQuery>(archiveQuery);
  const activeSessionIdRef = useRef<string>(activeSessionId);
  const sessionModeRef = useRef<SessionMode>('individual');

  useEffect(() => {
    archiveQueryRef.current = archiveQuery;
  }, [archiveQuery]);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    if (station) sessionModeRef.current = station.session_mode;
  }, [station]);

  const t = STRINGS[locale];

  const pushToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = `toast-${++toastCounterRef.current}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  // Apply RTL/LTR direction, lang, and persist selection
  useEffect(() => {
    document.documentElement.dir = getLocaleDir(locale);
    document.documentElement.lang = locale;
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
    } catch {
      // ignore storage errors
    }
  }, [locale]);

  const refreshArchive = useCallback(
    async (query: DocumentSearchQuery) => {
      setArchiveLoading(true);
      try {
        const [info, result, entList, tagList] = await Promise.all([
          ipc.getArchiveInfo(),
          ipc.searchDocuments(query).catch(() => ({ documents: [], total: 0 })),
          ipc.listEntities(null, 100).catch(() => []),
          ipc.listTags().catch(() => []),
        ]);
        setArchiveInfo(info);
        setDocuments(result.documents);
        setDocumentsTotal(result.total);
        setEntities(entList);
        setTags(tagList);
      } finally {
        setArchiveLoading(false);
      }
    },
    []
  );

  // Initial load + live Tauri event subscriptions
  useEffect(() => {
    let mounted = true;
    const unlisteners: Array<() => void> = [];

    const boot = async () => {
      try {
        const [st, qr, scList, sessList, pinStatus, archInfo] = await Promise.all([
          ipc.getStationState(),
          ipc.getQrPairingPayload(),
          ipc.listScanners(),
          ipc.listScanSessions(),
          ipc.getAdminPinStatus(),
          ipc.getArchiveInfo(),
        ]);

        if (!mounted) return;
        setStation(st);
        setQrPayload(qr);
        setScanners(scList);
        setSessions(sessList);
        setPinConfigured(pinStatus.is_configured);
        setArchiveInfo(archInfo);

        if (st.session_mode === 'shared') {
          setActiveSessionId('shared');
        } else {
          const firstApproved = scList.find((s) => s.status === 'approved');
          setActiveSessionId(firstApproved ? `scanner:${firstApproved.scanner_id}` : 'shared');
        }

        if (archInfo.archive_root) {
          await refreshArchive({ text: null, limit: 100, offset: 0 });
        }
      } catch (err) {
        if (mounted) pushToast('danger', `${t.common.errorPrefix} ${formatIpcError(err)}`);
      }

      const subs = await Promise.all([
        ipc.onStationStatusChanged((next) => {
          if (!mounted) return;
          sessionModeRef.current = next.session_mode;
          setStation(next);
          setPinConfigured(next.admin_pin_configured);
          if (!next.admin_pin_unlocked) setUnlockToken(null);
        }),
        ipc.onScannerUpdated((scanner) => {
          if (!mounted) return;
          setScanners((prev) => {
            const exists = prev.some((s) => s.scanner_id === scanner.scanner_id);
            if (!exists) return [...prev, scanner];
            return prev.map((s) => (s.scanner_id === scanner.scanner_id ? scanner : s));
          });
          if (scanner.status === 'approved') {
            const sid = `scanner:${scanner.scanner_id}`;
            setSessions((prev) => {
              if (prev.some((s) => s.session_id === sid)) return prev;
              return [
                ...prev,
                {
                  session_id: sid,
                  mode: 'individual',
                  scanner_id: scanner.scanner_id,
                  scanner_name: scanner.scanner_name,
                  pages: [],
                  updated_at: scanner.approved_at ?? new Date().toISOString(),
                },
              ];
            });
            if (sessionModeRef.current === 'individual' && activeSessionIdRef.current === 'shared') {
              setActiveSessionId(sid);
            }
          }
        }),
        ipc.onScannerRemoved(({ scanner_id }) => {
          if (!mounted) return;
          setScanners((prev) => prev.filter((s) => s.scanner_id !== scanner_id));
        }),
        ipc.onPageReceived(({ session_id, page, duplicate }) => {
          if (!mounted || duplicate) return;
          setSessions((prev) => {
            const found = prev.find((s) => s.session_id === session_id);
            if (!found) {
              return [
                ...prev,
                {
                  session_id,
                  mode: session_id === 'shared' ? 'shared' : 'individual',
                  scanner_id: session_id === 'shared' ? null : page.scanner_id,
                  scanner_name: session_id === 'shared' ? null : page.scanner_name,
                  pages: [page],
                  updated_at: page.received_at,
                },
              ];
            }
            if (found.pages.some((p) => p.page_id === page.page_id)) return prev;
            return prev.map((s) =>
              s.session_id === session_id
                ? { ...s, pages: [...s.pages, page], updated_at: page.received_at }
                : s
            );
          });
          if (
            session_id !== 'shared' &&
            sessionModeRef.current === 'individual' &&
            activeSessionIdRef.current === 'shared'
          ) {
            setActiveSessionId(session_id);
          }
        }),
        ipc.onScanSessionUpdated((updated) => {
          if (!mounted) return;
          setSessions((prev) => {
            const exists = prev.some((s) => s.session_id === updated.session_id);
            if (!exists) return [...prev, updated];
            return prev.map((s) => (s.session_id === updated.session_id ? updated : s));
          });
        }),
        ipc.onArchiveUpdated(() => {
          if (!mounted) return;
          void refreshArchive(archiveQueryRef.current);
        }),
        ipc.onAdminPinStatusChanged((status) => {
          if (!mounted) return;
          setPinConfigured(status.is_configured);
          if (!status.is_unlocked) setUnlockToken(null);
        }),
      ]);

      if (mounted) {
        unlisteners.push(...subs);
      } else {
        for (const fn of subs) fn();
      }
    };

    void boot();
    return () => {
      mounted = false;
      for (const fn of unlisteners) fn();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-run search when archiveQuery changes
  useEffect(() => {
    if (!archiveInfo?.archive_root) return;
    void refreshArchive(archiveQuery);
  }, [archiveQuery, archiveInfo?.archive_root, refreshArchive]);

  const handleSelectLocale = (nextLocale: Locale) => {
    setLocale(nextLocale);
  };

  const handleChooseArchive = async () => {
    try {
      const selected = await pickArchiveFolder(t.archiveBar.chooseArchive);
      if (!selected) return;
      const info = await ipc.setArchiveRoot(selected);
      setArchiveInfo(info);
      setStation((prev) => (prev ? { ...prev, archive_root: info.archive_root } : prev));
      await refreshArchive(archiveQuery);
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleOpenPairing = async () => {
    try {
      const [qr, scList] = await Promise.all([ipc.getQrPairingPayload(), ipc.listScanners()]);
      setQrPayload(qr);
      setScanners(scList);
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
    setPairingOpen(true);
  };

  const handleChangeSessionMode = async (mode: SessionMode) => {
    try {
      const next = await ipc.setSessionMode(mode);
      setStation(next);
      if (mode === 'shared') {
        setActiveSessionId('shared');
      } else {
        const firstApproved = scanners.find((s) => s.status === 'approved');
        if (firstApproved) setActiveSessionId(`scanner:${firstApproved.scanner_id}`);
      }
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleRemoteCapture = async (scannerId: string, sessionId: string) => {
    try {
      await ipc.triggerRemoteCapture(scannerId, sessionId);
      const name = scanners.find((s) => s.scanner_id === scannerId)?.scanner_name ?? '';
      pushToast('success', t.session.remoteCaptureSent(name));
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleRotatePage = async (sessionId: string, pageId: string, delta: 90 | -90 | 180) => {
    try {
      const updated = await ipc.rotateSessionPage(sessionId, pageId, delta);
      setSessions((prev) => prev.map((s) => (s.session_id === updated.session_id ? updated : s)));
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleDeletePage = async (sessionId: string, pageId: string) => {
    try {
      const updated = await ipc.deleteSessionPage(sessionId, pageId);
      setSessions((prev) => prev.map((s) => (s.session_id === updated.session_id ? updated : s)));
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleReorderPages = async (sessionId: string, orderedPageIds: string[]) => {
    try {
      const updated = await ipc.reorderSessionPages(sessionId, orderedPageIds);
      setSessions((prev) => prev.map((s) => (s.session_id === updated.session_id ? updated : s)));
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleClearSession = async (sessionId: string) => {
    try {
      const updated = await ipc.clearScanSession(sessionId);
      setSessions((prev) => prev.map((s) => (s.session_id === updated.session_id ? updated : s)));
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleArchiveDocument = async (payload: {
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
  }) => {
    const doc = await ipc.archiveScanSession(payload);
    pushToast('success', t.metadata.archivedSuccess(doc.ref_number));
    const freshSessions = await ipc.listScanSessions();
    setSessions(freshSessions);
    await refreshArchive(archiveQuery);
  };

  const handleExportCsv = async () => {
    try {
      const defaultName = `archive-it-archive-${new Date().toISOString().slice(0, 10)}.csv`;
      const outputPath = await pickCsvSavePath(t.archive.exportCsv, defaultName);
      if (!outputPath) return;
      const res = await ipc.exportArchiveCsv(archiveQuery, outputPath, locale);
      pushToast('success', t.archive.exportSuccess(res.output_path));
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleScanMissing = async () => {
    try {
      const report = await ipc.scanMissingFiles();
      await refreshArchive(archiveQuery);
      if (report.missing_documents.length > 0) {
        pushToast('warning', t.archiveBar.missingAlert(report.missing_documents.length));
      } else {
        pushToast('success', t.archive.docCount(report.scanned_count));
      }
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleRelink = async (docId: number) => {
    try {
      const paths = await pickDocumentFiles(t.archive.relink, ['pdf'], false);
      if (paths.length === 0) return;
      const updated = await ipc.relinkDocumentFile(docId, paths[0]);
      if (selectedDoc?.id === docId) setSelectedDoc(updated);
      await refreshArchive(archiveQuery);
      pushToast('success', t.viewer.saveSuccess);
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handleRemoveMissing = async (docId: number) => {
    try {
      await ipc.removeMissingDocument(docId);
      if (selectedDoc?.id === docId) {
        setSelectedDoc(null);
        setActiveScreen('archive');
      }
      await refreshArchive(archiveQuery);
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  const handlePinSubmit = async (pin: string) => {
    const status =
      pinModalMode === 'setup'
        ? await ipc.setupAdminPin(pin)
        : await ipc.unlockAdminPin(pin);
    setPinConfigured(status.is_configured);
    setUnlockToken(status.unlock_token);
    setPinModalMode(null);
    pushToast('success', t.viewer.unlockedState);
  };

  const handleLockPin = async () => {
    try {
      await ipc.lockAdminPin();
      setUnlockToken(null);
    } catch (err) {
      pushToast('danger', formatIpcError(err));
    }
  };

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopBar
        t={t}
        locale={locale}
        activeScreen={activeScreen}
        station={station}
        archiveInfo={archiveInfo}
        scanners={scanners}
        onNavigate={(screen) => {
          setActiveScreen(screen);
          if (screen === 'archive' && archiveInfo?.archive_root) {
            void refreshArchive(archiveQuery);
          }
        }}
        onSelectLocale={handleSelectLocale}
        onOpenPairing={() => void handleOpenPairing()}
        onChooseArchive={() => void handleChooseArchive()}
      />

      {activeScreen === 'scan-session' && (
        <ScanSessionScreen
          t={t}
          locale={locale}
          archiveRoot={archiveInfo?.archive_root ?? null}
          sessionMode={station?.session_mode ?? 'individual'}
          scanners={scanners}
          sessions={sessions}
          activeSessionId={activeSessionId}
          entities={entities}
          tags={tags}
          onSelectSession={setActiveSessionId}
          onChangeSessionMode={handleChangeSessionMode}
          onRemoteCapture={handleRemoteCapture}
          onRotatePage={handleRotatePage}
          onDeletePage={handleDeletePage}
          onReorderPages={handleReorderPages}
          onClearSession={handleClearSession}
          onArchiveDocument={handleArchiveDocument}
          onOpenPairing={() => void handleOpenPairing()}
          onChooseArchive={() => void handleChooseArchive()}
          modalOpen={pairingOpen || Boolean(pinModalMode)}
        />
      )}

      {activeScreen === 'archive' && (
        <ArchiveScreen
          t={t}
          archiveRoot={archiveInfo?.archive_root ?? null}
          documents={documents}
          total={documentsTotal}
          loading={archiveLoading}
          entities={entities}
          tags={tags}
          scanners={scanners}
          query={archiveQuery}
          onQueryChange={setArchiveQuery}
          onOpenDocument={(doc) => {
            setSelectedDoc(doc);
            setActiveScreen('document-viewer');
          }}
          onReveal={async (docId) => {
            try {
              await ipc.revealInExplorer(docId);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onPrint={async (docId) => {
            try {
              await ipc.printDocument(docId);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onRelink={handleRelink}
          onRemoveMissing={handleRemoveMissing}
          onExportCsv={handleExportCsv}
          onScanMissing={handleScanMissing}
          onChooseArchive={() => void handleChooseArchive()}
        />
      )}

      {activeScreen === 'document-viewer' && selectedDoc && (
        <DocumentViewerScreen
          t={t}
          locale={locale}
          document={selectedDoc}
          entities={entities}
          sessions={sessions}
          pinConfigured={pinConfigured}
          unlockToken={unlockToken}
          onBack={() => setActiveScreen('archive')}
          onRequestUnlock={() => setPinModalMode(pinConfigured ? 'unlock' : 'setup')}
          onLockPin={handleLockPin}
          onReveal={async (docId) => {
            try {
              await ipc.revealInExplorer(docId);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onPrint={async (docId) => {
            try {
              await ipc.printDocument(docId);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onRelink={handleRelink}
          onSaveMetadata={async (payload) => {
            try {
              const updated = await ipc.updateDocumentMetadata(payload);
              setSelectedDoc(updated);
              await refreshArchive(archiveQuery);
              pushToast('success', t.viewer.saveSuccess);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onAppendFromDisk={async (docId, token) => {
            try {
              const paths = await pickDocumentFiles(t.viewer.appendFromDisk, ['jpg', 'jpeg', 'png', 'pdf'], true);
              if (paths.length === 0) return;
              const updated = await ipc.editDocumentPagesAppend({
                document_id: docId,
                unlock_token: token,
                source_file_paths: paths,
                compression_preset: 'balanced',
              });
              setSelectedDoc(updated);
              await refreshArchive(archiveQuery);
              pushToast('success', t.viewer.pageUpdated);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onAppendFromSession={async (docId, token, pageIds) => {
            try {
              const updated = await ipc.editDocumentPagesAppend({
                document_id: docId,
                unlock_token: token,
                source_session_page_ids: pageIds,
                compression_preset: 'balanced',
              });
              setSelectedDoc(updated);
              const freshSessions = await ipc.listScanSessions();
              setSessions(freshSessions);
              await refreshArchive(archiveQuery);
              pushToast('success', t.viewer.pageUpdated);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onDeletePage={async (docId, token, pageIndex) => {
            try {
              const updated = await ipc.editDocumentPagesDelete({
                document_id: docId,
                unlock_token: token,
                page_indices: [pageIndex],
              });
              setSelectedDoc(updated);
              await refreshArchive(archiveQuery);
              pushToast('success', t.viewer.pageUpdated);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onReorderPages={async (docId, token, orderedIndices) => {
            try {
              const updated = await ipc.editDocumentPagesReorder({
                document_id: docId,
                unlock_token: token,
                ordered_page_indices: orderedIndices,
              });
              setSelectedDoc(updated);
              await refreshArchive(archiveQuery);
              pushToast('success', t.viewer.pageUpdated);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onDeleteDocument={async (docId, token) => {
            try {
              await ipc.deleteDocument(docId, token, true);
              setSelectedDoc(null);
              setActiveScreen('archive');
              await refreshArchive(archiveQuery);
              pushToast('success', t.viewer.deleteSuccess);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
        />
      )}

      {pairingOpen && station && qrPayload && (
        <PairingModal
          t={t}
          station={station}
          qrPayload={qrPayload}
          scanners={scanners}
          onClose={() => setPairingOpen(false)}
          onApprove={async (id) => {
            try {
              const updated = await ipc.approveScanner(id);
              setScanners((prev) => prev.map((s) => (s.scanner_id === id ? updated : s)));
              const st = await ipc.getStationState();
              setStation(st);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onKick={async (id) => {
            try {
              const updated = await ipc.kickScanner(id);
              setScanners((prev) => prev.map((s) => (s.scanner_id === id ? updated : s)));
              const st = await ipc.getStationState();
              setStation(st);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onRemove={async (id) => {
            try {
              await ipc.removeScanner(id);
              setScanners((prev) => prev.filter((s) => s.scanner_id !== id));
              const st = await ipc.getStationState();
              setStation(st);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onRotateToken={async () => {
            try {
              const next = await ipc.regeneratePairingToken();
              setQrPayload(next);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
          onRefreshAdb={async () => {
            try {
              await ipc.triggerAdbReverse();
              const st = await ipc.getStationState();
              setStation(st);
            } catch (err) {
              pushToast('danger', formatIpcError(err));
            }
          }}
        />
      )}

      {pinModalMode && (
        <AdminPinModal
          mode={pinModalMode}
          t={t}
          onSubmit={handlePinSubmit}
          onClose={() => setPinModalMode(null)}
        />
      )}

      <ToastStack toasts={toasts} closeLabel={t.common.close} onDismiss={dismissToast} />
    </div>
  );
}
