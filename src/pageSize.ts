import type { PDFDocumentProxy } from './pdf';

const sizes = new WeakMap<PDFDocumentProxy, Map<number, Promise<{ width: number; height: number; rotation: number }>>>();

export function pageSize(pdf: PDFDocumentProxy, page: number) {
  let pages = sizes.get(pdf);
  if (!pages) { pages = new Map(); sizes.set(pdf, pages); }
  let size = pages.get(page);
  if (!size) {
    size = pdf.getPage(page).then(proxy => {
      const viewport = proxy.getViewport({ scale: 1, rotation: 0 });
      return { width: viewport.width, height: viewport.height, rotation: proxy.rotate };
    });
    pages.set(page, size);
    void size.catch(() => pages.delete(page));
  }
  return size;
}
