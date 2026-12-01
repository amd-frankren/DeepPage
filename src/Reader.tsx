import { useI18n } from './i18n';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, AlignJustify, BookOpen, ChevronDown, ChevronLeft, ChevronRight, Columns2, Copy, Crop, FileText, Languages, List, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Plus, RotateCw, Search, Settings as SettingsIcon, Sparkles, X } from 'lucide-react';
import type { PDFDocumentProxy } from './pdf';
import { PdfPage, Thumbnail } from './PdfPage';
import { fileSize, writeStorage } from './storage';
import { cropBox, type PageCrop } from './pageCrop';
import { CropDialog } from './CropDialog';
import { displayBox, pageParagraphs, pageText, peekParagraphs } from './pdfText';
import { aiConfigured, DEFAULT_READER, saveSettings, type Engine, type Settings, type ReaderPreferences } from './settings';
import { TokenDialog } from './TokenDialog';
import { TranslatePane, type ParagraphLink } from './BilingualPane';
import { SelectionTranslate } from './SelectionTranslate';
import { ChatPanel } from './ChatPanel';
import { useViewHistory } from './useViewHistory';
import { resolvePdfDestination, type PdfLinkTarget } from './pdfLinks';

export interface OpenDocument {
  id: string; name: string; path?: string; size: number; pdf: PDFDocumentProxy;
  page: number; zoom: number | 'width' | 'page'; rotation: number; demo?: boolean;
  crop?: PageCrop | null;
}
type OutlineItem = { title: string; dest: unknown; items: OutlineItem[]; url?: string };
type SearchResult = { page: number; snippet: string; count: number };
const PAGE_GUTTER = 4;

export default function Reader({ doc, onUpdate, onOpen, settings, onSettingsChange, onSettingsOpen }: {
  doc: OpenDocument; onUpdate: (id: string, changes: Partial<OpenDocument>) => void; onOpen: () => void;
  settings: Settings; onSettingsChange: (settings: Settings) => void; onSettingsOpen: () => void;
}) {
  const t = useI18n();
  const scroll = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const [sidebar, setSidebar] = useState(settings.reader.sidebarVisible);
  const [panel, setPanel] = useState<'thumbnails' | 'outline' | 'search'>(settings.reader.sidebarPanel);
  const [resizing, setResizing] = useState(false);
  const resizeDrag = useRef<{ x: number; width: number; latest: number } | null>(null);
  const maxSidebarWidth = Math.min(520, Math.max(180, Math.floor(window.innerWidth * .45)));
  const sidebarWidth = Math.min(maxSidebarWidth, settings.reader.sidebarWidth);
  const wheelAnchor = useRef<{ root: HTMLElement; attr: string; page: number; fx: number; fy: number; x: number; y: number } | null>(null);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [outlineOpen, setOutlineOpen] = useState<Record<string, boolean>>({});
  const [baseSize, setBaseSize] = useState({ width: 595, height: 842 });
  const [available, setAvailable] = useState({ width: 800, height: 800 });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [pageInput, setPageInput] = useState(String(doc.page));
  const [info, setInfo] = useState(false);
  const [showCrop, setShowCrop] = useState(false);
  const [linkError, setLinkError] = useState('');
  const destinationRequest = useRef(0);
  const [metadata, setMetadata] = useState<Record<string, unknown>>({});
  const setSettings = onSettingsChange;
  const setShowSettings = (_open: boolean) => onSettingsOpen();
  const [showToken, setShowToken] = useState(false);
  const pendingTranslation = useRef(false);
  const [bilingual, setBilingual] = useState<{ engine: Engine; mode: 'live' | 'view' } | null>(null);
  useEffect(() => {
    if (pendingTranslation.current && aiConfigured(settings)) { pendingTranslation.current = false; setBilingual({ engine: settings.engine, mode: 'live' }); }
    setBilingual(previous => previous && previous.engine !== settings.engine ? { ...previous, engine: settings.engine } : previous);
  }, [settings]);
  const [tool, setTool] = useState<'translate' | 'chat' | null>(null);
  const [chatMounted, setChatMounted] = useState(false);
  const [selectionText, setSelectionText] = useState('');
  const [chatQuote, setChatQuote] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const [bar, setBar] = useState<{ x: number; y: number; text: string } | null>(null);
  const translatePane = useRef<HTMLDivElement>(null);
  const [link, setLink] = useState<ParagraphLink | null>(null);
  const syncLock = useRef(0);
  const syncRef = useRef<(source?: HTMLElement) => void>(() => {});
  const onPaneLayout = useCallback(() => syncRef.current(), []);
  const searchInput = useRef<HTMLInputElement>(null);
  const currentPage = useRef(doc.page);
  const initialPage = useRef(doc.page);
  const pendingJump = useRef<number | null>(doc.page);
  const textCache = useRef(new Map<number, string>());
  const historyPosition = useCallback((page: number) => { currentPage.current = page; setPageInput(String(page)); setLink(null); }, []);
  const history = useViewHistory(doc, scroll, onUpdate, historyPosition, syncRef);
  const historyRef = useRef(history); historyRef.current = history;
  const documentRef = useRef(doc); documentRef.current = doc;
  const changeView = useCallback((changes: Partial<OpenDocument>, group = '') => {
    if (!Object.entries(changes).some(([key, value]) => JSON.stringify(documentRef.current[key as keyof OpenDocument] ?? null) !== JSON.stringify(value ?? null))) return;
    historyRef.current.record(group); pendingJump.current = currentPage.current;
    onUpdate(doc.id, changes);
  }, [doc.id, onUpdate]);
  const rotated = doc.rotation % 180 !== 0;
  const visibleBox = cropBox(doc.crop, doc.rotation);
  const width = (rotated ? baseSize.height : baseSize.width) * (visibleBox[2] - visibleBox[0]);
  const height = (rotated ? baseSize.width : baseSize.height) * (visibleBox[3] - visibleBox[1]);
  const scale = typeof doc.zoom === 'number' ? doc.zoom : doc.zoom === 'width'
    ? Math.max(.2, Math.min(3, (available.width - PAGE_GUTTER * 2) / width))
    : Math.max(.2, Math.min(3, Math.min((available.width - PAGE_GUTTER * 2) / width, (available.height - 64) / height)));

  const availableRef = useRef(available); availableRef.current = available;
  useEffect(() => () => { destinationRequest.current++; }, [doc.pdf]);

  useEffect(() => setSidebar(settings.reader.sidebarVisible), [settings.reader.sidebarVisible]);
  useEffect(() => setPanel(settings.reader.sidebarPanel), [settings.reader.sidebarPanel]);
  useEffect(() => setOutlineOpen({}), [settings.reader.outlineDepth]);

  const updateReaderPreferences = useCallback((patch: Partial<ReaderPreferences>, persist = true) => {
    const next = { ...settingsRef.current, reader: { ...settingsRef.current.reader, ...patch } };
    if (persist) saveSettings(next);
    onSettingsChange(next);
  }, [onSettingsChange]);

  function resizeSidebar(width: number, persist = true) {
    const next = Math.round(Math.max(180, Math.min(maxSidebarWidth, width)));
    if (resizeDrag.current) resizeDrag.current.latest = next;
    updateReaderPreferences({ sidebarWidth: next }, persist);
  }

  function finishResize() {
    if (resizeDrag.current) resizeSidebar(resizeDrag.current.latest);
    resizeDrag.current = null; setResizing(false);
  }

  useEffect(() => {
    let alive = true;
    void doc.pdf.getPage(1).then(page => { if (alive) { const v = page.getViewport({ scale: 1 }); setBaseSize({ width: v.width, height: v.height }); } });
    void doc.pdf.getOutline().then(items => { if (alive) { setOutline((items || []) as OutlineItem[]); setOutlineOpen({}); } }).catch(() => {});
    void doc.pdf.getMetadata().then(data => { if (alive) setMetadata(data.info as Record<string, unknown>); }).catch(() => {});
    return () => { alive = false; };
  }, [doc.pdf]);

  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const measure = () => setAvailable({
      width: Math.min(element.clientWidth, translatePane.current?.clientWidth ?? Infinity),
      height: element.clientHeight,
    });
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    if (translatePane.current) observer.observe(translatePane.current);
    measure();
    return () => observer.disconnect();
  }, [bilingual]);

  const jump = useCallback((page: number, remember = true) => {
    const target = Math.max(1, Math.min(doc.pdf.numPages, Math.round(page) || 1));
    const element = scroll.current?.querySelector<HTMLElement>(`[data-page="${target}"]`);
    if (element && scroll.current) {
      const container = scroll.current;
      const wanted = Math.max(0, Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + element.getBoundingClientRect().top - container.getBoundingClientRect().top - 20));
      if (remember && (Math.abs(wanted - container.scrollTop) > 2 || container.scrollLeft > 2)) historyRef.current.record();
      container.scrollTop = wanted; if (remember) container.scrollLeft = 0;
    }
    if (scroll.current) syncRef.current(scroll.current);
    currentPage.current = target;
    setPageInput(String(target)); onUpdate(doc.id, { page: target });
  }, [doc.id, doc.pdf.numPages, onUpdate]);

  useLayoutEffect(() => {
    if (historyRef.current.restore()) { pendingJump.current = null; wheelAnchor.current = null; return; }
    const page = pendingJump.current ?? currentPage.current;
      const anchor = wheelAnchor.current;
      wheelAnchor.current = null;
      const sheet = anchor?.root.querySelector<HTMLElement>(`[${anchor.attr}="${anchor.page}"]`);
      if (anchor && sheet) {
        const rect = sheet.getBoundingClientRect();
        anchor.root.scrollTop += rect.top + anchor.fy * rect.height - anchor.y;
        anchor.root.scrollLeft += rect.left + anchor.fx * rect.width - anchor.x;
        syncRef.current(anchor.root);
      } else jump(page, false);
      pendingJump.current = null;
  }, [scale, doc.rotation, doc.crop, jump]);

  useEffect(() => { if (!historyRef.current.resumed) jump(initialPage.current, false); }, [jump]);

  useEffect(() => {
    const container = scroll.current;
    if (!container) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pages = [...container.querySelectorAll<HTMLElement>('[data-page]')];
        const center = container.getBoundingClientRect().top + Math.min(container.clientHeight * .3, 250);
        // Binary search through lightweight page placeholders, without rendering distant pages.
        let lo = 0, hi = pages.length - 1;
        while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (pages[mid].getBoundingClientRect().top <= center) lo = mid; else hi = mid - 1; }
        const page = Number(pages[lo]?.dataset.page || 1);
        if (page !== currentPage.current) { currentPage.current = page; setPageInput(String(page)); onUpdate(doc.id, { page }); }
      });
    };
    container.addEventListener('scroll', update, { passive: true });
    return () => { cancelAnimationFrame(frame); container.removeEventListener('scroll', update); };
  }, [doc.id, onUpdate]);

  useEffect(() => {
    const value = query.trim().toLocaleLowerCase();
    if (!value) { setResults([]); setSearching(false); setSearchError(''); return; }
    let cancelled = false;
    setSearching(true); setSearchError(''); setResults([]);
    const timer = setTimeout(() => {
      void (async () => {
        const found: SearchResult[] = [];
        try {
          for (let page = 1; page <= doc.pdf.numPages; page++) {
            if (cancelled) return;
            let text = textCache.current.get(page);
            if (text === undefined) {
              const proxy = await doc.pdf.getPage(page);
              const content = await proxy.getTextContent();
              text = content.items.map(item => 'str' in item ? item.str : '').join(' ');
              textCache.current.set(page, text);
            }
            if (cancelled) return;
            const lower = text.toLocaleLowerCase();
            const index = lower.indexOf(value);
            if (index >= 0) {
              let count = 0, offset = 0;
              while ((offset = lower.indexOf(value, offset)) !== -1) { count++; offset += value.length; }
              found.push({ page, count, snippet: `${index > 30 ? '…' : ''}${text.slice(Math.max(0, index - 30), index + value.length + 70)}…` });
            }
            if (page % 10 === 0 && !cancelled) { setResults([...found]); await new Promise(resolve => setTimeout(resolve, 0)); }
          }
          if (!cancelled) setResults(found);
        } catch { if (!cancelled) setSearchError(t("部分页面无法提取文字，请尝试其他文档。")); }
        finally { if (!cancelled) setSearching(false); }
      })();
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, doc.pdf]);

  const zoomBy = useCallback((delta: number, group = '') => {
    const zoom = Math.max(.25, Math.min(3, Math.round((scale + delta) * 100) / 100));
    if (zoom !== doc.zoom) changeView({ zoom }, group);
  }, [doc.id, doc.zoom, scale, changeView]);

  const wheelActions = useRef({ scale, zoomBy, updateReaderPreferences });
  wheelActions.current = { scale, zoomBy, updateReaderPreferences };
  useEffect(() => {
    const root = body.current;
    if (!root) return;
    let frame = 0, delta = 0;
    let pending: { sidebar: boolean; root: HTMLElement; x: number; y: number } | null = null;
    const wheel = (event: WheelEvent) => {
      const prefs = settingsRef.current.reader;
      const target = event.target instanceof Element ? event.target : null;
      const navigation = target?.closest<HTMLElement>('.document-sidebar');
      const pane = target?.closest<HTMLElement>('.reader-scroll,.pane-scroll');
      const container = navigation || pane;
      if (!container || !event.deltaY) return;
      if (prefs.wheelZoom === 'off') { if (event.ctrlKey || event.metaKey) event.preventDefault(); return; }
      if (prefs.wheelZoom === 'ctrl' && !event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      if (pending && pending.sidebar !== !!navigation) delta = 0;
      pending = { sidebar: !!navigation, root: container, x: event.clientX, y: event.clientY };
      delta += event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? container.clientHeight : 1);
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const item = pending; pending = null;
        const steps = -Math.sign(delta) * Math.min(3, Math.max(1, Math.round(Math.abs(delta) / 100)));
        delta = 0;
        if (!item) return;
        const step = settingsRef.current.reader.zoomStep / 100;
        if (item.sidebar) {
          wheelActions.current.updateReaderPreferences({ sidebarScale: Math.max(.75, Math.min(2, Math.round((settingsRef.current.reader.sidebarScale + steps * step) * 100) / 100)) });
        } else {
          const currentScale = wheelActions.current.scale;
          const nextScale = Math.max(.25, Math.min(3, Math.round((currentScale + steps * step) * 100) / 100));
          if (nextScale === currentScale) return;
          const attr = item.root.classList.contains('pane-scroll') ? 'data-tpage' : 'data-page';
          const sheets = [...item.root.querySelectorAll<HTMLElement>(`[${attr}]`)];
          const sheet = sheets.find(sheet => { const rect = sheet.getBoundingClientRect(); return item.y >= rect.top && item.y <= rect.bottom; });
          if (sheet) {
            const rect = sheet.getBoundingClientRect();
            wheelAnchor.current = { root: item.root, attr, page: Number(sheet.getAttribute(attr)), fx: Math.max(0, Math.min(1, (item.x - rect.left) / rect.width)), fy: Math.max(0, Math.min(1, (item.y - rect.top) / rect.height)), x: item.x, y: item.y };
          }
          wheelActions.current.zoomBy(steps * step, 'wheel');
        }
      });
    };
    root.addEventListener('wheel', wheel, { passive: false });
    return () => { root.removeEventListener('wheel', wheel); cancelAnimationFrame(frame); };
  }, []);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      historyRef.current.release();
      if (document.querySelector('[role="dialog"], .password-modal')) return;
      const editing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLSelectElement || (event.target instanceof HTMLElement && event.target.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'f') {
        event.preventDefault(); setSidebar(true); setPanel('search'); setTimeout(() => searchInput.current?.focus(), 0);
      } else if (mod && ['+', '=', '-', '0'].includes(event.key)) {
        event.preventDefault();
        if (event.key === '0') changeView({ zoom: 'width' }); else zoomBy((event.key === '-' ? -1 : 1) * settings.reader.zoomStep / 100);
      } else if (!editing && !mod && event.altKey && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
        event.preventDefault(); historyRef.current.travel(event.key === 'ArrowLeft' ? -1 : 1);
      } else if (!editing && !mod && !event.altKey && ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); jump(event.key === 'Home' ? 1 : event.key === 'End' ? doc.pdf.numPages : currentPage.current + (['ArrowRight', 'PageDown'].includes(event.key) ? 1 : -1));
      } else if (event.key === 'Escape') setInfo(false);
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [jump, zoomBy, doc.id, doc.pdf.numPages, onUpdate, settings.reader.zoomStep, changeView]);

  useEffect(() => {
    if (!bilingual) { setLink(null); return; }
    const container = scroll.current;
    if (!container) return;
    // Both panes show identically sized pages, so mirroring the scroll offsets keeps every line aligned on screen.
    // Align by page and position inside the page, so any height difference on one side never accumulates over pages.
    const copy = (from: HTMLElement, to: HTMLElement, fromAttr: string, toAttr: string) => {
      const sheets = [...from.querySelectorAll<HTMLElement>(`[${fromAttr}]`)];
      if (!sheets.length) return;
      const fromTop = from.getBoundingClientRect().top;
      let lo = 0, hi = sheets.length - 1;
      while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (sheets[mid].getBoundingClientRect().top - fromTop <= 0) lo = mid; else hi = mid - 1; }
      const source = sheets[lo];
      const target = to.querySelector<HTMLElement>(`[${toAttr}="${source.getAttribute(fromAttr)}"]`);
      if (!target) return;
      const rect = source.getBoundingClientRect();
      const fraction = (fromTop - rect.top) / Math.max(1, rect.height);
      const toRect = target.getBoundingClientRect();
      const wanted = to.scrollTop + (toRect.top - to.getBoundingClientRect().top) + fraction * toRect.height;
      if (Math.abs(to.scrollTop - wanted) > 1) to.scrollTop = wanted;
      if (Math.abs(to.scrollLeft - from.scrollLeft) > 1) to.scrollLeft = from.scrollLeft;
    };
    const expected = new Map<HTMLElement, { top: number; left: number }>();
    const skipEcho = (element: HTMLElement) => {
      const position = expected.get(element);
      if (!position) return false;
      const matches = Math.abs(element.scrollTop - position.top) < 2 && Math.abs(element.scrollLeft - position.left) < 2;
      expected.delete(element);
      return matches;
    };
    const pane = translatePane.current;
    let lastSource: HTMLElement = container;
    let frame = 0;
    const propagate = (source: HTMLElement) => {
      if (!pane) return;
      const target = source === pane ? container : pane;
      copy(source, target, source === pane ? 'data-tpage' : 'data-page', source === pane ? 'data-page' : 'data-tpage');
      expected.set(target, { top: target.scrollTop, left: target.scrollLeft });
    };
    const schedule = (source: HTMLElement) => {
      if (skipEcho(source)) return;
      lastSource = source;
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; propagate(lastSource); });
    };
    const sync = () => schedule(container);
    const onPane = () => { if (pane) schedule(pane); };
    syncRef.current = source => { if (source) lastSource = source; cancelAnimationFrame(frame); frame = 0; propagate(lastSource); };
    container.addEventListener('scroll', sync, { passive: true });
    pane?.addEventListener('scroll', onPane, { passive: true });
    propagate(container);
    return () => { cancelAnimationFrame(frame); container.removeEventListener('scroll', sync); pane?.removeEventListener('scroll', onPane); syncRef.current = () => {}; };
  }, [bilingual]);

  // Selecting a paragraph on either side highlights its counterpart on the other side.
  const revealInPane = useCallback((target: ParagraphLink) => {
    const pane = translatePane.current;
    const element = pane?.querySelector<HTMLElement>(`[data-tpage="${target.page}"] [data-tpara="${target.index}"]`);
    if (!pane || !element) return;
    const paneRect = pane.getBoundingClientRect(), rect = element.getBoundingClientRect();
    if (rect.top < paneRect.top + 40 || rect.bottom > paneRect.bottom - 20) { historyRef.current.record(); pane.scrollTop += rect.top - paneRect.top - paneRect.height * .3; }
  }, []);

  const linkFromPane = useCallback((target: ParagraphLink) => {
    setLink(target);
    const container = scroll.current;
    const sheet = container?.querySelector<HTMLElement>(`[data-page="${target.page}"]`);
    const info = peekParagraphs(doc.pdf, target.page);
    if (!container || !sheet || !info?.paragraphs[target.index]) return;
    const [, t, , b] = displayBox(info.paragraphs[target.index].box, info.rotate + doc.rotation);
    const rect = sheet.getBoundingClientRect(), content = sheet.querySelector<HTMLElement>('.page-content')!.getBoundingClientRect();
    const origin = container.scrollTop - container.getBoundingClientRect().top;
    const top = origin + Math.max(rect.top, Math.min(rect.bottom, content.top + t * content.height));
    const bottom = origin + Math.max(rect.top, Math.min(rect.bottom, content.top + b * content.height));
    if (top < container.scrollTop + 20 || bottom > container.scrollTop + container.clientHeight - 20) {
      syncLock.current = performance.now() + 900;
      historyRef.current.record();
      container.scrollTop = top - container.clientHeight * .3;
    }
  }, [doc.pdf, doc.rotation]);

  async function linkFromOriginal(event: React.MouseEvent) {
    const container = scroll.current;
    if (!bilingual || !container || event.button !== 0) return;
    const selection = window.getSelection();
    let x = event.clientX, y = event.clientY;
    if (selection && !selection.isCollapsed && container.contains(selection.anchorNode)) {
      const first = selection.getRangeAt(0).getClientRects()[0];
      if (first) { x = first.left + Math.min(4, first.width / 2); y = first.top + first.height / 2; }
    }
    const sheet = [...container.querySelectorAll<HTMLElement>('[data-page]')].find(item => { const r = item.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; });
    if (!sheet) { setLink(null); return; }
    const page = Number(sheet.dataset.page);
    const info = await pageParagraphs(doc.pdf, page).catch(() => null);
    if (!info) return;
    const r = sheet.querySelector<HTMLElement>('.page-content')!.getBoundingClientRect();
    const fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
    let best = -1, bestDistance = .03;
    info.paragraphs.forEach((item, index) => {
      const [l, t, rr, b] = displayBox(item.box, info.rotate + doc.rotation);
      if (rr <= l || b <= t) return;
      const distance = Math.hypot(Math.max(l - fx, 0, fx - rr), Math.max(t - fy, 0, fy - b));
      if (distance < bestDistance) { best = index; bestDistance = distance; }
    });
    if (best < 0) { setLink(null); return; }
    const target = { page, index: best };
    setLink(target);
    requestAnimationFrame(() => revealInPane(target));
  }

  const linkBox = (() => {
    if (!link) return null;
    const info = peekParagraphs(doc.pdf, link.page);
    const paragraph = info?.paragraphs[link.index];
    return paragraph && paragraph.box[2] > paragraph.box[0] ? displayBox(paragraph.box, info.rotate + doc.rotation) : null;
  })();

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('mousedown', close);
    window.addEventListener('blur', close);
    document.addEventListener('keydown', key);
    scroll.current?.addEventListener('scroll', close, { passive: true });
    const element = scroll.current;
    return () => {
      window.removeEventListener('mousedown', close); window.removeEventListener('blur', close);
      document.removeEventListener('keydown', key); element?.removeEventListener('scroll', close);
    };
  }, [menu]);

  useEffect(() => {
    if (!bar) return;
    const hide = () => setBar(null);
    const element = scroll.current;
    window.addEventListener('mousedown', hide);
    window.addEventListener('blur', hide);
    window.addEventListener('resize', hide);
    element?.addEventListener('scroll', hide, { passive: true });
    return () => { window.removeEventListener('mousedown', hide); window.removeEventListener('blur', hide); window.removeEventListener('resize', hide); element?.removeEventListener('scroll', hide); };
  }, [bar]);

  function cleanSelection(value: string) { return value.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 8000); }
  function showSelectionBar(event: React.MouseEvent) {
    if (event.button !== 0) return;
    setTimeout(() => {
      const selection = window.getSelection();
      const text = cleanSelection(selection?.toString() || '');
      if (!selection || !selection.rangeCount || !text || !scroll.current?.contains(selection.anchorNode)) { setBar(null); return; }
      const rects = selection.getRangeAt(0).getClientRects();
      const last = rects[rects.length - 1] || selection.getRangeAt(0).getBoundingClientRect();
      const width = 132, height = 36;
      const below = last.top < height + 12;
      setBar({ text, x: Math.max(8, Math.min(last.right - width / 2, window.innerWidth - width - 8)), y: below ? last.bottom + 8 : last.top - height - 8 });
    }, 0);
  }

  function openContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    const text = (window.getSelection()?.toString() || '').replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 8000);
    setMenu({ x: Math.min(event.clientX, window.innerWidth - 210), y: Math.min(event.clientY, window.innerHeight - 230), text });
  }
  const ready = aiConfigured(settings);
  function toggleTranslation() {
    if (bilingual) { setBilingual(null); return; }
    if (settings.engine === 'ai' && !ready) { pendingTranslation.current = true; setShowToken(true); return; }
    setBilingual({ engine: settings.engine, mode: 'live' });
  }
  const openAiSetup = () => ready ? setShowSettings(true) : setShowToken(true);
  function showTool(next: 'translate' | 'chat') { setTool(next); if (next === 'chat') { setChatMounted(true); if (!ready) setShowToken(true); } }
  function translateSelection(text: string) { setSelectionText(text); showTool('translate'); }
  async function translateCurrentPage() {
    const text = await pageText(doc.pdf, doc.page).catch(() => '');
    translateSelection(text || t("(此页没有可提取的文字)"));
  }
  function askAi(text: string) { setChatQuote(text); showTool('chat'); }

  async function goOutline(item: OutlineItem) { await goPdfLink({ dest: item.dest }); }
  async function goPdfLink(target: PdfLinkTarget) {
    setLinkError('');
    if (!target.dest && target.action) {
      if (target.action === 'GoBack' || target.action === 'GoForward') { historyRef.current.travel(target.action === 'GoBack' ? -1 : 1); return; }
      const pages: Record<string, number> = { NextPage: currentPage.current + 1, PrevPage: currentPage.current - 1, FirstPage: 1, LastPage: doc.pdf.numPages };
      if (target.action in pages) jump(pages[target.action]);
      return;
    }
    const request = ++destinationRequest.current, rotation = documentRef.current.rotation;
    try {
      const destination = await resolvePdfDestination(doc.pdf, target.dest, rotation);
      if (request !== destinationRequest.current || rotation !== documentRef.current.rotation || !scroll.current) return;
      const current = documentRef.current, area = availableRef.current;
      let crop = current.crop ?? null, bounds = cropBox(crop, rotation);
      const positioned = !['Fit', 'FitB'].includes(destination.kind);
      if (positioned && (((destination.kind === 'XYZ' || destination.kind === 'FitR') && (destination.x < bounds[0] || destination.x > bounds[2])) || destination.y < bounds[1] || destination.y > bounds[3])) { crop = null; bounds = [0, 0, 1, 1]; }
      let zoom = destination.zoom ?? current.zoom;
      if (destination.kind === 'Fit' || destination.kind === 'FitB') zoom = Math.min((area.width - PAGE_GUTTER * 2) / (destination.width * (bounds[2] - bounds[0])), (area.height - 40) / (destination.height * (bounds[3] - bounds[1])));
      else if (destination.kind === 'FitH' || destination.kind === 'FitBH') zoom = (area.width - PAGE_GUTTER * 2) / (destination.width * (bounds[2] - bounds[0]));
      else if (destination.kind === 'FitV' || destination.kind === 'FitBV') zoom = (area.height - 40) / (destination.height * (bounds[3] - bounds[1]));
      else if (destination.rect) zoom = Math.min((area.width - PAGE_GUTTER * 2) / destination.rect[2], (area.height - 40) / destination.rect[3]);
      if (typeof zoom === 'number') zoom = Math.max(.2, Math.min(3, zoom));
      historyRef.current.navigate({ page: destination.page, rotation, crop, zoom,
        x: positioned ? Math.max(0, (destination.x - bounds[0]) / (bounds[2] - bounds[0])) : 0,
        y: positioned ? Math.max(0, (destination.y - bounds[1]) / (bounds[3] - bounds[1])) : 0, inset: 20 });
    } catch (error) { if (request === destinationRequest.current) setLinkError(error instanceof Error ? error.message : t('文档链接跳转失败')); }
  }
  function renderOutline(items: OutlineItem[], depth = 0, path = ''): React.ReactNode {
    return items.map((item, index) => {
      const key = `${path}/${index}`;
      const children = item.items || [];
      const hasChildren = children.length > 0;
      const defaultOpen = settings.reader.outlineDepth === 'all' || depth < settings.reader.outlineDepth;
      const open = hasChildren && (outlineOpen[key] ?? defaultOpen);
      const toggle = () => setOutlineOpen(previous => {
        const next = { ...previous, [key]: !open };
        const descendants = (items: OutlineItem[], parent: string) => items.forEach((child, childIndex) => {
          const childKey = `${parent}/${childIndex}`;
          next[childKey] = !open && settings.reader.outlineExpansion === 'subtree';
          descendants(child.items || [], childKey);
        });
        descendants(children, key);
        return next;
      });
      return <div key={key}>
        <div className="outline-row" style={{ paddingLeft: 8 + depth * 14 * settings.reader.sidebarScale }}>
          {hasChildren
            ? <button className="outline-toggle" aria-label={`${open ? t("折叠") : t("展开")} ${item.title}`} aria-expanded={open} onClick={toggle}><ChevronRight size={13 * settings.reader.sidebarScale} className={open ? 'open' : ''} /></button>
            : <span className="outline-toggle spacer" />}
          <button className="outline-item" onClick={() => void goOutline(item)} disabled={!item.dest}><span>{item.title || t("未命名章节")}</span></button>
        </div>
        {open && renderOutline(children, depth + 1, key)}
      </div>;
    });
  }

  return <div className={`reader${resizing ? ' resizing' : ''}`} onPointerDownCapture={() => { destinationRequest.current++; }} onKeyDownCapture={() => { destinationRequest.current++; }}>
    <div className="reader-toolbar">
      <div className="toolbar-group">
        <button className={`icon-button ${sidebar ? 'selected' : ''}`} title={t("显示 / 隐藏侧边栏")} aria-label={t("显示或隐藏侧边栏")} onClick={() => setSidebar(!sidebar)}>{sidebar ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}</button>
        <span className="toolbar-divider" />
        <button className="icon-button" title={t("上一页")} aria-label={t("上一页")} disabled={doc.page <= 1} onClick={() => jump(doc.page - 1)}><ChevronLeft size={18} /></button>
        <form className="page-control" onSubmit={event => { event.preventDefault(); jump(Number(pageInput)); }}>
          <input aria-label={t("当前页码")} value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => { if (Number(pageInput) !== currentPage.current) jump(Number(pageInput)); }} inputMode="numeric" /><span>/ {doc.pdf.numPages}</span>
        </form>
        <button className="icon-button" title={t("下一页")} aria-label={t("下一页")} disabled={doc.page >= doc.pdf.numPages} onClick={() => jump(doc.page + 1)}><ChevronRight size={18} /></button>
      </div>
      <div className="toolbar-group zoom-tools">
        <button className="icon-button" aria-label={t("缩小")} title={t("缩小 (Ctrl −)")} onClick={() => zoomBy(-settings.reader.zoomStep / 100)} disabled={scale <= .25}><Minus size={17} /></button>
        <div className="zoom-select"><select aria-label={t("缩放比例")} value={typeof doc.zoom === 'number' ? doc.zoom : doc.zoom} onChange={event => changeView({ zoom: ['width', 'page'].includes(event.target.value) ? event.target.value as 'width' | 'page' : Number(event.target.value) })}>
          {typeof doc.zoom === 'number' && ![.5, .75, 1, 1.25, 1.5, 2, 3].includes(doc.zoom) && <option value={doc.zoom}>{Math.round(doc.zoom * 100)}%</option>}
          <option value="width">{t("适合宽度")}</option><option value="page">{t("适合页面")}</option>
          {[.5, .75, 1, 1.25, 1.5, 2, 3].map(value => <option value={value} key={value}>{value * 100}%</option>)}
        </select><ChevronDown size={12} /></div>
        <button className="icon-button" aria-label={t("放大")} title={t("放大 (Ctrl +)")} onClick={() => zoomBy(settings.reader.zoomStep / 100)} disabled={scale >= 3}><Plus size={17} /></button>
        <span className="toolbar-divider" />
        <button className={`icon-button ${doc.zoom === 'page' ? 'selected' : ''}`} title={t("适合页面")} aria-label={t("适合页面")} onClick={() => { if (doc.zoom !== 'page') changeView({ zoom: 'page' }); }}><Maximize size={17} /></button>
        <button className="icon-button" title={t("顺时针旋转")} aria-label={t("旋转页面")} onClick={() => changeView({ rotation: (doc.rotation + 90) % 360 })}><RotateCw size={17} /></button>
        <span className="toolbar-divider" />
        <button className="icon-button" title={t('上一视图 (Alt + ←)')} aria-label={t('上一视图')} aria-keyshortcuts="Alt+ArrowLeft" disabled={!history.canBack} onClick={() => history.travel(-1)}><ArrowLeft size={17} /></button>
        <button className="icon-button" title={t('下一视图 (Alt + →)')} aria-label={t('下一视图')} aria-keyshortcuts="Alt+ArrowRight" disabled={!history.canForward} onClick={() => history.travel(1)}><ArrowRight size={17} /></button>
      </div>
      <div className="toolbar-group"><button className="icon-button" title={t("文档内搜索 (Ctrl F)")} aria-label={t("搜索文档")} onClick={() => { setSidebar(true); setPanel('search'); setTimeout(() => searchInput.current?.focus(), 0); }}><Search size={18} /></button>
        <button className={`icon-button ${bilingual ? 'selected' : ''}`} title={t("翻译全文（原文 / 中文并列）")} aria-label={t("翻译全文")} onClick={toggleTranslation}><Languages size={18} /></button>
        <button className={`icon-button ${tool === 'chat' ? 'selected' : ''}`} title={t("AI 对话")} aria-label={t("AI 对话")} onClick={() => tool === 'chat' ? setTool(null) : showTool('chat')}><Sparkles size={17} /></button>
        <button className={`icon-button ${doc.crop ? 'selected' : ''}`} title={t('显示区域')} aria-label={t('显示区域')} aria-pressed={!!doc.crop} onClick={() => { setBar(null); setMenu(null); setShowCrop(true); }}><Crop size={17} /></button>
        <button className="icon-button" title={t("翻译与 AI 设置")} aria-label={t("翻译与 AI 设置")} onClick={() => setShowSettings(true)}><SettingsIcon size={16} /></button>
        <button className={`icon-button ${info ? 'selected' : ''}`} title={t("文档信息")} aria-label={t("文档信息")} onClick={() => setInfo(!info)}><FileText size={17} /></button></div>
    </div>
    <div className="reader-body" ref={body} style={{ '--page-gutter': `${PAGE_GUTTER}px` } as React.CSSProperties}>
      {sidebar && <aside className="document-sidebar" style={{ width: sidebarWidth, minWidth: sidebarWidth, '--sidebar-scale': settings.reader.sidebarScale } as React.CSSProperties}>
        <div className="sidebar-tabs">
          <button title={t("文档目录")} aria-label={t("文档目录")} className={panel === 'outline' ? 'active' : ''} onClick={() => setPanel('outline')}><List size={18} /></button>
          <button title={t("缩略图")} aria-label={t("缩略图")} className={panel === 'thumbnails' ? 'active' : ''} onClick={() => setPanel('thumbnails')}><Columns2 size={17} /></button>
          <button title={t("搜索")} aria-label={t("搜索面板")} className={panel === 'search' ? 'active' : ''} onClick={() => setPanel('search')}><Search size={17} /></button>
        </div>
        <div className="sidebar-heading">{panel === 'thumbnails' ? t("页面预览") : panel === 'outline' ? t("文档目录") : t("全文搜索")}<span>{panel === 'thumbnails' ? t(`${doc.pdf.numPages} 页`) : ''}</span></div>
        {panel === 'search' && <div className="search-box"><Search size={15} /><input ref={searchInput} placeholder={t("搜索文档内容…")} aria-label={t("搜索关键词")} value={query} onChange={event => setQuery(event.target.value)} />{query && <button aria-label={t("清空搜索")} onClick={() => setQuery('')}><X size={13} /></button>}</div>}
        <div className={`sidebar-content ${panel}`}>
          {panel === 'outline' && (outline.length ? renderOutline(outline) : <div className="sidebar-empty"><BookOpen size={28} /><p>{t("这份文档没有目录")}</p><small>{t("可以切换到缩略图快速跳转")}</small></div>)}
          {panel === 'thumbnails' && Array.from({ length: doc.pdf.numPages }, (_, index) => <Thumbnail key={index + 1} pdf={doc.pdf} page={index + 1} scale={settings.reader.sidebarScale} active={doc.page === index + 1} onClick={() => jump(index + 1)} />)}
          {panel === 'search' && <>
            <div className="search-summary">{searching ? t("正在搜索…") : query.trim() ? t(`找到 ${results.reduce((sum, item) => sum + item.count, 0)} 处匹配 · ${results.length} 页`) : t("输入关键词，查找文档中的文字")}</div>
            {searchError && <p className="search-summary">{searchError}</p>}
            {results.map(result => <button key={result.page} className={`search-result ${doc.page === result.page ? 'active' : ''}`} onClick={() => jump(result.page)}><strong>{t(`第 ${result.page} 页`)}<span>{result.count}{t("处")}</span></strong><p>{result.snippet}</p></button>)}
            {!searching && query.trim() && !results.length && <div className="sidebar-empty"><Search size={28} /><p>{t("没有找到匹配内容")}</p><small>{t("扫描件需要 OCR 才能搜索文字")}</small></div>}
          </>}
        </div>
        <div className="sidebar-footer"><AlignJustify size={13} />{t("连续滚动阅读")}</div>
        <div className="sidebar-resizer" role="separator" aria-label={t('调整左侧栏宽度')} aria-orientation="vertical" aria-valuemin={180} aria-valuemax={maxSidebarWidth} aria-valuenow={sidebarWidth} tabIndex={0} title={t('拖动调整宽度，双击恢复默认')}
          onPointerDown={event => { if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); resizeDrag.current = { x: event.clientX, width: sidebarWidth, latest: sidebarWidth }; setResizing(true); }}
          onPointerMove={event => { if (resizeDrag.current) resizeSidebar(resizeDrag.current.width + event.clientX - resizeDrag.current.x, false); }}
          onPointerUp={event => { finishResize(); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }}
          onPointerCancel={finishResize} onLostPointerCapture={finishResize}
          onDoubleClick={() => resizeSidebar(DEFAULT_READER.sidebarWidth)}
          onKeyDown={event => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); event.stopPropagation(); resizeSidebar(event.key === 'Home' ? DEFAULT_READER.sidebarWidth : event.key === 'End' ? maxSidebarWidth : sidebarWidth + (event.key === 'ArrowRight' ? 10 : -10)); }} />
      </aside>}
      <main className="reader-scroll" ref={scroll} aria-label={t("PDF 阅读区域")} onContextMenu={event => { setBar(null); openContextMenu(event); }} onMouseUp={event => { showSelectionBar(event); void linkFromOriginal(event); }}>
        <div className="pages-stack">
          {Array.from({ length: doc.pdf.numPages }, (_, index) => <PdfPage key={index + 1} pdf={doc.pdf} page={index + 1} scale={scale} rotation={doc.rotation} baseSize={baseSize} query={query} crop={doc.crop} onNavigate={goPdfLink} highlight={link?.page === index + 1 ? linkBox : null} />)}
          <div className="document-end"><BookOpen size={16} /><span>{t("已到文档末尾")}</span><button onClick={() => jump(1)}>{t("回到首页 ↑")}</button></div>
        </div>
      </main>
      {bilingual && <TranslatePane key={`${bilingual.mode}:${bilingual.engine}:${settings.ai.baseUrl}:${settings.ai.model}`} pdf={doc.pdf} engine={bilingual.engine} mode={bilingual.mode} tick={0} settings={settings} scale={scale} rotation={doc.rotation} baseSize={baseSize} crop={doc.crop} currentPage={currentPage} paneRef={translatePane} link={link} onLink={linkFromPane} onLayout={onPaneLayout} onSettings={onSettingsOpen} onClose={() => setBilingual(null)} />}
      <aside className="tool-panel" hidden={!tool}>
        <div className="tool-tabs">
          <button className={tool === 'translate' ? 'active' : ''} onClick={() => showTool('translate')}><Languages size={14} />{t("翻译")}</button>
          <button className={tool === 'chat' ? 'active' : ''} onClick={() => showTool('chat')}><Sparkles size={14} />{t("AI 对话")}</button>
          <button className="icon-button" aria-label={t("关闭面板")} title={t("关闭面板")} onClick={() => setTool(null)}><X size={16} /></button>
        </div>
        <div className="tool-pane" hidden={tool !== 'translate'}>
          {selectionText ? <SelectionTranslate text={selectionText} settings={settings} onSettings={openAiSetup} onClose={() => { setSelectionText(''); setTool(null); }} />
            : <div className="chat-empty"><Languages size={28} /><p>{t("选中文字后右键翻译")}</p><small>{t("也可以在阅读区右键选择“翻译当前页”，或点击工具栏的翻译按钮翻译全文。")}</small></div>}
        </div>
        <div className="tool-pane" hidden={tool !== 'chat'}>
          {chatMounted && <ChatPanel pdf={doc.pdf} docName={doc.name} page={doc.page} quote={chatQuote} onClearQuote={() => setChatQuote('')} settings={settings} onSettings={openAiSetup} onJump={jump} />}
        </div>
      </aside>
      {info && <aside className="info-panel"><div className="info-heading">{t("文档信息")}<button className="icon-button" aria-label={t("关闭文档信息")} onClick={() => setInfo(false)}><X size={16} /></button></div><FileText size={36} className="info-icon" /><h3>{doc.name}</h3>
        <dl><dt>{t("页数")}</dt><dd>{doc.pdf.numPages}{t("页")}</dd><dt>{t("文件大小")}</dt><dd>{fileSize(doc.size)}</dd><dt>{t("作者")}</dt><dd>{String(metadata.Author || t("未提供"))}</dd><dt>{t("标题")}</dt><dd>{String(metadata.Title || t("未提供"))}</dd><dt>{t("位置")}</dt><dd>{doc.path || (doc.demo ? t("内置阅读指南") : t("通过浏览器打开"))}</dd></dl><button className="secondary-button" onClick={onOpen}>{t("打开其他文档")}</button></aside>}
    </div>
    {bar && !menu && <div className="selection-bar" style={{ left: bar.x, top: bar.y }} role="toolbar" aria-label={t("选中文字快捷操作")} onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}>
      <button title={t("复制")} aria-label={t("复制选中文字")} onClick={() => { void navigator.clipboard?.writeText(bar.text); setBar(null); }}><Copy size={15} /></button>
      <button title={t("翻译")} aria-label={t("翻译选中文字")} onClick={() => { translateSelection(bar.text); setBar(null); }}><Languages size={15} /></button>
      <button title={t("问 AI")} aria-label={t("引用选中内容问 AI")} onClick={() => { askAi(bar.text); setBar(null); }}><Sparkles size={15} /></button>
    </div>}
    {menu && <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu" onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}>
      {menu.text ? <>
        <div className="menu-quote">{menu.text.length > 60 ? `${menu.text.slice(0, 60)}…` : menu.text}</div>
        <button role="menuitem" onClick={() => { translateSelection(menu.text); setMenu(null); }}><Languages size={14} />{t("翻译选中文字")}</button>
        <button role="menuitem" onClick={() => { askAi(menu.text); setMenu(null); }}><Sparkles size={14} />{t("引用选中内容问 AI")}</button>
        <button role="menuitem" onClick={() => { void navigator.clipboard?.writeText(menu.text); setMenu(null); }}><Copy size={14} />{t("复制")}</button>
        <div className="menu-sep" />
      </> : <button role="menuitem" onClick={() => { void translateCurrentPage(); setMenu(null); }}><Languages size={14} />{t("翻译当前页")}</button>}
      <button role="menuitem" onClick={() => { setMenu(null); toggleTranslation(); }}><Languages size={14} />{bilingual ? t("关闭并列翻译") : t("翻译全文（并列显示）")}</button>
      <button role="menuitem" onClick={() => { setMenu(null); showTool('chat'); }}><Sparkles size={14} />{t("AI 对话")}</button>
    </div>}
    {linkError && <div className="toast" role="alert"><span>{t(linkError)}</span><button className="icon-button" aria-label={t('关闭提示')} onClick={() => setLinkError('')}><X size={16} /></button></div>}
    {showToken && <TokenDialog settings={settings} onSave={next => { setSettings(next); if (pendingTranslation.current && aiConfigured(next)) { pendingTranslation.current = false; setBilingual({ engine: next.engine, mode: 'live' }); } }} onClose={() => { setShowToken(false); pendingTranslation.current = false; }} />}
    {showCrop && <CropDialog pdf={doc.pdf} page={currentPage.current} rotation={doc.rotation} crop={doc.crop} onClose={() => setShowCrop(false)} onApply={crop => {
      pendingJump.current = currentPage.current;
      writeStorage(`deeppage.crop:${doc.id}`, crop);
      changeView({ crop, zoom: 'width' }); setShowCrop(false);
    }} />}
  </div>;
}
