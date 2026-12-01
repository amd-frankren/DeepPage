import { t } from './i18n';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { TextLayer, type PDFDocumentProxy } from './pdf';
import { pageSize } from './pageSize';

interface Props {
  pdf: PDFDocumentProxy; page: number; scale: number; rotation: number;
  baseSize: { width: number; height: number }; query: string; translated?: boolean; children?: ReactNode;
}

export function PdfPage({ pdf, page, scale, rotation, baseSize, query, translated = false, children }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState(baseSize);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);
  const [textScale, setTextScale] = useState(scale);
  const [paint, setPaint] = useState(0);
  const [intrinsicRotation, setIntrinsicRotation] = useState(0);

  useEffect(() => {
    let active = true;
    void pageSize(pdf, page).then(size => {
      if (active) { setSize(size); setIntrinsicRotation(size.rotation); }
    }).catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [pdf, page]);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: host.current?.closest(translated ? '.pane-scroll' : '.reader-scroll'), rootMargin: '900px 0px',
    });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, [translated]);

  useEffect(() => {
    if (visible) return;
    const timer = window.setTimeout(() => {
      setReady(false);
      if (canvas.current) { canvas.current.width = 0; canvas.current.height = 0; }
      text.current?.replaceChildren();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    if (!canvas.current || !text.current) return;
    let cancelled = false;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    let layer: TextLayer | undefined;
    setError('');
    void (async () => {
      try {
        const proxy = await pdf.getPage(page);
        if (cancelled) return;
        const viewport = proxy.getViewport({ scale, rotation: (proxy.rotate + rotation) % 360 });
        const buffer = document.createElement('canvas');
        // Keep individual page canvases bounded on high DPI displays.
        const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12_000_000 / (viewport.width * viewport.height)));
        buffer.width = Math.ceil(viewport.width * ratio);
        buffer.height = Math.ceil(viewport.height * ratio);
        render = proxy.render({ canvas: buffer, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
        await render.promise;
        if (cancelled) return;
        const textBuffer = document.createElement('div');
        textBuffer.style.setProperty('--scale-factor', String(scale));
        textBuffer.style.setProperty('--total-scale-factor', String(scale));
        if (!translated) {
          layer = new TextLayer({ textContentSource: proxy.streamTextContent(), container: textBuffer, viewport });
          await layer.render();
        }
        if (cancelled || !canvas.current || !text.current) return;
        const target = canvas.current;
        target.width = buffer.width; target.height = buffer.height;
        target.getContext('2d')!.drawImage(buffer, 0, 0);
        text.current.replaceChildren(...textBuffer.childNodes);
        text.current.style.width = `${viewport.width}px`;
        text.current.style.height = `${viewport.height}px`;
        for (const property of ['--scale-round-x', '--scale-round-y']) {
          text.current.style.setProperty(property, textBuffer.style.getPropertyValue(property));
        }
        setTextScale(scale);
        setPaint(value => value + 1);
        setReady(true);
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) setError(t("此页暂时无法渲染"));
      }
    })();
    return () => {
      cancelled = true; render?.cancel(); layer?.cancel();
    };
  }, [pdf, page, scale, rotation, visible, translated]);

  useEffect(() => {
    text.current?.querySelectorAll('span').forEach(span => {
      span.classList.toggle('search-hit', !!query.trim() && (span.textContent || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    });
  }, [query, ready, paint]);

  const rotated = (intrinsicRotation + rotation) % 180 !== 0;
  return <div ref={host} className={`pdf-sheet${translated ? ' tsheet' : ''}`} data-page={translated ? undefined : page} data-tpage={translated ? page : undefined}
    style={{ width: (rotated ? size.height : size.width) * scale, height: (rotated ? size.width : size.height) * scale, '--scale-factor': textScale, '--total-scale-factor': textScale } as React.CSSProperties}>
    <canvas ref={canvas} width={0} height={0} style={{ width: '100%', height: '100%', visibility: ready ? 'visible' : 'hidden' }} />
    <div ref={text} className="textLayer" style={{ transform: `scale(${scale / textScale})`, transformOrigin: 'top left' }} />
    {children}
    {(!ready || error) && <div className="page-placeholder" role={error ? 'alert' : undefined}>{error || t('第 {page} 页', { page })}</div>}
    <span className="page-number-label">{page}</span>
  </div>;
}

export function Thumbnail({ pdf, page, active, onClick }: { pdf: PDFDocumentProxy; page: number; active: boolean; onClick: () => void }) {
  const host = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { root: host.current?.closest('.sidebar-content'), rootMargin: '200px' });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    void pdf.getPage(page).then(proxy => {
      if (cancelled || !canvas.current) return;
      const viewport = proxy.getViewport({ scale: 130 / proxy.getViewport({ scale: 1 }).width });
      canvas.current.width = viewport.width; canvas.current.height = viewport.height;
      render = proxy.render({ canvas: canvas.current, viewport });
      return render.promise;
    }).catch(() => {});
    return () => { cancelled = true; render?.cancel(); if (canvas.current) canvas.current.width = 0; };
  }, [pdf, page, visible]);
  return <button ref={host} className={`thumbnail ${active ? 'active' : ''}`} onClick={onClick} title={t('第 {page} 页', { page })}>
    <div className="thumbnail-paper"><canvas ref={canvas} width={0} height={0} /></div><span>{page}</span>
  </button>;
}
