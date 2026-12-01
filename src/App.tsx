import { useI18n } from './i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowRight, BookOpen, Check, ChevronRight, Clock3, FilePlus2, FileText, FolderOpen, Home, Keyboard, LoaderCircle, LockKeyhole, MoreHorizontal, Plus, Search, Settings as SettingsIcon, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { loadPdf } from './pdf';
import Reader, { type OpenDocument } from './Reader';
import { fileSize, readRecents, readStorage, writeStorage, type RecentFile } from './storage';
import 'pdfjs-dist/web/pdf_viewer.css';
import { loadSettings } from './settings';
import { SettingsDialog } from './SettingsDialog';
import { useLanguage } from './i18n';
import { version } from '../package.json';
import { disposeDocumentRasters } from './pageRaster';
import { validCrop } from './pageCrop';
import { useLocalUpdates, UpdateNotice } from './localUpdates';

type Source = { path?: string; file?: File; demo?: boolean };

function Brand({ small = false }: { small?: boolean }) {
  const t = useI18n();
  return <div className={`brand ${small ? 'brand-small' : ''}`}><span className="brand-mark"><BookOpen size={small ? 19 : 23} strokeWidth={1.8} /></span><span>Deep<span className="brand-light">Page</span></span></div>;
}

export default function App() {
  const updater = useLocalUpdates();
  const t = useI18n();
  const { language } = useLanguage();
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [recents, setRecents] = useState(readRecents);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => readStorage<unknown>('deeppage.theme', 'light') === 'dark' ? 'dark' : 'light');
  const [loading, setLoading] = useState('');
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const [help, setHelp] = useState(false);
  const [settings, setSettings] = useState(loadSettings);
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const [showSettings, setShowSettings] = useState(false);
  const [recentQuery, setRecentQuery] = useState('');
  const [passwordPrompt, setPasswordPrompt] = useState<{ reason: number; submit: (value: string) => void } | null>(null);
  const [password, setPassword] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const documentsRef = useRef(documents); documentsRef.current = documents;
  const recentsRef = useRef(recents); recentsRef.current = recents;
  const busy = useRef(false);
  const openingQueue = useRef<Promise<void>>(Promise.resolve());
  const loadTask = useRef<ReturnType<typeof loadPdf> | null>(null);
  const activeDocument = documents.find(doc => doc.id === active);
  const native = isTauri();

  useEffect(() => { document.documentElement.dataset.theme = theme; writeStorage('deeppage.theme', theme); }, [theme]);
  useEffect(() => { writeStorage('deeppage.recents', recents); }, [recents]);
  useEffect(() => {
    if (native) void getCurrentWindow().setTitle(activeDocument ? `${activeDocument.name} — DeepPage` : t("DeepPage · PDF 阅读器")).catch(() => {});
  }, [activeDocument?.name, native, language]);

  const openOneDocument = useCallback(async (source: Source) => {
    if (busy.current) return;
    const name = source.demo ? t("DeepPage — 阅读指南.pdf") : source.file?.name || source.path?.split(/[\\/]/).pop() || t("未命名.pdf");
    const id = source.demo ? 'deeppage-guide' : source.path || `browser:${name}:${source.file?.size}:${source.file?.lastModified}`;
    const existing = documentsRef.current.find(doc => doc.id === id);
    if (existing) { setActive(id); return; }
    if (documentsRef.current.length >= 8) { setError(t("最多同时打开 8 份文档，请先关闭一个标签页。")); return; }
    if (!name.toLowerCase().endsWith('.pdf')) { setError(t("请选择 PDF 格式的文件。")); return; }
    if (source.file && source.file.size > 512 * 1024 * 1024) { setError(t("当前版本支持最大 512 MB 的 PDF 文件。")); return; }
    busy.current = true; setLoading(name); setError('');
    let task: ReturnType<typeof loadPdf> | undefined;
    try {
      let data: Uint8Array;
      if (source.demo) {
        const response = await fetch('/guide.pdf');
        if (!response.ok) throw new Error(t("无法加载内置阅读指南"));
        data = new Uint8Array(await response.arrayBuffer());
      } else if (source.file) data = new Uint8Array(await source.file.arrayBuffer());
      else data = new Uint8Array(await invoke<ArrayBuffer>('read_pdf', { path: source.path }));
      const size = data.byteLength;
      task = loadPdf(data); loadTask.current = task;
      task.onPassword = (submit: (value: string) => void, reason: number) => { setPassword(''); setPasswordPrompt({ reason, submit }); };
      const pdf = await task.promise;
      const recent = recentsRef.current.find(item => item.id === id);
      const page = Math.min(Math.max(1, recent?.page || 1), pdf.numPages);
      const zoom = settingsRef.current.reader.defaultZoom;
      const savedCrop = readStorage<unknown>(`deeppage.crop:${id}`, null);
      const doc: OpenDocument = { id, name, path: source.path, size, pdf, page, zoom: zoom === 'actual' ? 1 : zoom, rotation: 0, demo: source.demo, crop: validCrop(savedCrop) ? savedCrop : null };
      const nextDocuments = [...documentsRef.current, doc];
      documentsRef.current = nextDocuments; setDocuments(nextDocuments); setActive(id);
      setRecents(previous => [{ id, name, path: source.path, size, page, pages: pdf.numPages, opened: Date.now(), demo: source.demo }, ...previous.filter(item => item.id !== id)].slice(0, 20));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!message.includes('Worker was destroyed') && !message.includes('Loading aborted')) setError(t(`无法打开文档：${t(message.includes('Invalid PDF') ? '文件已损坏或不是有效的 PDF' : message)}`));
      await task?.destroy().catch(() => {});
    } finally { busy.current = false; setLoading(''); setPasswordPrompt(null); loadTask.current = null; }
  }, []);

  const openDocument = useCallback((source: Source) => {
    const next = openingQueue.current.then(() => openOneDocument(source));
    openingQueue.current = next.catch(() => {});
    return next;
  }, [openOneDocument]);

  const chooseFile = useCallback(async () => {
    if (busy.current) return;
    if (!isTauri()) { input.current?.click(); return; }
    try {
      const path = await invoke<string | null>('choose_pdf', { language });
      if (path) await openDocument({ path });
    } catch (err) { setError(t(`无法打开文件选择器：${String(err)}`)); }
  }, [openDocument, language]);

  useEffect(() => {
    if (!native) return;
    let disposed = false;
    const cleanups: (() => void)[] = [];
    void (async () => {
      const unlistenOpen = await listen<string[]>('open-files', event => { void (async () => { for (const path of event.payload) await openDocument({ path }); })(); });
      const unlistenDrag = await getCurrentWindow().onDragDropEvent(event => {
        setDragging(event.payload.type === 'enter' || event.payload.type === 'over');
        if (event.payload.type === 'drop') {
          const paths = event.payload.paths;
          void (async () => { for (const path of paths) await openDocument({ path }); })();
        }
      });
      if (disposed) { unlistenOpen(); unlistenDrag(); return; }
      cleanups.push(unlistenOpen, unlistenDrag);
      const files = await invoke<string[]>('startup_files');
      if (!disposed) for (const path of files) await openDocument({ path });
    })().catch(err => { if (!disposed) setError(t(`系统集成初始化失败：${String(err)}`)); });
    return () => { disposed = true; cleanups.forEach(cleanup => cleanup()); };
  }, [native, openDocument]);

  const updateDocument = useCallback((id: string, changes: Partial<OpenDocument>) => {
    setDocuments(previous => previous.map(doc => doc.id === id ? { ...doc, ...changes } : doc));
    if (changes.page !== undefined) setRecents(previous => previous.map(item => item.id === id ? { ...item, page: changes.page! } : item));
  }, []);

  const closeDocument = useCallback((id: string) => {
    const list = documentsRef.current;
    const index = list.findIndex(doc => doc.id === id);
    const doc = list[index];
    documentsRef.current = list.filter(item => item.id !== id);
    setDocuments(previous => previous.filter(item => item.id !== id));
    setActive(previous => previous === id ? (list[index + 1]?.id || list[index - 1]?.id || null) : previous);
    // Allow React to cancel page and thumbnail render tasks before destroying the worker.
    setTimeout(() => { if (doc) { disposeDocumentRasters(doc.pdf); void doc.pdf.loadingTask.destroy().catch(() => {}); } }, 100);
  }, []);

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'o') { event.preventDefault(); void chooseFile(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'w' && active) { event.preventDefault(); closeDocument(active); }
      if (event.key === 'Escape') { setHelp(false); setShowSettings(false); setError(''); }
      if (event.key === 'F1') { event.preventDefault(); setHelp(true); }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [chooseFile, active, closeDocument]);

  async function openRecent(recent: RecentFile) {
    if (recent.demo) await openDocument({ demo: true });
    else if (recent.path && native) await openDocument({ path: recent.path });
    else if (documentsRef.current.some(doc => doc.id === recent.id)) setActive(recent.id);
    else { setError(t("浏览器预览需要重新选择文件。Windows 安装版可直接打开最近文档。")); }
  }

  return <div className="app" onDragOver={event => { event.preventDefault(); if (!native) setDragging(true); }} onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDragging(false); }} onDrop={event => {
    event.preventDefault(); setDragging(false);
    if (!native) { const files = [...event.dataTransfer.files]; void (async () => { for (const file of files) await openDocument({ file }); })(); }
  }}>
    <input className="visually-hidden" ref={input} type="file" accept="application/pdf,.pdf" multiple aria-label={t("选择 PDF 文件")} onChange={event => {
      const files = [...(event.target.files || [])]; event.target.value = '';
      void (async () => { for (const file of files) await openDocument({ file }); })();
    }} />
    <header className="app-header">
      <div className="document-tabs" role="tablist" aria-label={t("已打开文档")}>
        <button className={`home-tab ${active === null ? 'active' : ''}`} role="tab" aria-selected={active === null} aria-label={t("首页")} title={t("首页")} onClick={() => setActive(null)}><Home size={16} /></button>
        <button className={`icon-button settings-button ${showSettings ? 'selected' : ''}`} aria-label={t("设置")} title={t("设置")} onClick={() => setShowSettings(true)}><SettingsIcon size={16} /></button>
        {documents.map(doc => <div className={`document-tab ${active === doc.id ? 'active' : ''}`} key={doc.id}>
          <button role="tab" aria-selected={active === doc.id} title={doc.name} onClick={() => setActive(doc.id)}><FileText size={14} /><span>{doc.name}</span></button>
          <button className="tab-close" title={t("关闭文档 (Ctrl W)")} aria-label={t(`关闭 ${doc.name}`)} onClick={() => closeDocument(doc.id)}><X size={13} /></button>
        </div>)}
        <button className="icon-button add-tab" aria-label={t("打开 PDF")} title={t("打开 PDF (Ctrl O)")} onClick={() => void chooseFile()}><Plus size={17} /></button>
      </div>
    </header>

    {activeDocument ? <Reader key={activeDocument.id} doc={activeDocument} onUpdate={updateDocument} onOpen={() => void chooseFile()} settings={settings} onSettingsChange={setSettings} onSettingsOpen={() => setShowSettings(true)} /> : <div className="home-layout">
      <aside className="home-sidebar">
        <div className="workspace-label">{t("我的工作空间")}</div>
        <button className="nav-item active"><Home size={17} />{t("阅读首页")}<span className="nav-indicator" /></button>
        <button className="nav-item" onClick={() => document.getElementById('recent-files')?.scrollIntoView({ behavior: 'smooth' })}><Clock3 size={17} />{t("最近阅读")}<span className="nav-count">{recents.length}</span></button>
        <button className="nav-item" onClick={() => void chooseFile()}><FolderOpen size={17} />{t("打开本地文件")}</button>
        <div className="sidebar-rule" />
        <div className="workspace-label">{t("开始探索")}</div>
        <button className="nav-item" onClick={() => void openDocument({ demo: true })}><BookOpen size={17} />{t("阅读指南")}<ChevronRight size={13} className="nav-end" /></button>
        <button className="nav-item" onClick={() => setHelp(true)}><Keyboard size={17} />{t("快捷键")}</button>
        <div className="sidebar-bottom"><div className="local-badge"><span className="local-icon"><ShieldCheck size={19} /></span><div><strong>{t("你的文档，只在本机")}</strong><small>{t("无需登录 · 离线阅读")}</small></div></div><div className="version-line"><span>DeepPage</span><span>v{version}</span></div></div>
      </aside>
      <main className="home-main">
        <div className="home-content">
          <section className="hero-card">
            <div className="hero-copy"><span className="hero-tag"><BookOpen size={13} />{t("轻阅读，深思考")}</span><h2>{t("每一份文档，")}<br />{t("都值得认真阅读。")}</h2><p>{t("打开你的 PDF，在清晰、安静的空间里，")}<br className="desktop-break" />{t("找回阅读的节奏。")}</p><button className="primary-button" onClick={() => void chooseFile()}><FolderOpen size={18} />{t("打开 PDF 文件")}<kbd>Ctrl O</kbd></button><div className="hero-drop-hint"><Upload size={13} />{t("也可以将 PDF 文件拖到这里")}</div></div>
            <div className="hero-art" aria-hidden="true"><div className="art-orbit orbit-one" /><div className="art-orbit orbit-two" /><div className="art-page page-back" /><div className="art-page page-middle" /><div className="art-page page-front"><div className="art-page-top"><span>DEEP<span>PAGE</span></span><MoreHorizontal size={16} /></div><div className="art-heading">A little space.<br />A deeper thought.</div><div className="art-rule" /><div className="art-line long" /><div className="art-line" /><div className="art-line medium" /><div className="art-quote"><span>“</span>Good things happen<br />one page at a time.</div><div className="art-line long" /><div className="art-line medium" /><div className="art-page-bottom"><span>THE READING COLLECTION</span><span>01</span></div></div><div className="art-float"><Check size={14} />{t("为专注而设计")}</div><div className="art-spark spark-one">✦</div><div className="art-spark spark-two">+</div></div>
          </section>
          <section id="recent-files" className="recents-section"><div className="section-heading"><h2>{t("最近阅读")}<span>{recents.length.toString().padStart(2, '0')}</span></h2><div className="recent-actions">{recents.length > 0 && <><label className="recent-search"><Search size={14} /><input aria-label={t("查找最近文档")} placeholder={t("查找文档")} value={recentQuery} onChange={event => setRecentQuery(event.target.value)} /></label><button className="icon-button" aria-label={t("清空阅读记录")} title={t("清空阅读记录（不会删除文件）")} onClick={() => setRecents([])}><Trash2 size={15} /></button></>}</div></div>
            {recents.length ? <div className="recent-list"><div className="recent-table-head"><span>{t("文档名称")}</span><span>{t("阅读进度")}</span><span>{t("上次打开")}</span><span /></div>{recents.filter(item => item.name.toLocaleLowerCase().includes(recentQuery.toLocaleLowerCase())).map(recent => <div className="recent-row" key={recent.id}><button className="recent-document" onClick={() => void openRecent(recent)}><span className="pdf-file-icon"><FileText size={22} /><small>PDF</small></span><span><strong>{recent.name}</strong><small>{fileSize(recent.size)}<span>·</span>{t(`${recent.pages} 页`)}{recent.demo ? t(" · 内置指南") : ''}</small></span></button><button className="recent-progress" onClick={() => void openRecent(recent)}><span>{t(`第 ${recent.page} / ${recent.pages} 页`)}</span><i><i style={{ width: `${recent.page / recent.pages * 100}%` }} /></i></button><span className="recent-time">{new Intl.DateTimeFormat(language, { month: 'short', day: 'numeric' }).format(recent.opened)}</span><button className="icon-button" aria-label={t(`移除记录 ${recent.name}`)} title={t("移除记录")} onClick={() => setRecents(previous => previous.filter(item => item.id !== recent.id))}><X size={14} /></button></div>)}{!recents.filter(item => item.name.toLocaleLowerCase().includes(recentQuery.toLocaleLowerCase())).length && <p className="no-recents">{t("没有匹配的文档")}</p>}</div> : <div className="empty-recents"><span className="empty-icon"><FilePlus2 size={27} strokeWidth={1.4} /></span><div><h3>{t("你的下一段阅读，从这里开始")}</h3><p>{t("打开第一份 PDF，它会出现在这里。")}</p></div><button className="text-button" onClick={() => void openDocument({ demo: true })}>{t("先看看阅读指南")}<ArrowRight size={15} /></button></div>}
          </section>
          <footer className="home-footer"><span>{t("少一点打扰，多一点沉浸。")}</span><span>MADE FOR THE WAY YOU READ</span></footer>
        </div>
      </main>
    </div>}

    {showSettings && <SettingsDialog updater={updater} settings={settings} onSave={setSettings} onClose={() => setShowSettings(false)} theme={theme} onThemeChange={setTheme} onHelp={() => { setShowSettings(false); setHelp(true); }} />}
    <UpdateNotice updater={updater} />
    {error && <div className="toast" role="alert"><FileText size={19} /><span>{error}</span><button className="icon-button" aria-label={t("关闭提示")} onClick={() => setError('')}><X size={16} /></button></div>}
    {loading && !passwordPrompt && <div className="loading-indicator" role="status"><LoaderCircle size={17} className="spin" /><span>{t("正在打开")}{loading}</span></div>}
    {dragging && <div className="drop-overlay"><div><ArrowDownToLine size={46} /><h2>{t("松开，开始阅读")}</h2><p>{t("支持 PDF 文件，可同时打开多份文档")}</p></div></div>}
    {passwordPrompt && <div className="modal-backdrop"><form className="modal password-modal" onSubmit={event => { event.preventDefault(); passwordPrompt.submit(password); setPasswordPrompt(null); setPassword(''); }}><LockKeyhole size={30} className="modal-icon" /><h2>{t("这份文档需要密码")}</h2><p>{passwordPrompt.reason === 2 ? t("密码不正确，请重新输入。") : t("输入文档的打开密码，继续阅读。")}</p><input autoFocus aria-label={t("文档密码")} type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder={t("输入密码")} /><div className="modal-actions"><button type="button" className="secondary-button" onClick={() => { setPasswordPrompt(null); setLoading(''); void loadTask.current?.destroy().catch(() => {}); }}>{t("取消")}</button><button className="primary-button" type="submit">{t("解锁文档")}<ArrowRight size={15} /></button></div></form></div>}
    {help && <div className="modal-backdrop" onClick={() => setHelp(false)}><section className="modal help-modal" role="dialog" aria-modal="true" aria-label={t("帮助与快捷键")} onClick={event => event.stopPropagation()}><button className="icon-button modal-close" aria-label={t("关闭帮助")} onClick={() => setHelp(false)}><X size={18} /></button><Brand /><p className="help-subtitle">{t("一个安静、轻巧的本地 PDF 阅读空间。")}</p><h3>{t("让操作更顺手")}</h3><div className="shortcut-list">{[[t("打开 PDF"), 'Ctrl', 'O'], [t("搜索文档"), 'Ctrl', 'F'], [t("关闭当前文档"), 'Ctrl', 'W'], [t("放大 / 缩小"), 'Ctrl', '+ / −'], [t("适合宽度"), 'Ctrl', '0'], [t("上一页 / 下一页"), '←', '→'], [t("第一页 / 最后一页"), 'Home', 'End']].map(([label, ...keys]) => <div key={label}><span>{label}</span><span>{keys.map(key => <kbd key={key}>{key}</kbd>)}</span></div>)}</div><div className="help-note"><ShieldCheck size={17} /><p>{t("文档在本机解析，不上传到服务器。扫描件可以阅读，文字搜索需要文档本身包含文字。")}</p></div><div className="help-version">DeepPage {version} · Tauri + PDF.js</div></section></div>}
  </div>;
}
