import type { PDFDocumentProxy } from './pdf';
import { beginRender, endRender } from './renderGate';

export interface Raster { canvas: HTMLCanvasElement; width: number; height: number }
export interface RasterLease { promise: Promise<Raster>; release: () => void; prioritize: () => void }
interface DocumentState { jobs: Map<string, Job>; activePages: Set<number>; disposed: boolean }
interface Job {
  pdf: PDFDocumentProxy; document: DocumentState; page: number; scale: number; rotation: number; ratio: number;
  key: string; priority: number; consumers: number; running: boolean; cancelled: boolean;
  promise: Promise<Raster>; resolve: (value: Raster) => void; reject: (error: unknown) => void;
  cancel?: () => void; result?: Raster;
}
const documents = new WeakMap<PDFDocumentProxy, DocumentState>();
const queue: Job[] = [];
const cache = new Map<Job, Raster>();
const CACHE_BYTES = 48 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;
let running = 0, cacheBytes = 0;
const aborted = () => new DOMException('Rendering superseded', 'AbortError');

function stateFor(pdf: PDFDocumentProxy) {
  let state = documents.get(pdf);
  if (!state) { state = { jobs: new Map(), activePages: new Set(), disposed: false }; documents.set(pdf, state); }
  return state;
}
function forget(job: Job) {
  if (job.document.jobs.get(job.key) === job) job.document.jobs.delete(job.key);
  const raster = cache.get(job);
  if (raster) {
    cache.delete(job); cacheBytes -= raster.width * raster.height * 4;
    raster.canvas.width = 0; raster.canvas.height = 0;
  }
}
function trim() {
  for (const [job] of cache) {
    if (cacheBytes <= CACHE_BYTES) break;
    if (!job.consumers) forget(job);
  }
}
function pump() {
  queue.sort((a, b) => a.priority - b.priority);
  while (running < 2) {
    const index = queue.findIndex(job => !job.cancelled && !job.document.disposed && !job.document.activePages.has(job.page));
    if (index < 0) break;
    const [job] = queue.splice(index, 1);
    running++; job.running = true; job.document.activePages.add(job.page);
    void execute(job).finally(() => { running--; job.running = false; job.document.activePages.delete(job.page); pump(); });
  }
}

async function execute(job: Job) {
  beginRender();
  try {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (job.cancelled || job.document.disposed) throw aborted();
      let buffer: HTMLCanvasElement | undefined;
      let proxy: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | undefined;
      let task: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        let cancelWait!: (error: unknown) => void;
        const interrupted = new Promise<never>((_, reject) => { cancelWait = reject; });
        void interrupted.catch(() => {});
        job.cancel = () => { task?.cancel(); cancelWait(aborted()); };
        const deadline = new Promise<never>((_, reject) => {
          timeout = setTimeout(() => { task?.cancel(); reject(new Error('Page rendering timed out')); }, 25_000);
        });
        const page = await Promise.race([job.pdf.getPage(job.page), interrupted, deadline]);
        proxy = page;
        if (job.cancelled) throw aborted();
        const viewport = page.getViewport({ scale: job.scale, rotation: (page.rotate + job.rotation) % 360 });
        const ratio = Math.min(job.ratio, Math.sqrt(MAX_PIXELS / (viewport.width * viewport.height))) * (attempt ? .65 : 1);
        buffer = document.createElement('canvas');
        buffer.width = Math.max(1, Math.ceil(viewport.width * ratio)); buffer.height = Math.max(1, Math.ceil(viewport.height * ratio));
        // Software-backed buffers avoid accumulating GPU surfaces during rapid zoom.
        const context = buffer.getContext('2d', { alpha: false, willReadFrequently: true });
        if (!context) throw new Error('Canvas allocation failed');
        task = page.render({ canvas: buffer, canvasContext: context, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
        await Promise.race([task.promise, interrupted, deadline]);
        if (job.cancelled || job.document.disposed) throw aborted();
        if (context.isContextLost?.()) throw new Error('Canvas context lost');
        const raster = { canvas: buffer, width: buffer.width, height: buffer.height };
        job.result = raster; cache.set(job, raster); cacheBytes += raster.width * raster.height * 4;
        buffer = undefined;
        job.resolve(raster); trim();
        return;
      } catch (error) {
        lastError = error;
        if (job.cancelled || job.document.disposed) throw aborted();
        task?.cancel(); await task?.promise.catch(() => {});
        proxy?.cleanup();
        // An unexpected PDF.js cancellation is recoverable, not a permanent placeholder.
        if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 100 * (attempt + 1)));
      } finally {
        clearTimeout(timeout); job.cancel = undefined;
        if (task && (job.cancelled || !job.result)) { task.cancel(); await task.promise.catch(() => {}); }
        if (buffer) { buffer.width = 0; buffer.height = 0; }
      }
    }
    throw lastError;
  } catch (error) { forget(job); job.reject(error); }
  finally { endRender(); }
}

export function acquirePageRaster(pdf: PDFDocumentProxy, page: number, scale: number, rotation: number, visible: boolean): RasterLease {
  const state = stateFor(pdf), ratio = Math.min(globalThis.devicePixelRatio || 1, 2);
  const key = `${page}:${rotation}:${scale.toFixed(5)}:${ratio}`;
  let job = state.jobs.get(key);
  if (job?.cancelled || (job?.result && (!job.result.canvas.width || job.result.canvas.getContext('2d')?.isContextLost?.()))) { forget(job); job = undefined; }
  if (!job) {
    let resolve!: Job['resolve'], reject!: Job['reject'];
    const promise = new Promise<Raster>((yes, no) => { resolve = yes; reject = no; });
    void promise.catch(() => {});
    job = { pdf, document: state, page, scale, rotation, ratio, key, priority: visible ? 0 : 1, consumers: 0, running: false, cancelled: false, promise, resolve, reject };
    state.jobs.set(key, job); queue.push(job);
  }
  const request = job;
  request.consumers++;
  if (visible) request.priority = 0;
  const cached = cache.get(request);
  if (cached) { cache.delete(request); cache.set(request, cached); }
  let released = false;
  queueMicrotask(pump);
  return {
    promise: request.promise,
    prioritize: () => { request.priority = 0; pump(); },
    release: () => {
      if (released) return; released = true;
      request.consumers--;
      if (!request.consumers && !request.result) {
        request.cancelled = true; request.cancel?.();
        const index = queue.indexOf(request);
        if (index >= 0) { queue.splice(index, 1); forget(request); request.reject(aborted()); }
      }
      trim();
    },
  };
}

export function disposeDocumentRasters(pdf: PDFDocumentProxy) {
  const state = documents.get(pdf);
  if (!state) return;
  state.disposed = true;
  for (const job of [...state.jobs.values()]) { job.cancelled = true; job.cancel?.(); forget(job); job.reject(aborted()); }
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].document === state) queue.splice(i, 1);
  documents.delete(pdf);
}
