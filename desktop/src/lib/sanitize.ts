import type { Direction } from '../types/domain';

const FORBIDDEN_WINDOWS_CHARS = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;
const RESERVED_NAMES = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

/**
 * Client-side preview matching protocol/spec.md section 7.
 * Rust backend performs authoritative sanitization, traversal guards, and collision numbering.
 */
export function sanitizeSegmentPreview(
  input: string,
  fallback: string,
  maxUtf16Units: number
): string {
  const normalized = input
    .replace(FORBIDDEN_WINDOWS_CHARS, ' ')
    .replace(/\.\./g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[. ]+|[. ]+$/g, '');

  // Truncate on Unicode scalar boundaries and re-trim BEFORE empty-fallback and reserved-name checks
  // so truncation can never expose an empty string or a bare Windows reserved name (e.g. "CON").
  let truncated = '';
  for (const ch of normalized) {
    if (truncated.length + ch.length > maxUtf16Units) break;
    truncated += ch;
  }
  let cleaned = truncated.replace(/[. ]+$/g, '').trim();

  if (!cleaned) return fallback;

  const firstDot = cleaned.indexOf('.');
  const stem = (firstDot >= 0 ? cleaned.slice(0, firstDot) : cleaned).trim();
  if (RESERVED_NAMES.test(stem)) {
    cleaned = `_${cleaned}`;
  }

  return cleaned || fallback;
}

export function buildArchivePathPreview(
  refNumber: string,
  subject: string,
  documentDate: string,
  direction: Direction
): string {
  const datePart = /^\d{4}-\d{2}-\d{2}$/.test(documentDate)
    ? documentDate
    : new Date().toISOString().slice(0, 10);
  const yearMonth = datePart.slice(0, 7);
  const safeRef = sanitizeSegmentPreview(refNumber, 'no-ref', 40);
  const safeSubject = sanitizeSegmentPreview(subject, 'untitled', 100);
  return `${yearMonth}/${direction}/${safeRef} - ${safeSubject} - ${datePart}.pdf`;
}

export function makePagePlaceholderSvg(label: string, accent = '#0A58CA'): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="520" height="720" viewBox="0 0 520 720">
    <rect width="520" height="720" fill="#ffffff"/>
    <rect x="38" y="46" width="144" height="14" rx="4" fill="${accent}" opacity="0.18"/>
    <rect x="38" y="80" width="268" height="10" rx="3" fill="#0F172A" opacity="0.12"/>
    <rect x="38" y="110" width="444" height="2" fill="#0F172A" opacity="0.07"/>
    <rect x="38" y="148" width="408" height="10" rx="3" fill="#0F172A" opacity="0.10"/>
    <rect x="38" y="176" width="436" height="10" rx="3" fill="#0F172A" opacity="0.09"/>
    <rect x="38" y="204" width="352" height="10" rx="3" fill="#0F172A" opacity="0.09"/>
    <rect x="38" y="232" width="420" height="10" rx="3" fill="#0F172A" opacity="0.09"/>
    <rect x="38" y="278" width="444" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="306" width="388" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="334" width="428" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="392" width="196" height="10" rx="3" fill="#0F172A" opacity="0.08"/>
    <rect x="38" y="420" width="436" height="10" rx="3" fill="#0F172A" opacity="0.07"/>
    <rect x="38" y="448" width="320" height="10" rx="3" fill="#0F172A" opacity="0.07"/>
    <rect x="38" y="548" width="150" height="8" rx="3" fill="#0F172A" opacity="0.09"/>
    <circle cx="416" cy="576" r="44" fill="none" stroke="${accent}" stroke-width="2.5" opacity="0.26"/>
    <text x="416" y="581" text-anchor="middle" font-family="sans-serif" font-size="14" font-weight="600" fill="${accent}" opacity="0.62">${label}</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function binaryPayloadToDataUrl(mimeType: string, dataBase64: string): string {
  return `data:${mimeType};base64,${dataBase64}`;
}
