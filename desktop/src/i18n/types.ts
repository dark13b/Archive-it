import type { CompressionPreset, Direction, Locale } from '../types/domain';

export interface LocaleMeta {
  code: Locale;
  nativeLabel: string;
  dir: 'rtl' | 'ltr';
}

export const SUPPORTED_LOCALES: Locale[] = ['ar', 'en', 'tr', 'hi', 'zh', 'de', 'es', 'fr'];

export const LOCALE_META: Record<Locale, LocaleMeta> = {
  ar: { code: 'ar', nativeLabel: 'العربية', dir: 'rtl' },
  en: { code: 'en', nativeLabel: 'English', dir: 'ltr' },
  tr: { code: 'tr', nativeLabel: 'Türkçe', dir: 'ltr' },
  hi: { code: 'hi', nativeLabel: 'हिन्दी', dir: 'ltr' },
  zh: { code: 'zh', nativeLabel: '中文', dir: 'ltr' },
  de: { code: 'de', nativeLabel: 'Deutsch', dir: 'ltr' },
  es: { code: 'es', nativeLabel: 'Español', dir: 'ltr' },
  fr: { code: 'fr', nativeLabel: 'Français', dir: 'ltr' },
};

export interface Translations {
  appName: string;
  versionBadge: string;
  stationLabel: string;
  nav: {
    mainAria: string;
    scanSession: string;
    archive: string;
    pairing: string;
  };
  transport: {
    wifi: string;
    usb: string;
    usbActive: string;
    usbStandby: string;
    offline: string;
    connectedCount: (n: number) => string;
  };
  archiveBar: {
    noArchive: string;
    chooseArchive: string;
    switchArchive: string;
    missingAlert: (n: number) => string;
  };
  session: {
    title: string;
    modeAria: string;
    modeIndividual: string;
    modeShared: string;
    sharedTab: string;
    allScannersEmptyTitle: string;
    allScannersEmptyBody: string;
    openPairing: string;
    noPagesTitle: string;
    noPagesBody: string;
    remoteCapture: string;
    remoteCaptureSent: (name: string) => string;
    clearSession: string;
    clearConfirm: string;
    pageCount: (n: number) => string;
    pageIndex: (n: number) => string;
    rotate: string;
    deletePage: string;
    preview: string;
    closePreview: string;
    dragHint: string;
    shortcutsHint: string;
    originScanner: string;
    pendingApprovalBanner: (n: number) => string;
    reviewDevices: string;
  };
  metadata: {
    heading: string;
    subject: string;
    subjectPlaceholder: string;
    refNumber: string;
    refPlaceholder: string;
    date: string;
    direction: string;
    senderEntity: string;
    senderPlaceholder: string;
    recipientEntity: string;
    recipientPlaceholder: string;
    tags: string;
    tagPlaceholder: string;
    addTag: string;
    removeTagAria: (tag: string) => string;
    notes: string;
    notesPlaceholder: string;
    compression: string;
    compressionLabels: Record<CompressionPreset, { title: string; hint: string }>;
    exportImages: string;
    imageFormat: string;
    archiveCta: string;
    archiving: string;
    pathPreview: string;
    validationSubjectRequired: string;
    validationPagesRequired: string;
    validationArchiveRequired: string;
    archivedSuccess: (ref: string) => string;
  };
  directions: Record<Direction, string>;
  directionsShort: Record<Direction, string>;
  archive: {
    title: string;
    searchPlaceholder: string;
    filters: string;
    clearFilters: string;
    refFilter: string;
    subjectFilter: string;
    dateFrom: string;
    dateTo: string;
    directionFilter: string;
    allDirections: string;
    entityFilter: string;
    allEntities: string;
    tagFilter: string;
    allTags: string;
    scannerFilter: string;
    allScanners: string;
    missingOnly: string;
    exportCsv: string;
    exportSuccess: (path: string) => string;
    scanMissing: string;
    docCount: (n: number) => string;
    columns: {
      refNumber: string;
      subject: string;
      direction: string;
      date: string;
      entities: string;
      scanner: string;
      pages: string;
      actions: string;
    };
    missingBadge: string;
    relink: string;
    removeEntry: string;
    reveal: string;
    print: string;
    open: string;
    emptyTitle: string;
    emptyBody: string;
    noArchiveBody: string;
    portableFooter: string;
  };
  viewer: {
    backToArchive: string;
    pagesHeading: (n: number) => string;
    pageLabel: (n: number) => string;
    zoomIn: string;
    zoomOut: string;
    fitPage: string;
    prevPage: string;
    nextPage: string;
    lockedState: string;
    unlockedState: string;
    unlockToEdit: string;
    setupPinFirst: string;
    lockNow: string;
    editMetadata: string;
    saveMetadata: string;
    cancel: string;
    appendFromDisk: string;
    appendFromScanner: string;
    moveEarlier: string;
    moveLater: string;
    deletePage: string;
    deletePageConfirm: (n: number) => string;
    deleteDocument: string;
    deleteDocumentConfirm: string;
    revealExplorer: string;
    printDocument: string;
    attributedTo: string;
    relativePath: string;
    fileMissingTitle: string;
    fileMissingBody: string;
    pdfLoadError: string;
    saveSuccess: string;
    deleteSuccess: string;
    pageUpdated: string;
  };
  pin: {
    setupTitle: string;
    setupBody: string;
    unlockTitle: string;
    unlockBody: string;
    enterPin: string;
    confirmPin: string;
    mismatch: string;
    tooShort: string;
    invalidPin: string;
    confirm: string;
    setupSubmit: string;
    cancel: string;
  };
  pairing: {
    title: string;
    subtitle: string;
    qrHeading: string;
    qrHint: string;
    lanAddress: string;
    tokenLabel: string;
    portLabel: string;
    usbStatus: string;
    copyPayload: string;
    copied: string;
    rotateToken: string;
    scannersHeading: (count: number, max: number) => string;
    capacityFull: string;
    statusPending: string;
    statusApproved: string;
    statusRejected: string;
    statusKicked: string;
    approve: string;
    kick: string;
    noScanners: string;
    lastSeen: string;
    close: string;
    transportWifi: string;
    transportUsb: string;
    idPrefix: string;
  };
  common: {
    loading: string;
    retry: string;
    close: string;
    confirm: string;
    cancel: string;
    save: string;
    delete: string;
    none: string;
    languageMenuAria: string;
    pagesUnit: (n: number) => string;
    bytes: (n: number) => string;
    errorPrefix: string;
  };
}
