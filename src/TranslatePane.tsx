import { Languages, LoaderCircle, Pause, Play, RotateCw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy } from './pdf';
import type { Usage } from './llm';
import { allPagesText, pageText } from './pdfText';
import { estimateTokens, formatTokens, type Engine, type Settings, aiConfigured } from './settings';
import { translateText, translationPromptTokens } from './translate';

const results = new WeakMap<PDFDocumentProxy, Map<string, string>>();
const resultsFor = (pdf: PDFDocumentProxy) => {
  let map = results.get(pdf);
  if (!map) { map = new Map(); results.set(pdf, map); }
  return map;
};

export function TranslateStart({ pdf, settings, onStart, onSettings, onClose }: {
  pdf: PDFDocumentProxy; settings: Settings; onStart: (engine: Engine) => void; onSettings: () => void; onClose: () => void;
}) {
  const [engine, setEngine] = useState<Engine>(settings.engine);
  const [progress, setProgress] = useState(0);
  const [texts, setTexts] = useState<string[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    allPagesText(pdf, setProgress, controller.signal).then(setTexts).catch(err => { if (!controller.signal.aborted) setError(String(err?.message || err)); });
    return () => controller.abort();
  }, [pdf]);

  const stats = useMemo(() => {
    if (!texts) return null;
    const pagesWithText = texts.filter(Boolean).length;
    const input = texts.reduce((sum, text) => sum + estimateTokens(text), 0);
    const overhead = pagesWithText * translationPromptTokens;
    return { chars: texts.reduce((sum, text) => sum + text.length, 0), pagesWithText, input, overhead, output: input };
  }, [texts]);
  const ready = engine === 'machine' || aiConfigured(settings);

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog" role="dialog" aria-label="翻译全文">
      <div className="dialog-heading">翻译全文（原文 / 中文并列）<button className="icon-button" aria-label="关闭" onClick={onClose}><X size={16} /></button></div>
      <div className="dialog-body">
        <div className="engine-options">
          <label className={`engine-option ${engine === 'machine' ? 'selected' : ''}`}><input type="radio" checked={engine === 'machine'} onChange={() => setEngine('machine')} />
            <div><strong>机器翻译</strong><small>免费，不消耗 token；速度快，译文偏直译</small></div></label>
          <label className={`engine-option ${engine === 'ai' ? 'selected' : ''}`}><input type="radio" checked={engine === 'ai'} onChange={() => setEngine('ai')} />
            <div><strong>AI 翻译</strong><small>通过 LLM 网关，译文更通顺；会消耗 token</small></div></label>
        </div>
        {error ? <p className="hint error">读取文档文字失败：{error}</p> : !stats ? <p className="hint"><LoaderCircle className="spin" size={13} /> 正在读取文档文字… {progress} / {pdf.numPages} 页</p>
          : stats.chars === 0 ? <p className="hint error">没有可提取的文字（可能是扫描件，需要 OCR）。</p>
          : <div className="estimate">
            <div><span>文档</span><b>{pdf.numPages} 页 · {stats.chars.toLocaleString('zh-CN')} 字符</b></div>
            {engine === 'ai' ? <>
              <div><span>预计输入</span><b>≈ {formatTokens(stats.input + stats.overhead)} tokens</b></div>
              <div><span>预计输出</span><b>≈ {formatTokens(stats.output)} tokens</b></div>
              <div className="total"><span>预计合计</span><b>≈ {formatTokens(stats.input + stats.overhead + stats.output)} tokens</b></div>
              <small>基于字符数的粗略估算，实际用量以网关统计为准；将分 {stats.pagesWithText} 次请求（每页一次）。</small>
            </> : <div className="total"><span>Token 消耗</span><b>0</b></div>}
          </div>}
        {engine === 'ai' && !aiConfigured(settings) && <p className="hint error">尚未配置 AI 网关。<button className="link-button" onClick={onSettings}>去设置</button></p>}
      </div>
      <div className="dialog-actions"><button className="secondary-button" onClick={onClose}>取消</button>
        <button className="primary-button small" disabled={!stats || stats.chars === 0 || !ready} onClick={() => onStart(engine)}>{engine === 'ai' ? '确认并开始翻译' : '开始翻译'}</button></div>
    </div>
  </div>;
}

type PageState = { status: 'wait' | 'loading' | 'done' | 'error'; text?: string; error?: string };

export function TranslatePane({ pdf, engine, settings, startPage, paneRef, onJump, onClose }: {
  pdf: PDFDocumentProxy; engine: Engine; settings: Settings; startPage: number; paneRef: RefObject<HTMLDivElement | null>;
  onJump: (page: number) => void; onClose: () => void;
}) {
  const [pages, setPages] = useState<PageState[]>(() => Array.from({ length: pdf.numPages }, (_, index) => {
    const cached = resultsFor(pdf).get(`${engine}:${index + 1}`);
    return cached === undefined ? { status: 'wait' } : { status: 'done', text: cached };
  }));
  const [paused, setPaused] = useState(false);
  const [version, setVersion] = useState(0);
  const [halted, setHalted] = useState('');
  const [usage, setUsage] = useState({ prompt: 0, completion: 0 });
  const start = useRef(startPage);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    const cache = resultsFor(pdf);
    const order = [...Array.from({ length: pdf.numPages - start.current + 1 }, (_, i) => start.current + i), ...Array.from({ length: start.current - 1 }, (_, i) => i + 1)];
    const queue = order.filter(page => !cache.has(`${engine}:${page}`));
    const patch = (page: number, state: PageState) => setPages(prev => { const next = prev.slice(); next[page - 1] = state; return next; });
    let failed = false;
    setHalted('');
    const worker = async () => {
      while (!failed && !controller.signal.aborted) {
        const page = queue.shift();
        if (!page) return;
        patch(page, { status: 'loading' });
        try {
          const source = await pageText(pdf, page);
          let text = '(此页没有可提取的文字)', used: Usage | undefined;
          if (source) { const result = await translateText(engine, source, settingsRef.current, controller.signal); text = result.text; used = result.usage; }
          if (controller.signal.aborted) return;
          cache.set(`${engine}:${page}`, text);
          patch(page, { status: 'done', text });
          if (engine === 'ai' && source) {
            const fallback = { prompt: estimateTokens(source) + translationPromptTokens, completion: estimateTokens(text) };
            setUsage(prev => ({ prompt: prev.prompt + (used?.prompt ?? fallback.prompt), completion: prev.completion + (used?.completion ?? fallback.completion) }));
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          failed = true;
          const message = error instanceof Error ? error.message : '翻译失败';
          patch(page, { status: 'error', error: message });
          setHalted(message); setPaused(true);
        }
      }
    };
    const concurrency = 2;
    void Promise.all(Array.from({ length: concurrency }, worker));
    return () => {
      controller.abort();
      setPages(prev => prev.map(state => state.status === 'loading' ? { status: 'wait' } : state));
    };
  }, [pdf, engine, paused, version]);

  const done = pages.filter(page => page.status === 'done').length;
  const finished = done === pdf.numPages;

  return <aside className="translate-pane" aria-label="中文翻译">
    <div className="pane-header">
      <Languages size={15} /><strong>中文翻译</strong><span className="pane-engine">{engine === 'ai' ? 'AI' : '机器'}</span>
      <span className="pane-progress">{done} / {pdf.numPages} 页{engine === 'ai' && usage.prompt + usage.completion > 0 ? ` · 已用 ${formatTokens(usage.prompt + usage.completion)} tokens` : ''}</span>
      <div className="pane-actions">
        {!finished && <button className="icon-button" title={paused ? '继续翻译' : '暂停翻译'} aria-label={paused ? '继续翻译' : '暂停翻译'} onClick={() => { setHalted(''); setPaused(!paused); setVersion(v => v + 1); }}>{paused ? <Play size={15} /> : <Pause size={15} />}</button>}
        <button className="icon-button" title="关闭翻译" aria-label="关闭翻译" onClick={onClose}><X size={16} /></button>
      </div>
    </div>
    {halted && <div className="pane-alert">翻译已暂停：{halted}</div>}
    <div className="pane-scroll" ref={paneRef}>
      {pages.map((page, index) => <section key={index} className="tpage" data-tpage={index + 1}>
        <button className="tpage-label" onClick={() => onJump(index + 1)}>第 {index + 1} 页</button>
        {page.status === 'done' ? (page.text || '').split(/\n{2,}/).map((paragraph, i) => <p key={i}>{paragraph}</p>)
          : page.status === 'loading' ? <div className="tpage-status"><LoaderCircle className="spin" size={14} /> 正在翻译…</div>
          : page.status === 'error' ? <div className="tpage-status error">{page.error}<button className="link-button" onClick={() => { setPaused(false); setVersion(v => v + 1); }}><RotateCw size={12} /> 重试</button></div>
          : <div className="tpage-status">{paused ? '已暂停' : '等待翻译'}</div>}
      </section>)}
    </div>
  </aside>;
}
