import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy } from './pdf';
import { acquirePageRaster, type RasterLease } from './pageRaster';
import { isPageNear, usePageVisibility } from './pageVisibility';

export function usePageRaster(pdf: PDFDocumentProxy, page: number, scale: number, rotation: number, host: RefObject<HTMLDivElement | null>, selector: string, layout: string) {
  const surface = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const visibility = usePageVisibility(host, selector, layout);
  const [ready, setReady] = useState(false), [error, setError] = useState(false), [painted, setPainted] = useState(0);
  const [version, setVersion] = useState(0);
  const lease = useRef<RasterLease | null>(null);
  const retry = useCallback(() => setVersion(value => value + 1), []);
  const clear = useCallback(() => {
    surface.current?.replaceChildren();
    if (canvas.current) { canvas.current.width = 0; canvas.current.height = 0; canvas.current = null; }
    setReady(false);
  }, []);
  const recover = useCallback((event?: Event) => { event?.preventDefault(); retry(); }, [retry]);
  useEffect(() => {
    if (!visibility.near && !visibility.visible) return;
    let cancelled = false;
    setError(false);
    const request = acquirePageRaster(pdf, page, scale, rotation, visibility.visible);
    lease.current = request;
    void request.promise.then(raster => {
      if (cancelled || !surface.current) return;
      const next = document.createElement('canvas');
      next.width = raster.width; next.height = raster.height;
      next.style.cssText = 'width:100%;height:100%;display:block';
      const context = next.getContext('2d', { alpha: false, willReadFrequently: true });
      if (!context) throw new Error('Canvas allocation failed');
      context.drawImage(raster.canvas, 0, 0);
      next.addEventListener('contextlost', recover);
      next.addEventListener('contextrestored', recover);
      const previous = canvas.current;
      surface.current.replaceChildren(next); canvas.current = next;
      if (previous) { previous.removeEventListener('contextlost', recover); previous.removeEventListener('contextrestored', recover); previous.width = 0; previous.height = 0; }
      setReady(true); setPainted(value => value + 1);
    }).catch(() => { if (!cancelled) setError(true); })
      .finally(() => request.release());
    return () => { cancelled = true; request.release(); if (lease.current === request) lease.current = null; };
  }, [pdf, page, scale, rotation, visibility.near, version, recover]);
  useEffect(() => { if (visibility.visible) lease.current?.prioritize(); }, [visibility.visible]);
  useEffect(() => {
    if (visibility.retained) return;
    const timer = setTimeout(() => { if (!isPageNear(host.current, selector)) clear(); }, 900);
    return () => clearTimeout(timer);
  }, [visibility.retained, host, selector, clear]);
  useEffect(() => {
    if (!visibility.visible) return;
    // Repair a cleared/lost presentation surface even when no scroll or zoom follows it.
    const timer = setInterval(() => {
      const target = canvas.current;
      if (ready && (!target?.width || !target.height || target.getContext('2d')?.isContextLost?.())) retry();
    }, 1000);
    return () => clearInterval(timer);
  }, [visibility.visible, ready, retry]);
  useEffect(() => () => {
    const target = canvas.current;
    if (target) { target.removeEventListener('contextlost', recover); target.removeEventListener('contextrestored', recover); target.width = 0; target.height = 0; }
  }, [recover]);
  return { surface, canvas, ready, error, retry, painted, visibility };
}
