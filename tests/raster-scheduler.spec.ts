import { expect, test } from '@playwright/test';
import { acquirePageRaster, disposeDocumentRasters } from '../src/pageRaster';
import type { PDFDocumentProxy } from '../src/pdf';

const originalDocument = globalThis.document;
const created: HTMLCanvasElement[] = [];
const pdfs: PDFDocumentProxy[] = [];
test.beforeEach(() => {
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => {
      const canvas = { width: 0, height: 0, getContext: () => ({ isContextLost: () => false }) } as unknown as HTMLCanvasElement;
      created.push(canvas); return canvas;
    },
  } });
});
test.afterEach(async () => {
  for (const pdf of pdfs.splice(0)) disposeDocumentRasters(pdf);
  await new Promise(resolve => setTimeout(resolve, 30));
  created.splice(0);
  Object.defineProperty(globalThis, 'document', { configurable: true, value: originalDocument });
});

function fakePdf(failures = 0) {
  let count = 0, active = 0, maxActive = 0, cancellations = 0;
  const pdf = { getPage: async () => ({
    rotate: 0,
    cleanup: () => true,
    getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }),
    render: () => {
      count++; active++; maxActive = Math.max(maxActive, active);
      let finished = false, reject!: (error: Error) => void;
      const finish = () => { if (!finished) { active--; finished = true; } };
      const promise = new Promise<void>((resolve, no) => {
        reject = no;
        setTimeout(() => {
          if (finished) return;
          finish();
          if (failures-- > 0) { const error = new Error('Unexpected PDF.js cancellation'); error.name = 'RenderingCancelledException'; no(error); }
          else resolve();
        }, 15);
      });
      return { promise, cancel: () => { if (!finished) { cancellations++; finish(); const error = new Error('cancel'); error.name = 'RenderingCancelledException'; reject(error); } } };
    },
  }) } as unknown as PDFDocumentProxy;
  pdfs.push(pdf);
  return { pdf, stats: () => ({ count, maxActive, cancellations }) };
}

test('original and translated views share a raster; cancelling one view does not cancel the other', async () => {
  const source = fakePdf();
  const left = acquirePageRaster(source.pdf, 151, 1.01, 0, true);
  const right = acquirePageRaster(source.pdf, 151, 1.01, 0, true);
  left.release();
  const result = await right.promise;
  expect(result.width).toBeGreaterThan(500);
  expect(source.stats()).toEqual({ count: 1, maxActive: 1, cancellations: 0 });
  right.release();
});

test('a cancellation not requested by the view retries automatically without another zoom or scroll', async () => {
  const source = fakePdf(1);
  const lease = acquirePageRaster(source.pdf, 151, 1.01, 0, true);
  expect((await lease.promise).width).toBeGreaterThan(300);
  expect(source.stats().count).toBe(2);
  lease.release();
});

test('rapid zoom generations are serialized per PDF page and only the latest generation remains', async () => {
  const source = fakePdf();
  let lease = acquirePageRaster(source.pdf, 151, 1, 0, true);
  for (let i = 0; i < 20; i++) {
    lease.release();
    lease = acquirePageRaster(source.pdf, 151, 1 + i / 100, 0, true);
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  expect((await lease.promise).width).toBeGreaterThan(500);
  expect(source.stats().maxActive).toBe(1);
  lease.release();
});

test('repeated failures terminate with an explicit error instead of an unresolved loading promise', async () => {
  const source = fakePdf(10);
  const lease = acquirePageRaster(source.pdf, 151, 1, 0, true);
  await expect(lease.promise).rejects.toThrow('Unexpected PDF.js cancellation');
  expect(source.stats().count).toBe(3);
  lease.release();
});

test('cached raster memory stays bounded after rendering many high-zoom pages', async () => {
  const source = fakePdf();
  for (let page = 1; page <= 25; page++) {
    const lease = acquirePageRaster(source.pdf, page, 3, 0, true);
    await lease.promise; lease.release();
  }
  expect(created.reduce((sum, canvas) => sum + canvas.width * canvas.height * 4, 0)).toBeLessThanOrEqual(48 * 1024 * 1024);
  disposeDocumentRasters(source.pdf);
  expect(created.every(canvas => canvas.width === 0)).toBe(true);
});
