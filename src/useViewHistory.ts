import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { OpenDocument } from './Reader';
import { writeStorage } from './storage';

type View = Pick<OpenDocument, 'zoom' | 'rotation' | 'crop'> & { page: number; y: number; x: number; inset?: number };
type History = { back: View[]; forward: View[]; resume?: View };
const sessions = new WeakMap<OpenDocument['pdf'], History>();
const push = (stack: View[], view: View) => { stack.push(view); if (stack.length > 100) stack.shift(); };
const same = (a: View, b: View) => a.page === b.page && Math.abs(a.y - b.y) < .001 && Math.abs(a.x - b.x) < .001
  && a.zoom === b.zoom && a.rotation === b.rotation && JSON.stringify(a.crop ?? null) === JSON.stringify(b.crop ?? null);

export function useViewHistory(doc: OpenDocument, root: RefObject<HTMLDivElement | null>,
  onUpdate: (id: string, changes: Partial<OpenDocument>) => void, onPosition: (page: number) => void,
  synchronize: RefObject<(source?: HTMLElement) => void>) {
  const [session] = useState(() => {
    let value = sessions.get(doc.pdf);
    if (!value) { value = { back: [], forward: [] }; sessions.set(doc.pdf, value); }
    return value;
  });
  const latest = useRef(doc); latest.current = doc;
  const [revision, refresh] = useState(0);
  const anchor = useRef<View | null>(session.resume ?? null);
  const resumed = useRef(!!session.resume);
  const lastGroup = useRef({ name: '', at: 0 });
  const capture = useCallback((): View | undefined => {
    const container = root.current; if (!container) return;
    const top = container.getBoundingClientRect().top;
    const pages = [...container.querySelectorAll<HTMLElement>('[data-page]')];
    let lo = 0, hi = pages.length - 1;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (pages[mid].getBoundingClientRect().bottom <= top + 1) lo = mid + 1; else hi = mid; }
    const sheet = pages[lo]; if (!sheet) return;
    const rect = sheet.getBoundingClientRect(), current = latest.current;
    return { page: Number(sheet.dataset.page), y: (top - rect.top) / Math.max(1, rect.height), x: container.scrollLeft / Math.max(1, rect.width),
      zoom: current.zoom, rotation: current.rotation, crop: current.crop ? [...current.crop] : null };
  }, [root]);
  const record = useCallback((group = '') => {
    const view = capture(); if (!view) return;
    const now = performance.now();
    if (!group || lastGroup.current.name !== group || now - lastGroup.current.at > 450) {
      const previous = session.back.at(-1);
      if (!previous || !same(previous, view)) push(session.back, view);
    }
    session.forward = []; anchor.current = null;
    lastGroup.current = { name: group, at: now }; refresh(n => n + 1);
  }, [capture, session]);
  const restore = useCallback(() => {
    const view = anchor.current, container = root.current;
    if (!view || !container) return false;
    const sheet = container.querySelector<HTMLElement>(`[data-page="${view.page}"]`); if (!sheet) return false;
    const rect = sheet.getBoundingClientRect();
    container.scrollTop += rect.top - container.getBoundingClientRect().top + view.y * rect.height - (view.inset ?? 0);
    container.scrollLeft = view.x * rect.width; synchronize.current(container);
    return true;
  }, [root, synchronize]);
  const travel = useCallback((direction: -1 | 1) => {
    const source = direction < 0 ? session.back : session.forward, destination = direction < 0 ? session.forward : session.back;
    const here = capture(); if (!here || !source.length) return;
    const target = source.pop()!;
    push(destination, here); anchor.current = target; lastGroup.current = { name: '', at: 0 };
    writeStorage(`deeppage.crop:${latest.current.id}`, target.crop ?? null);
    onPosition(target.page);
    onUpdate(latest.current.id, { page: target.page, zoom: target.zoom, rotation: target.rotation, crop: target.crop ?? null });
    refresh(n => n + 1);
  }, [capture, onPosition, onUpdate, session]);
  const navigate = useCallback((target: View) => {
    record(); anchor.current = target;
    onPosition(target.page);
    writeStorage(`deeppage.crop:${latest.current.id}`, target.crop ?? null);
    onUpdate(latest.current.id, { page: target.page, zoom: target.zoom, rotation: target.rotation, crop: target.crop ?? null });
  }, [record, onPosition, onUpdate]);
  useLayoutEffect(() => {
    const container = root.current; if (!container) return;
    let frame = 0;
    const remember = () => { session.resume = capture() ?? session.resume; };
    const invalidate = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { restore(); remember(); }); };
    const release = () => { anchor.current = null; };
    const observer = new ResizeObserver(invalidate);
    observer.observe(container); const stack = container.querySelector('.pages-stack'); if (stack) observer.observe(stack);
    container.addEventListener('scroll', remember, { passive: true });
    document.addEventListener('pointerdown', release, true); document.addEventListener('wheel', release, { passive: true, capture: true });
    return () => {
      remember(); cancelAnimationFrame(frame); observer.disconnect(); container.removeEventListener('scroll', remember);
      document.removeEventListener('pointerdown', release, true); document.removeEventListener('wheel', release, true);
    };
  }, [root, capture, restore, session]);
  useLayoutEffect(() => { restore(); }, [revision, restore]);
  return { record, travel, navigate, restore, resumed: resumed.current, canBack: session.back.length > 0, canForward: session.forward.length > 0,
    release: () => { anchor.current = null; } };
}
