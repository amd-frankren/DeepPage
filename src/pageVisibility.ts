import { useLayoutEffect, useState, type RefObject } from 'react';

export interface PageVisibility { visible: boolean; near: boolean; retained: boolean }
const OUTSIDE: PageVisibility = { visible: false, near: false, retained: false };
type Entry = { element: HTMLElement; notify: (state: PageVisibility) => void; state: PageVisibility };
const roots = new WeakMap<HTMLElement, Viewport>();

// A single geometry-based viewport per scroller. IntersectionObserver notifications can
// describe an intermediate layout while hundreds of page positions change during zoom.
class Viewport {
  entries = new Map<HTMLElement, Entry>();
  private frame = 0;
  private ordered: Entry[] = [];
  private active = new Set<Entry>();
  private observer: ResizeObserver;
  constructor(private root: HTMLElement) {
    this.observer = new ResizeObserver(this.invalidate);
    this.observer.observe(root);
    const stack = root.querySelector('.pages-stack');
    if (stack) this.observer.observe(stack);
    root.addEventListener('scroll', this.invalidate, { passive: true });
    window.addEventListener('resize', this.invalidate);
    window.addEventListener('focus', this.invalidate);
    document.addEventListener('visibilitychange', this.invalidate);
  }
  invalidate = () => { if (!this.frame) this.frame = requestAnimationFrame(this.measure); };
  private measure = () => {
    this.frame = 0;
    const bounds = this.root.getBoundingClientRect();
    const items = this.ordered;
    if (!items.length || !bounds.height || !bounds.width) return;
    const intersects = (rect: DOMRect, margin: number) => rect.bottom > bounds.top - margin && rect.top < bounds.bottom + margin;
    // Page positions are ordered; inspect the visible neighborhood, not every page.
    let low = 0, high = items.length;
    while (low < high) { const mid = (low + high) >>> 1; if (items[mid].element.getBoundingClientRect().bottom < bounds.top - 1800) low = mid + 1; else high = mid; }
    const nextActive = new Set<Entry>();
    for (let i = low; i < items.length; i++) {
      const entry = items[i], rect = entry.element.getBoundingClientRect();
      if (rect.top > bounds.bottom + 1800) break;
      const state = { visible: intersects(rect, 0), near: intersects(rect, 650), retained: intersects(rect, 1800) };
      nextActive.add(entry);
      if (state.visible !== entry.state.visible || state.near !== entry.state.near || state.retained !== entry.state.retained) {
        entry.state = state; entry.notify(state);
      }
    }
    for (const entry of this.active) if (!nextActive.has(entry)) { entry.state = OUTSIDE; entry.notify(OUTSIDE); }
    this.active = nextActive;
  };
  add(element: HTMLElement, notify: Entry['notify']) {
    const entry = { element, notify, state: OUTSIDE };
    this.entries.set(element, entry);
    // Registrations follow React's page order, including re-mounted pages.
    this.ordered = [...this.entries.values()].sort((a, b) => Number(a.element.dataset.page || a.element.dataset.tpage) - Number(b.element.dataset.page || b.element.dataset.tpage));
    this.invalidate();
    return () => {
      this.entries.delete(element); this.active.delete(entry);
      this.ordered = this.ordered.filter(item => item !== entry);
      if (this.entries.size) { this.invalidate(); return; }
      cancelAnimationFrame(this.frame); this.observer.disconnect();
      this.root.removeEventListener('scroll', this.invalidate);
      window.removeEventListener('resize', this.invalidate); window.removeEventListener('focus', this.invalidate);
      document.removeEventListener('visibilitychange', this.invalidate);
      roots.delete(this.root);
    };
  }
}

export function usePageVisibility(host: RefObject<HTMLElement | null>, selector: string, layout: string) {
  const [state, setState] = useState<PageVisibility>(OUTSIDE);
  useLayoutEffect(() => {
    const element = host.current, root = element?.closest<HTMLElement>(selector);
    if (!element || !root) return;
    let viewport = roots.get(root);
    if (!viewport) { viewport = new Viewport(root); roots.set(root, viewport); }
    return viewport.add(element, setState);
  }, [host, selector]);
  useLayoutEffect(() => {
    const root = host.current?.closest<HTMLElement>(selector);
    if (root) roots.get(root)?.invalidate();
  }, [host, selector, layout]);
  return state;
}

export function isPageNear(element: HTMLElement | null, selector: string, margin = 1800) {
  const root = element?.closest<HTMLElement>(selector);
  if (!element || !root) return false;
  const rect = element.getBoundingClientRect(), bounds = root.getBoundingClientRect();
  return !!bounds.height && rect.bottom > bounds.top - margin && rect.top < bounds.bottom + margin;
}
