import { useI18n } from './i18n';
import { Languages, LoaderCircle, Pause, Play, RotateCw, Settings as SettingsIcon, X } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy } from './pdf';
import type { Usage } from './llm';
import { pageParagraphs, displayBox, type PageParagraphs } from './pdfText';
import { usePageRaster } from './usePageRaster';
import { getPageSize } from './pageSize';
import { estimateTokens, formatTokens, type Engine, type Settings } from './settings';
import { translateParagraphs, translationPromptTokens } from './translate';
import { resultsFor, translationKey } from './translateCache';
import { whenRenderIdle } from './renderGate';
import { cropBox, pageFrame, type PageCrop } from './pageCrop';

// Live preview translates only a window around the reader; the full-document job fills the cache for "view".
const WINDOW_BEHIND = 1, WINDOW_AHEAD = 3;

type PageState = { status: 'wait' | 'loading' | 'done' | 'error'; texts?: string[]; error?: string };
export interface ParagraphLink { page: number; index: number }

export function TranslatePane({ pdf, engine, mode, tick, settings, scale, rotation, baseSize, currentPage, paneRef, link, onLink, onLayout, onSettings, onClose, crop }: {
  pdf: PDFDocumentProxy; engine: Engine; mode: 'live' | 'view'; tick: number; settings: Settings; scale: number; rotation: number;
  baseSize: { width: number; height: number }; currentPage: RefObject<number>;
  paneRef: RefObject<HTMLDivElement | null>; link: ParagraphLink | null; onLink: (link: ParagraphLink) => void;
  onLayout: () => void; onSettings: () => void; onClose: () => void;
  crop?: PageCrop | null;
}) {
  const t = useI18n();
  const [pages, setPages] = useState<PageState[]>(() => Array.from({ length: pdf.numPages }, (_, index) => {
    const cached = resultsFor(pdf).get(translationKey(engine, index + 1, settings));
    return cached === undefined ? { status: 'wait' } : { status: 'done', texts: cached };
  }));
  const [paused, setPaused] = useState(false);
  const [version, setVersion] = useState(0);
  const [halted, setHalted] = useState('');
  const [usage, setUsage] = useState({ prompt: 0, completion: 0 });
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  // Pick up pages translated by the background full-document job.
  useEffect(() => {
    const cache = resultsFor(pdf);
    setPages(prev => prev.map((state, index) => {
      if (state.status === 'done') return state;
      const cached = cache.get(translationKey(engine, index + 1, settings));
      return cached ? { status: 'done', texts: cached } : state;
    }));
  }, [pdf, engine, tick]);

  useEffect(() => {
    if (paused || mode !== 'live') return;
    const controller = new AbortController();
    const cache = resultsFor(pdf);
    const claimed = new Set<number>();
    const patch = (page: number, state: PageState) => setPages(prev => { const next = prev.slice(); next[page - 1] = state; return next; });
    // Work on the untranslated page closest to the reader, current page first, within a small window.
    const next = () => {
      const center = currentPage.current || 1;
      for (let distance = 0; distance <= WINDOW_AHEAD; distance++) {
        for (const page of distance ? [center + distance, center - distance] : [center]) {
          if (distance > WINDOW_AHEAD || (page < center && center - page > WINDOW_BEHIND)) continue;
          if (page >= 1 && page <= pdf.numPages && !claimed.has(page) && !cache.has(translationKey(engine, page, settings))) return page;
        }
      }
      return 0;
    };
    let failed = false;
    setHalted('');
    const worker = async () => {
      while (!failed && !controller.signal.aborted) {
        const page = next();
        if (!page) { await new Promise(resolve => setTimeout(resolve, 250)); continue; }
        claimed.add(page);
        patch(page, { status: 'loading' });
        try {
          // Brief pause so page rendering in the pdf.js worker is never starved.
          await new Promise(resolve => setTimeout(resolve, 30));
          await whenRenderIdle();
          const { paragraphs } = await pageParagraphs(pdf, page);
          const sources = paragraphs.map(item => item.text);
          const { texts, usage: used } = await translateParagraphs(engine, sources, settingsRef.current, controller.signal);
          if (controller.signal.aborted) return;
          cache.set(translationKey(engine, page, settings), texts);
          patch(page, { status: 'done', texts });
          if (engine === 'ai' && sources.length) {
            const fallback = { prompt: sources.reduce((sum, text) => sum + estimateTokens(text), 0) + translationPromptTokens, completion: texts.reduce((sum, text) => sum + estimateTokens(text), 0) };
            setUsage(prev => ({ prompt: prev.prompt + (used?.prompt ?? fallback.prompt), completion: prev.completion + (used?.completion ?? fallback.completion) }));
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          failed = true;
          const message = error instanceof Error ? error.message : t("翻译失败");
          patch(page, { status: 'error', error: message });
          setHalted(message); setPaused(true);
        }
      }
    };
    void Promise.all([worker(), worker()]);
    return () => {
      controller.abort();
      setPages(prev => prev.map(state => state.status === 'loading' ? { status: 'wait' } : state));
    };
  }, [pdf, engine, mode, paused, version, currentPage, settings.ai.baseUrl, settings.ai.model, settings.ai.apiKey]);

  useLayoutEffect(() => { onLayout(); }, [pages, scale, crop, rotation, onLayout]);

  const done = pages.filter(page => page.status === 'done').length;
  const live = mode === 'live';
  const retry = useCallback(() => { setHalted(''); setPaused(false); setVersion(v => v + 1); }, []);

  return <aside className="translate-pane" aria-label={t("中文翻译")}>
    <div className="pane-header">
      <Languages size={15} /><strong>{t("中文翻译")}</strong>
      <span className="pane-progress">{live ? t(`已译 ${done} 页`) : t(`${done} / ${pdf.numPages} 页`)}{engine === 'ai' && usage.prompt + usage.completion > 0 ? t(` · 已用 ${formatTokens(usage.prompt + usage.completion)} tokens`) : ''}</span>
      <div className="pane-actions">
        <button className="icon-button" title={t("翻译设置")} aria-label={t("翻译设置")} onClick={onSettings}><SettingsIcon size={14} /></button>
        {live && <button className="icon-button" title={paused ? t("继续翻译") : t("暂停翻译")} aria-label={paused ? t("继续翻译") : t("暂停翻译")} onClick={() => { setHalted(''); setPaused(!paused); setVersion(v => v + 1); }}>{paused ? <Play size={15} /> : <Pause size={15} />}</button>}
        <button className="icon-button" title={t("关闭翻译")} aria-label={t("关闭翻译")} onClick={onClose}><X size={16} /></button>
      </div>
    </div>
    {halted && <div className="pane-alert">{t("翻译已暂停：")}{halted}</div>}
    <div className="pane-scroll" ref={paneRef}>
      <div className="pages-stack">
        {pages.map((state, index) => <TranslatedSheet key={index} pdf={pdf} page={index + 1} scale={scale} rotation={rotation} baseSize={baseSize} crop={crop}
          state={state} paused={paused} link={link?.page === index + 1 ? link.index : null} onLink={onLink} onRetry={retry} />)}
        <div className="document-end" />
      </div>
    </div>
  </aside>;
}

interface BoxStyle { bg: string; fg: string }

// Sample the page just outside a box so the translation can cover the original text with a matching background.
function sampleBox(canvas: HTMLCanvasElement, box: [number, number, number, number]): BoxStyle {
  const fallback = { bg: '#ffffff', fg: '#1b1b1b' };
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context || !canvas.width) return fallback;
  const w = canvas.width, h = canvas.height;
  const px = Math.max(2, Math.round(w / 300));
  const [l, t, r, b] = [box[0] * w, box[1] * h, box[2] * w, box[3] * h];
  const points: [number, number][] = [[l - px, t - px], [r + px, t - px], [l - px, b + px], [r + px, b + px], [(l + r) / 2, t - px], [(l + r) / 2, b + px], [l - px, (t + b) / 2], [r + px, (t + b) / 2]];
  let best: number[] | null = null, bestLum = -1;
  for (const [x, y] of points) {
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const d = context.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    const lum = 0.299 * d[0] + 0.587 * d[1] + 0.114 * d[2];
    if (d[3] > 0 && lum > bestLum) { bestLum = lum; best = [d[0], d[1], d[2]]; }
  }
  if (!best) return fallback;
  return { bg: `rgb(${best[0]},${best[1]},${best[2]})`, fg: bestLum < 120 ? '#f2f2f2' : '#1b1b1b' };
}

function TranslatedSheet({ pdf, page, scale, rotation, baseSize, state, paused, link, onLink, onRetry, crop }: {
  pdf: PDFDocumentProxy; page: number; scale: number; rotation: number; baseSize: { width: number; height: number };
  state: PageState; paused: boolean; link: number | null; onLink: (link: ParagraphLink) => void; onRetry: () => void;
  crop?: PageCrop | null;
}) {
  const t = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(baseSize);
  const raster = usePageRaster(pdf, page, scale, rotation, host, '.pane-scroll', `${scale}:${rotation}:${size.width}:${size.height}:${crop?.join(':')}`);
  const { canvas, ready, painted } = raster;
  const [layout, setLayout] = useState<PageParagraphs | null>(null);
  const [styles, setStyles] = useState<BoxStyle[]>([]);
  const done = state.status === 'done';

  useEffect(() => {
    let cancelled = false;
    void getPageSize(pdf, page, rotation).then(next => { if (!cancelled) setSize(next); }).catch(() => {});
    return () => { cancelled = true; };
  }, [pdf, page, rotation]);

  useEffect(() => {
    if (!done) { setLayout(null); return; }
    let cancelled = false;
    void pageParagraphs(pdf, page).then(result => { if (!cancelled) setLayout(result); }).catch(() => {});
    return () => { cancelled = true; };
  }, [pdf, page, done]);

  const rotate = layout ? (layout.rotate + rotation) % 360 : 0;
  const boxes = layout ? layout.paragraphs.map(item => displayBox(item.box, rotate)) : [];

  useEffect(() => {
    if (!ready || !layout || !canvas.current) { setStyles([]); return; }
    setStyles(boxes.map(box => sampleBox(canvas.current!, box)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [painted, ready, layout, rotate]);

  // Fit each translated block into its original footprint by shrinking the font until it no longer overflows.
  useLayoutEffect(() => {
    const root = host.current;
    if (!root || !layout || !state.texts) return;
    root.querySelectorAll<HTMLElement>('.tbox').forEach(element => {
      const item = layout.paragraphs[Number(element.dataset.tpara)];
      if (!item) return;
      let font = Math.max(6, item.fh * scale * 0.92);
      const apply = () => { element.style.fontSize = `${font}px`; element.style.lineHeight = `${Math.min(item.step * scale, font * 1.25)}px`; };
      apply();
      const overflows = () => element.scrollHeight > element.clientHeight + 1 || element.scrollWidth > element.clientWidth + 1;
      while (font > 6 && overflows()) { font -= 0.5; apply(); }
    });
  }, [layout, state.texts, scale, rotation, size.width, styles]);

  const frame = pageFrame(size.width, size.height, scale, cropBox(crop, rotation));
  return <div ref={host} className="pdf-sheet tsheet" data-tpage={page} style={frame.frame}>
    <div className="page-content" style={frame.content}>
    <div ref={raster.surface} className="page-raster" />
    {ready && done && layout && state.texts!.map((text, i) => {
      const item = layout.paragraphs[i];
      if (!item) return null;
      const [l, t, r, b] = boxes[i];
      const pad = 2;
      const style = styles[i] ?? { bg: '#fff', fg: '#1b1b1b' };
      const width = (r - l) * size.width * scale, height = (b - t) * size.height * scale;
      return <div key={i} data-tpara={i} className={`tbox${link === i ? ' linked' : ''}${item.fh >= 14 ? ' heading' : ''}${item.lines <= 1 ? ' single' : ''}`}
        style={{ left: l * size.width * scale - pad, top: t * size.height * scale - pad, width: width + pad * 2, height: height + pad * 2,
          background: style.bg, color: style.fg, lineHeight: `${Math.max(8, item.step * scale)}px` }}
        onClick={() => onLink({ page, index: i })}>{text}</div>;
    })}
    </div>
    {!ready && !raster.error && <div className="page-placeholder" role="status">{t('正在显示页面…')}</div>}
    {raster.error && <div className="page-render-error" role="alert"><span>{t('此页显示失败，请重试。')}</span><button onClick={raster.retry}>{t('重新显示页面')}</button></div>}
    {state.status === 'loading' && <div className="tsheet-badge"><LoaderCircle className="spin" size={13} />{t("正在翻译…")}</div>}
    {state.status === 'wait' && <div className="tsheet-badge">{paused ? t("已暂停") : t("等待翻译")}</div>}
    {state.status === 'error' && <div className="tsheet-badge error">{state.error}<button className="link-button" onClick={onRetry}><RotateCw size={12} />{t("重试")}</button></div>}
    {done && layout && !layout.paragraphs.length && <div className="tsheet-badge">{t("此页没有可提取的文字")}</div>}
    <span className="page-number-label">{page}</span>
  </div>;
}
