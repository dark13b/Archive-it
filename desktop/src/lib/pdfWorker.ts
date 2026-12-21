import * as pdfjsLib from 'pdfjs-dist';
// Local bundled worker — zero external CDN dependency
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let configured = false;

export function ensurePdfWorkerConfigured(): typeof pdfjsLib {
  if (!configured) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    configured = true;
  }
  return pdfjsLib;
}
