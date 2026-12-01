import { t } from './i18n';
import { Languages, Pause, Play, Settings as SettingsIcon, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy } from './pdf';
import { PdfPage } from './PdfPage';
import { pageParagraphs, type Paragraph } from './pdfText';
import { pageSize } from './pageSize';
import { estimateTokens, formatTokens, type Engine, type Settings } from './settings';
import { translateParagraphs, translationPromptTokens } from './translate';

type Layout = Awaited<ReturnType<typeof pageParagraphs>>;
type Result = { layout: Layout; texts: string[] };
type PageState = { result?: Result; loading?: boolean; error?: string; estimate?: number };
const results = new WeakMap<PDFDocumentProxy, Map<string, Result>>();
function resultsFor(pdf: PDFDocumentProxy) {
  let cache = results.get(pdf);
  if (!cache) { cache = new Map(); results.set(pdf, cache); }
  return cache;
}

function TranslationBox({ item, text }: { item: Paragraph; text: string }) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    let font = item.font * .92;
    node.style.fontSize = `${font}px`;
    while (font > 5 && (node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1)) {
      font -= .25; node.style.fontSize = `${font}px`;
    }
  }, [text, item]);
  return <div ref={element} className="tbox" tabIndex={0} title={item.text}
    style={{ left: item.left - 1, top: item.top - 1, width: item.width + 2, height: item.height + 2, fontSize: item.font * .92,
      lineHeight: 1.15, fontWeight: item.font >= 14 ? 600 : 400 }}>{text}</div>;
}

function Overlay({ result, rotation, scale, intrinsic }: { result: Result; rotation: number; scale: number; intrinsic: number }) {
  const { width, height, paragraphs } = result.layout;
  const angle = ((rotation + intrinsic) % 360 + 360) % 360;
  const transform = angle === 90 ? `translate(${height}px,0) rotate(90deg)` : angle === 180 ? `translate(${width}px,${height}px) rotate(180deg)`
    : angle === 270 ? `translate(0,${width}px) rotate(270deg)` : '';
  return <div className="translation-scale" style={{ transform: `scale(${scale})` }}>
    <div style={{ width, height, transform, transformOrigin: 'top left' }}>
      {paragraphs.map((item, index) => <TranslationBox key={index} item={item} text={result.texts[index]} />)}
    </div>
  </div>;
}

function TranslatedPage({ pdf, page, scale, rotation, baseSize, state }: {
  pdf: PDFDocumentProxy; page: number; scale: number; rotation: number; baseSize: { width: number; height: number }; state: PageState;
}) {
  const [intrinsic, setIntrinsic] = useState(0);
  useEffect(() => {
    let active = true;
    void pageSize(pdf, page).then(size => { if (active) setIntrinsic(size.rotation); }).catch(() => { /* PdfPage displays the same geometry error. */ });
    return () => { active = false; };
  }, [pdf, page]);
  return <PdfPage pdf={pdf} page={page} scale={scale} rotation={rotation} baseSize={baseSize} query="" translated>
    {state.result && <Overlay result={state.result} scale={scale} rotation={rotation} intrinsic={intrinsic} />}
    {!state.result && <div className="tsheet-badge">{state.error || (state.loading ? t("正在翻译…") : t("等待翻译"))}
      {state.estimate ? ` · ≈ ${formatTokens(state.estimate)} tokens` : ''}</div>}
  </PdfPage>;
}

export function TranslatePane({ pdf, engine, settings, currentPage, paneRef, scale, rotation, baseSize, onSettings, onClose }: {
  pdf: PDFDocumentProxy; engine: Engine; settings: Settings; currentPage: RefObject<number>; paneRef: RefObject<HTMLDivElement | null>;
  scale: number; rotation: number; baseSize: { width: number; height: number }; onSettings: () => void; onClose: () => void;
}) {
  const identity = `${engine}:${settings.ai.baseUrl}:${settings.ai.model}`;
  const [pages, setPages] = useState<PageState[]>(() => Array.from({ length: pdf.numPages }, (_, index) => ({ result: resultsFor(pdf).get(`${identity}:${index + 1}`) })));
  const [paused, setPaused] = useState(false);
  const [usage, setUsage] = useState(0);
  const [error, setError] = useState('');
  const settingsRef = useRef(settings); settingsRef.current = settings;

  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    const cache = resultsFor(pdf);
    const patch = (page: number, state: PageState) => {
      if (!controller.signal.aborted) setPages(previous => previous.map((value, index) => index === page - 1 ? state : value));
    };
    void (async () => {
      while (!controller.signal.aborted) {
        const center = currentPage.current;
        const page = [center, center + 1, center - 1].find(value => value >= 1 && value <= pdf.numPages && !cache.has(`${identity}:${value}`));
        if (!page) { await new Promise(resolve => setTimeout(resolve, 200)); continue; }
        try {
          const layout = await pageParagraphs(pdf, page);
          if (controller.signal.aborted) return;
          const estimate = layout.paragraphs.reduce((sum, item) => sum + estimateTokens(item.text) * 2, translationPromptTokens);
          patch(page, { loading: true, estimate: engine === 'ai' ? estimate : 0 });
          const translated = await translateParagraphs(engine, layout.paragraphs.map(item => item.text), settingsRef.current, controller.signal);
          if (controller.signal.aborted) return;
          const result = { layout, texts: translated.texts };
          cache.set(`${identity}:${page}`, result);
          patch(page, { result });
          if (engine === 'ai') setUsage(value => value + (translated.usage ? translated.usage.prompt + translated.usage.completion : estimate));
        } catch (reason) {
          if (controller.signal.aborted) return;
          const message = reason instanceof Error ? reason.message : String(reason);
          patch(page, { error: message }); setError(message); setPaused(true); return;
        }
      }
    })();
    return () => controller.abort();
  }, [pdf, identity, engine, currentPage, paused]);

  return <aside className="translate-pane" aria-label={t("中文翻译")}>
    <div className="pane-header"><Languages size={14} /><strong>{t("中文翻译")}</strong><span className="pane-engine">{engine === 'ai' ? 'AI' : t("机器")}</span>
      <span className="pane-progress">{pages.filter(page => page.result).length} / {pdf.numPages}{usage > 0 ? ` · ${formatTokens(usage)} tokens` : ''}</span>
      <button className="icon-button" aria-label={t("翻译与 AI 设置")} onClick={onSettings}><SettingsIcon size={14} /></button>
      <button className="icon-button" aria-label={paused ? t("继续翻译") : t("暂停翻译")} onClick={() => { setError(''); setPaused(!paused); }}>{paused ? <Play size={14} /> : <Pause size={14} />}</button>
      <button className="icon-button" aria-label={t("关闭翻译")} onClick={onClose}><X size={15} /></button>
    </div>
    {error && <div className="pane-alert" role="alert">{error}</div>}
    <div className="pane-scroll" ref={paneRef}><div className="pages-stack">
      {pages.map((state, index) => <TranslatedPage key={index} pdf={pdf} page={index + 1} scale={scale} rotation={rotation} baseSize={baseSize} state={state} />)}
      <div className="document-end" />
    </div></div>
  </aside>;
}
