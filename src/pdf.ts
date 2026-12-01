import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
export { TextLayer } from 'pdfjs-dist';
export type { PDFDocumentProxy } from 'pdfjs-dist';

GlobalWorkerOptions.workerSrc = workerUrl;

export function loadPdf(data: Uint8Array) {
  return getDocument({
    data, cMapUrl: '/pdfjs/cmaps/', cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/', wasmUrl: '/pdfjs/wasm/', iccUrl: '/pdfjs/iccs/',
  });
}
