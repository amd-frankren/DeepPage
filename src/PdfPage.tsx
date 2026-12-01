import { useI18n } from './i18n';
import { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy } from './pdf';
import { getPageSize } from './pageSize';
import { acquirePageRaster } from './pageRaster';
import { usePageRaster } from './usePageRaster';
import { cropBox, pageFrame, type PageCrop } from './pageCrop';
import { PdfLinks, type PdfLinkTarget } from './pdfLinks';

interface Props {
  pdf: PDFDocumentProxy; page: number; scale: number; rotation: number;
  baseSize: { width: number; height: number }; query: string; highlight?: [number, number, number, number] | null;
  crop?: PageCrop | null;
  onNavigate: (link: PdfLinkTarget) => void;
}

export function PdfPage({ pdf, page, scale, rotation, baseSize, query, highlight, crop, onNavigate }: Props) {
  const t = useI18n();
  const host = useRef<HTMLDivElement>(null), text = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(baseSize);
  const raster = usePageRaster(pdf, page, scale, rotation, host, '.reader-scroll', `${scale}:${rotation}:${size.width}:${size.height}:${crop?.join(':')}`);
  const queryRef = useRef(query); queryRef.current = query;
  useEffect(() => {
    let cancelled = false;
    void getPageSize(pdf, page, rotation).then(next => { if (!cancelled) setSize(next); }).catch(() => {});
    return () => { cancelled = true; };
  }, [pdf, page, rotation]);
  useEffect(() => {
    if (!raster.ready || !raster.visibility.near || !text.current) return;
    let cancelled = false;
    let layer: TextLayer | undefined;
    const holder = text.current;
    const staging = document.createElement('div');
    staging.className = 'textLayer pending-text-layer'; staging.style.visibility = 'hidden';
    host.current?.append(staging);
    void (async () => {
      try {
        const proxy = await pdf.getPage(page);
        if (cancelled) return;
        const viewport = proxy.getViewport({ scale, rotation: (proxy.rotate + rotation) % 360 });
        layer = new TextLayer({ textContentSource: proxy.streamTextContent(), container: staging, viewport });
        await layer.render();
        if (!cancelled) {
          holder.replaceChildren(...staging.childNodes); holder.style.cssText = staging.style.cssText;
          holder.style.visibility = ''; holder.dataset.mainRotation = staging.dataset.mainRotation || '0';
          const term = queryRef.current.trim().toLocaleLowerCase();
          holder.querySelectorAll('span').forEach(span => span.classList.toggle('search-hit', !!term && (span.textContent || '').toLocaleLowerCase().includes(term)));
        }
      } catch { /* Text extraction failure must not hide an already painted PDF page. */ }
      finally { staging.remove(); }
    })();
    return () => { cancelled = true; layer?.cancel(); staging.remove(); };
  }, [pdf, page, scale, rotation, raster.painted, raster.ready, raster.visibility.near]);
  useEffect(() => {
    text.current?.querySelectorAll('span').forEach(span => span.classList.toggle('search-hit', !!query.trim() && (span.textContent || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  }, [query]);
  useEffect(() => { if (!raster.ready) text.current?.replaceChildren(); }, [raster.ready]);

  const frame = pageFrame(size.width, size.height, scale, cropBox(crop, rotation));
  return <div ref={host} className="pdf-sheet" data-page={page} data-render-state={raster.error ? 'error' : raster.ready ? 'ready' : 'loading'}
    style={{ ...frame.frame, '--scale-factor': scale, '--total-scale-factor': scale } as React.CSSProperties}>
    <div className="page-content" style={frame.content}>
    <div ref={raster.surface} className="page-raster" />
    <div ref={text} className="textLayer" />
    <PdfLinks pdf={pdf} page={page} rotation={rotation} near={raster.visibility.near} onNavigate={onNavigate} />
    {highlight && <div className="link-highlight" style={{ left: `${highlight[0] * 100}%`, top: `${highlight[1] * 100}%`, width: `${(highlight[2] - highlight[0]) * 100}%`, height: `${(highlight[3] - highlight[1]) * 100}%` }} />}
    </div>
    {!raster.ready && !raster.error && <div className="page-placeholder" role="status">{t('正在显示页面…')}</div>}
    {raster.error && <div className="page-render-error" role="alert"><span>{t(raster.ready ? '此页显示失败，已保留上次画面。' : '此页显示失败，请重试。')}</span><button onClick={raster.retry}>{t('重新显示页面')}</button></div>}
    <span className="page-number-label">{page}</span>
  </div>;
}

export function Thumbnail({ pdf, page, active, onClick, scale = 1 }: { pdf: PDFDocumentProxy; page: number; active: boolean; onClick: () => void; scale?: number }) {
  const t = useI18n();
  const host = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { root: host.current?.closest('.sidebar-content'), rootMargin: '200px' });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) { if (canvas.current) { canvas.current.width = 0; canvas.current.height = 0; } return; }
    let cancelled = false;
    let request: ReturnType<typeof acquirePageRaster> | undefined;
    void pdf.getPage(page).then(async proxy => {
      if (cancelled || !canvas.current) return;
      const viewport = proxy.getViewport({ scale: 130 * scale / proxy.getViewport({ scale: 1 }).width });
      request = acquirePageRaster(pdf, page, viewport.scale, 0, false);
      const raster = await request.promise;
      if (cancelled || !canvas.current) return;
      canvas.current.width = raster.width; canvas.current.height = raster.height;
      canvas.current.getContext('2d')!.drawImage(raster.canvas, 0, 0);
    }).catch(() => {}).finally(() => request?.release());
    return () => { cancelled = true; request?.release(); };
  }, [pdf, page, visible, scale]);
  return <button ref={host} className={`thumbnail ${active ? 'active' : ''}`} onClick={onClick} title={t(`跳转到第 ${page} 页`)}>
    <div className="thumbnail-paper"><canvas ref={canvas} width={0} height={0} style={{ width: 130 * scale }} /></div><span>{page}</span>
  </button>;
}
