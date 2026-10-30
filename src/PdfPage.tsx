import { useEffect, useRef, useState } from 'react';
import { TextLayer, type PDFDocumentProxy } from './pdf';

interface Props {
  pdf: PDFDocumentProxy; page: number; scale: number; rotation: number;
  baseSize: { width: number; height: number }; query: string;
}

export function PdfPage({ pdf, page, scale, rotation, baseSize, query }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [size, setSize] = useState(baseSize);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: host.current?.closest('.reader-scroll'), rootMargin: '900px 0px',
    });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) { setReady(false); return; }
    if (!canvas.current || !text.current) return;
    let cancelled = false;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    let layer: TextLayer | undefined;
    setReady(false); setError('');
    void (async () => {
      try {
        const proxy = await pdf.getPage(page);
        if (cancelled) return;
        const viewport = proxy.getViewport({ scale, rotation: (proxy.rotate + rotation) % 360 });
        setSize({ width: viewport.width / scale, height: viewport.height / scale });
        const target = canvas.current!;
        // Keep individual page canvases bounded on high DPI displays.
        const ratio = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(12_000_000 / (viewport.width * viewport.height)));
        target.width = Math.ceil(viewport.width * ratio);
        target.height = Math.ceil(viewport.height * ratio);
        render = proxy.render({ canvas: target, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
        await render.promise;
        if (cancelled) return;
        text.current!.replaceChildren();
        layer = new TextLayer({ textContentSource: proxy.streamTextContent(), container: text.current!, viewport });
        await layer.render();
        if (!cancelled) setReady(true);
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) setError('此页暂时无法渲染');
      }
    })();
    return () => {
      cancelled = true; render?.cancel(); layer?.cancel();
      if (canvas.current) { canvas.current.width = 0; canvas.current.height = 0; }
      text.current?.replaceChildren();
    };
  }, [pdf, page, scale, rotation, visible]);

  useEffect(() => {
    text.current?.querySelectorAll('span').forEach(span => {
      span.classList.toggle('search-hit', !!query.trim() && (span.textContent || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
    });
  }, [query, ready]);

  // size already includes the rotation once an actual viewport has been measured.
  return <div ref={host} className="pdf-sheet" data-page={page}
    style={{ width: size.width * scale, height: size.height * scale, '--scale-factor': scale, '--total-scale-factor': scale } as React.CSSProperties}>
    <canvas ref={canvas} width={0} height={0} style={{ width: '100%', height: '100%', visibility: ready ? 'visible' : 'hidden' }} />
    <div ref={text} className="textLayer" />
    {!ready && <div className="page-placeholder">{error || `第 ${page} 页`}</div>}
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
  return <button ref={host} className={`thumbnail ${active ? 'active' : ''}`} onClick={onClick} title={`跳转到第 ${page} 页`}>
    <div className="thumbnail-paper"><canvas ref={canvas} width={0} height={0} /></div><span>{page}</span>
  </button>;
}
