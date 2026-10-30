import { useCallback, useEffect, useRef, useState } from 'react';
import { AlignJustify, BookOpen, ChevronDown, ChevronLeft, ChevronRight, Columns2, Copy, FileText, Languages, List, Maximize, Minus, PanelLeftClose, PanelLeftOpen, Plus, RotateCw, Search, Settings as SettingsIcon, Sparkles, X } from 'lucide-react';
import type { PDFDocumentProxy } from './pdf';
import { PdfPage, Thumbnail } from './PdfPage';
import { fileSize } from './storage';
import { pageText } from './pdfText';
import { loadSettings, type Engine, type Settings } from './settings';
import { SettingsDialog } from './SettingsDialog';
import { TranslatePane, TranslateStart } from './TranslatePane';
import { SelectionTranslate } from './SelectionTranslate';
import { ChatPanel } from './ChatPanel';

export interface OpenDocument {
  id: string; name: string; path?: string; size: number; pdf: PDFDocumentProxy;
  page: number; zoom: number | 'width' | 'page'; rotation: number; demo?: boolean;
}
type OutlineItem = { title: string; dest: unknown; items: OutlineItem[]; url?: string };
type SearchResult = { page: number; snippet: string; count: number };

export default function Reader({ doc, onUpdate, onOpen }: {
  doc: OpenDocument; onUpdate: (id: string, changes: Partial<OpenDocument>) => void; onOpen: () => void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const [sidebar, setSidebar] = useState(true);
  const [panel, setPanel] = useState<'thumbnails' | 'outline' | 'search'>('outline');
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [baseSize, setBaseSize] = useState({ width: 595, height: 842 });
  const [available, setAvailable] = useState({ width: 800, height: 800 });
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [pageInput, setPageInput] = useState(String(doc.page));
  const [info, setInfo] = useState(false);
  const [metadata, setMetadata] = useState<Record<string, unknown>>({});
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [showSettings, setShowSettings] = useState(false);
  const [showStart, setShowStart] = useState(false);
  const [bilingual, setBilingual] = useState<{ engine: Engine; startPage: number } | null>(null);
  const [tool, setTool] = useState<'translate' | 'chat' | null>(null);
  const [chatMounted, setChatMounted] = useState(false);
  const [selectionText, setSelectionText] = useState('');
  const [chatQuote, setChatQuote] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; text: string } | null>(null);
  const translatePane = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const currentPage = useRef(doc.page);
  const initialPage = useRef(doc.page);
  const pendingJump = useRef<number | null>(doc.page);
  const textCache = useRef(new Map<number, string>());
  const rotated = doc.rotation % 180 !== 0;
  const width = rotated ? baseSize.height : baseSize.width;
  const height = rotated ? baseSize.width : baseSize.height;
  const scale = typeof doc.zoom === 'number' ? doc.zoom : doc.zoom === 'width'
    ? Math.max(.2, Math.min(3, (available.width - 96) / width))
    : Math.max(.2, Math.min(3, Math.min((available.width - 96) / width, (available.height - 64) / height)));

  useEffect(() => {
    let alive = true;
    void doc.pdf.getPage(1).then(page => { if (alive) { const v = page.getViewport({ scale: 1 }); setBaseSize({ width: v.width, height: v.height }); } });
    void doc.pdf.getOutline().then(items => { if (alive) setOutline((items || []) as OutlineItem[]); }).catch(() => {});
    void doc.pdf.getMetadata().then(data => { if (alive) setMetadata(data.info as Record<string, unknown>); }).catch(() => {});
    return () => { alive = false; };
  }, [doc.pdf]);

  useEffect(() => {
    const element = scroll.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setAvailable({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const jump = useCallback((page: number) => {
    const target = Math.max(1, Math.min(doc.pdf.numPages, Math.round(page) || 1));
    const element = scroll.current?.querySelector<HTMLElement>(`[data-page="${target}"]`);
    if (element && scroll.current) scroll.current.scrollTop = element.offsetTop - 28;
    currentPage.current = target;
    setPageInput(String(target)); onUpdate(doc.id, { page: target });
  }, [doc.id, doc.pdf.numPages, onUpdate]);

  useEffect(() => {
    const page = pendingJump.current ?? currentPage.current;
    const frame = requestAnimationFrame(() => { jump(page); pendingJump.current = null; });
    return () => cancelAnimationFrame(frame);
  }, [scale, doc.rotation, jump]);

  useEffect(() => { jump(initialPage.current); }, [jump]);

  useEffect(() => {
    const container = scroll.current;
    if (!container) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pages = [...container.querySelectorAll<HTMLElement>('[data-page]')];
        const center = container.scrollTop + Math.min(container.clientHeight * .3, 250);
        // Binary search through lightweight page placeholders, without rendering distant pages.
        let lo = 0, hi = pages.length - 1;
        while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (pages[mid].offsetTop <= center) lo = mid; else hi = mid - 1; }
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
        } catch { if (!cancelled) setSearchError('部分页面无法提取文字，请尝试其他文档。'); }
        finally { if (!cancelled) setSearching(false); }
      })();
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, doc.pdf]);

  const zoomBy = useCallback((delta: number) => {
    pendingJump.current = currentPage.current;
    onUpdate(doc.id, { zoom: Math.max(.25, Math.min(3, Math.round((scale + delta) * 100) / 100)) });
  }, [doc.id, scale, onUpdate]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      const editing = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement || (event.target instanceof HTMLElement && event.target.isContentEditable);
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'f') {
        event.preventDefault(); setSidebar(true); setPanel('search'); setTimeout(() => searchInput.current?.focus(), 0);
      } else if (mod && ['+', '=', '-', '0'].includes(event.key)) {
        event.preventDefault();
        if (event.key === '0') onUpdate(doc.id, { zoom: 'width' }); else zoomBy(event.key === '-' ? -.1 : .1);
      } else if (!editing && !mod && ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); jump(event.key === 'Home' ? 1 : event.key === 'End' ? doc.pdf.numPages : currentPage.current + (['ArrowRight', 'PageDown'].includes(event.key) ? 1 : -1));
      } else if (event.key === 'Escape') setInfo(false);
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [jump, zoomBy, doc.id, doc.pdf.numPages, onUpdate]);

  useEffect(() => {
    if (!bilingual) return;
    const container = scroll.current;
    if (!container) return;
    let frame = 0;
    // Keep the translation aligned with the original: same page, same relative position inside the page.
    const sync = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const pane = translatePane.current;
        if (!pane) return;
        const pages = [...container.querySelectorAll<HTMLElement>('[data-page]')];
        const top = container.scrollTop + 28;
        let lo = 0, hi = pages.length - 1;
        while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (pages[mid].offsetTop <= top) lo = mid; else hi = mid - 1; }
        const source = pages[lo];
        const target = pane.querySelector<HTMLElement>(`[data-tpage="${source?.dataset.page}"]`);
        if (!source || !target) return;
        const fraction = Math.max(0, Math.min(1, (top - source.offsetTop) / Math.max(1, source.offsetHeight)));
        pane.scrollTop = target.offsetTop + fraction * target.offsetHeight - 8;
      });
    };
    container.addEventListener('scroll', sync, { passive: true });
    sync();
    return () => { cancelAnimationFrame(frame); container.removeEventListener('scroll', sync); };
  }, [bilingual]);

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

  function openContextMenu(event: React.MouseEvent) {
    event.preventDefault();
    const text = (window.getSelection()?.toString() || '').replace(/[ \t]*\n[ \t]*/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 8000);
    setMenu({ x: Math.min(event.clientX, window.innerWidth - 210), y: Math.min(event.clientY, window.innerHeight - 230), text });
  }
  function showTool(next: 'translate' | 'chat') { setTool(next); if (next === 'chat') setChatMounted(true); }
  function translateSelection(text: string) { setSelectionText(text); showTool('translate'); }
  async function translateCurrentPage() {
    const text = await pageText(doc.pdf, doc.page).catch(() => '');
    translateSelection(text || '(此页没有可提取的文字)');
  }
  function askAi(text: string) { setChatQuote(text); showTool('chat'); }

  async function goOutline(item: OutlineItem) {
    try {
      const dest = typeof item.dest === 'string' ? await doc.pdf.getDestination(item.dest) : item.dest;
      if (Array.isArray(dest) && dest.length) jump(typeof dest[0] === 'number' ? dest[0] + 1 : (await doc.pdf.getPageIndex(dest[0])) + 1);
    } catch { /* Invalid document outline destinations have no action. */ }
  }
  function renderOutline(items: OutlineItem[], depth = 0): React.ReactNode {
    return items.map((item, index) => <div key={`${depth}-${index}`}>
      <button className="outline-item" style={{ paddingLeft: 18 + depth * 14 }} onClick={() => void goOutline(item)} disabled={!item.dest}>
        <ChevronRight size={13} /><span>{item.title || '未命名章节'}</span>
      </button>{renderOutline(item.items || [], depth + 1)}
    </div>);
  }

  return <div className="reader">
    <div className="reader-toolbar">
      <div className="toolbar-group">
        <button className={`icon-button ${sidebar ? 'selected' : ''}`} title="显示 / 隐藏侧边栏" aria-label="显示或隐藏侧边栏" onClick={() => setSidebar(!sidebar)}>{sidebar ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}</button>
        <span className="toolbar-divider" />
        <button className="icon-button" title="上一页" aria-label="上一页" disabled={doc.page <= 1} onClick={() => jump(doc.page - 1)}><ChevronLeft size={18} /></button>
        <form className="page-control" onSubmit={event => { event.preventDefault(); jump(Number(pageInput)); }}>
          <input aria-label="当前页码" value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={() => jump(Number(pageInput))} inputMode="numeric" /><span>/ {doc.pdf.numPages}</span>
        </form>
        <button className="icon-button" title="下一页" aria-label="下一页" disabled={doc.page >= doc.pdf.numPages} onClick={() => jump(doc.page + 1)}><ChevronRight size={18} /></button>
      </div>
      <div className="toolbar-group zoom-tools">
        <button className="icon-button" aria-label="缩小" title="缩小 (Ctrl −)" onClick={() => zoomBy(-.1)} disabled={scale <= .25}><Minus size={17} /></button>
        <div className="zoom-select"><select aria-label="缩放比例" value={typeof doc.zoom === 'number' ? doc.zoom : doc.zoom} onChange={event => onUpdate(doc.id, { zoom: ['width', 'page'].includes(event.target.value) ? event.target.value as 'width' | 'page' : Number(event.target.value) })}>
          {typeof doc.zoom === 'number' && ![.5, .75, 1, 1.25, 1.5, 2, 3].includes(doc.zoom) && <option value={doc.zoom}>{Math.round(doc.zoom * 100)}%</option>}
          <option value="width">适合宽度</option><option value="page">适合页面</option>
          {[.5, .75, 1, 1.25, 1.5, 2, 3].map(value => <option value={value} key={value}>{value * 100}%</option>)}
        </select><ChevronDown size={12} /></div>
        <button className="icon-button" aria-label="放大" title="放大 (Ctrl +)" onClick={() => zoomBy(.1)} disabled={scale >= 3}><Plus size={17} /></button>
        <span className="toolbar-divider" />
        <button className={`icon-button ${doc.zoom === 'page' ? 'selected' : ''}`} title="适合页面" aria-label="适合页面" onClick={() => onUpdate(doc.id, { zoom: 'page' })}><Maximize size={17} /></button>
        <button className="icon-button" title="顺时针旋转" aria-label="旋转页面" onClick={() => onUpdate(doc.id, { rotation: (doc.rotation + 90) % 360 })}><RotateCw size={17} /></button>
      </div>
      <div className="toolbar-group"><button className="icon-button" title="文档内搜索 (Ctrl F)" aria-label="搜索文档" onClick={() => { setSidebar(true); setPanel('search'); setTimeout(() => searchInput.current?.focus(), 0); }}><Search size={18} /></button>
        <button className={`icon-button ${bilingual ? 'selected' : ''}`} title="翻译全文（原文 / 中文并列）" aria-label="翻译全文" onClick={() => bilingual ? setBilingual(null) : setShowStart(true)}><Languages size={18} /></button>
        <button className={`icon-button ${tool === 'chat' ? 'selected' : ''}`} title="AI 对话" aria-label="AI 对话" onClick={() => tool === 'chat' ? setTool(null) : showTool('chat')}><Sparkles size={17} /></button>
        <button className="icon-button" title="翻译与 AI 设置" aria-label="翻译与 AI 设置" onClick={() => setShowSettings(true)}><SettingsIcon size={16} /></button>
        <button className={`icon-button ${info ? 'selected' : ''}`} title="文档信息" aria-label="文档信息" onClick={() => setInfo(!info)}><FileText size={17} /></button></div>
    </div>
    <div className="reader-body">
      {sidebar && <aside className="document-sidebar">
        <div className="sidebar-tabs">
          <button title="文档目录" aria-label="文档目录" className={panel === 'outline' ? 'active' : ''} onClick={() => setPanel('outline')}><List size={18} /></button>
          <button title="缩略图" aria-label="缩略图" className={panel === 'thumbnails' ? 'active' : ''} onClick={() => setPanel('thumbnails')}><Columns2 size={17} /></button>
          <button title="搜索" aria-label="搜索面板" className={panel === 'search' ? 'active' : ''} onClick={() => setPanel('search')}><Search size={17} /></button>
        </div>
        <div className="sidebar-heading">{panel === 'thumbnails' ? '页面预览' : panel === 'outline' ? '文档目录' : '全文搜索'}<span>{panel === 'thumbnails' ? `${doc.pdf.numPages} 页` : ''}</span></div>
        {panel === 'search' && <div className="search-box"><Search size={15} /><input ref={searchInput} placeholder="搜索文档内容…" aria-label="搜索关键词" value={query} onChange={event => setQuery(event.target.value)} />{query && <button aria-label="清空搜索" onClick={() => setQuery('')}><X size={13} /></button>}</div>}
        <div className={`sidebar-content ${panel}`}>
          {panel === 'outline' && (outline.length ? renderOutline(outline) : <div className="sidebar-empty"><BookOpen size={28} /><p>这份文档没有目录</p><small>可以切换到缩略图快速跳转</small></div>)}
          {panel === 'thumbnails' && Array.from({ length: doc.pdf.numPages }, (_, index) => <Thumbnail key={index + 1} pdf={doc.pdf} page={index + 1} active={doc.page === index + 1} onClick={() => jump(index + 1)} />)}
          {panel === 'search' && <>
            <div className="search-summary">{searching ? '正在搜索…' : query.trim() ? `找到 ${results.reduce((sum, item) => sum + item.count, 0)} 处匹配 · ${results.length} 页` : '输入关键词，查找文档中的文字'}</div>
            {searchError && <p className="search-summary">{searchError}</p>}
            {results.map(result => <button key={result.page} className={`search-result ${doc.page === result.page ? 'active' : ''}`} onClick={() => jump(result.page)}><strong>第 {result.page} 页 <span>{result.count} 处</span></strong><p>{result.snippet}</p></button>)}
            {!searching && query.trim() && !results.length && <div className="sidebar-empty"><Search size={28} /><p>没有找到匹配内容</p><small>扫描件需要 OCR 才能搜索文字</small></div>}
          </>}
        </div>
        <div className="sidebar-footer"><AlignJustify size={13} />连续滚动阅读</div>
      </aside>}
      <main className="reader-scroll" ref={scroll} aria-label="PDF 阅读区域" onContextMenu={openContextMenu}>
        <div className="pages-stack">
          {Array.from({ length: doc.pdf.numPages }, (_, index) => <PdfPage key={index + 1} pdf={doc.pdf} page={index + 1} scale={scale} rotation={doc.rotation} baseSize={baseSize} query={query} />)}
          <div className="document-end"><BookOpen size={16} /><span>已到文档末尾</span><button onClick={() => jump(1)}>回到首页 ↑</button></div>
        </div>
      </main>
      {bilingual && <TranslatePane pdf={doc.pdf} engine={bilingual.engine} settings={settings} startPage={bilingual.startPage} paneRef={translatePane} onJump={jump} onClose={() => setBilingual(null)} />}
      <aside className="tool-panel" hidden={!tool}>
        <div className="tool-tabs">
          <button className={tool === 'translate' ? 'active' : ''} onClick={() => showTool('translate')}><Languages size={14} />翻译</button>
          <button className={tool === 'chat' ? 'active' : ''} onClick={() => showTool('chat')}><Sparkles size={14} />AI 对话</button>
          <button className="icon-button" aria-label="关闭面板" title="关闭面板" onClick={() => setTool(null)}><X size={16} /></button>
        </div>
        <div className="tool-pane" hidden={tool !== 'translate'}>
          {selectionText ? <SelectionTranslate text={selectionText} settings={settings} onSettings={() => setShowSettings(true)} onClose={() => { setSelectionText(''); setTool(null); }} />
            : <div className="chat-empty"><Languages size={28} /><p>选中文字后右键翻译</p><small>也可以在阅读区右键选择“翻译当前页”，或点击工具栏的翻译按钮翻译全文。</small></div>}
        </div>
        <div className="tool-pane" hidden={tool !== 'chat'}>
          {chatMounted && <ChatPanel pdf={doc.pdf} docName={doc.name} page={doc.page} quote={chatQuote} onClearQuote={() => setChatQuote('')} settings={settings} onSettings={() => setShowSettings(true)} onJump={jump} />}
        </div>
      </aside>
      {info && <aside className="info-panel"><div className="info-heading">文档信息<button className="icon-button" aria-label="关闭文档信息" onClick={() => setInfo(false)}><X size={16} /></button></div><FileText size={36} className="info-icon" /><h3>{doc.name}</h3>
        <dl><dt>页数</dt><dd>{doc.pdf.numPages} 页</dd><dt>文件大小</dt><dd>{fileSize(doc.size)}</dd><dt>作者</dt><dd>{String(metadata.Author || '未提供')}</dd><dt>标题</dt><dd>{String(metadata.Title || '未提供')}</dd><dt>位置</dt><dd>{doc.path || (doc.demo ? '内置阅读指南' : '通过浏览器打开')}</dd></dl><button className="secondary-button" onClick={onOpen}>打开其他文档</button></aside>}
    </div>
    {menu && <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu" onMouseDown={event => event.stopPropagation()} onContextMenu={event => event.preventDefault()}>
      {menu.text ? <>
        <div className="menu-quote">{menu.text.length > 60 ? `${menu.text.slice(0, 60)}…` : menu.text}</div>
        <button role="menuitem" onClick={() => { translateSelection(menu.text); setMenu(null); }}><Languages size={14} />翻译选中文字</button>
        <button role="menuitem" onClick={() => { askAi(menu.text); setMenu(null); }}><Sparkles size={14} />引用选中内容问 AI</button>
        <button role="menuitem" onClick={() => { void navigator.clipboard?.writeText(menu.text); setMenu(null); }}><Copy size={14} />复制</button>
        <div className="menu-sep" />
      </> : <button role="menuitem" onClick={() => { void translateCurrentPage(); setMenu(null); }}><Languages size={14} />翻译当前页</button>}
      <button role="menuitem" onClick={() => { setMenu(null); if (bilingual) setBilingual(null); else setShowStart(true); }}><Languages size={14} />{bilingual ? '关闭并列翻译' : '翻译全文（并列显示）'}</button>
      <button role="menuitem" onClick={() => { setMenu(null); showTool('chat'); }}><Sparkles size={14} />AI 对话</button>
    </div>}
    {showStart && <TranslateStart pdf={doc.pdf} settings={settings} onSettings={() => setShowSettings(true)} onClose={() => setShowStart(false)}
      onStart={engine => { setShowStart(false); setBilingual({ engine, startPage: currentPage.current }); }} />}
    {showSettings && <SettingsDialog settings={settings} onSave={setSettings} onClose={() => setShowSettings(false)} />}
    <footer className="statusbar"><span><span className="status-dot" />本地阅读 · 文件不上传</span><span className="status-filename">{doc.name}</span><span>第 {doc.page} / {doc.pdf.numPages} 页<span className="status-separator">|</span>{Math.round(scale * 100)}%</span></footer>
  </div>;
}
