import type { PDFDocumentProxy } from './pdf';

const cache = new WeakMap<PDFDocumentProxy, Map<string, Promise<{ width: number; height: number }>>>();

// Page size in CSS px at scale 1, shared by the original and translated sheets so both always have identical heights.
export function getPageSize(pdf: PDFDocumentProxy, page: number, rotation: number) {
  let pages = cache.get(pdf);
  if (!pages) { pages = new Map(); cache.set(pdf, pages); }
  const key = `${page}:${rotation}`;
  let hit = pages.get(key);
  if (!hit) {
    hit = pdf.getPage(page).then(proxy => {
      const viewport = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + rotation) % 360 });
      return { width: viewport.width, height: viewport.height };
    });
    pages.set(key, hit);
  }
  return hit;
}
