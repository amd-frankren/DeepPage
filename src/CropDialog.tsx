import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from './i18n';
import type { PDFDocumentProxy } from './pdf';
import { acquirePageRaster } from './pageRaster';
import { getPageSize } from './pageSize';
import { displayBox } from './pdfText';
import { cropBox, validCrop, type PageCrop } from './pageCrop';

export function CropDialog({ pdf, page, rotation, crop, onApply, onClose }: {
  pdf: PDFDocumentProxy; page: number; rotation: number; crop?: PageCrop | null;
  onApply: (crop: PageCrop | null) => void; onClose: () => void;
}) {
  const t = useI18n();
  const stage = useRef<HTMLDivElement>(null), paper = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; previous: PageCrop } | null>(null);
  const [box, setBox] = useState<PageCrop>(() => cropBox(crop, rotation));
  const [size, setSize] = useState({ width: 595, height: 842 });
  const [available, setAvailable] = useState({ width: 600, height: 600 });
  const [error, setError] = useState(false), [ready, setReady] = useState(false), [version, setVersion] = useState(0);
  const scale = Math.max(.05, Math.min((available.width - 24) / size.width, (available.height - 24) / size.height, 1.5));
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable({ width: entry.contentRect.width, height: entry.contentRect.height }));
    if (stage.current) observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    let alive = true;
    void getPageSize(pdf, page, rotation).then(next => { if (alive) setSize(next); }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [pdf, page, rotation]);
  useEffect(() => {
    let cancelled = false;
    setError(false); setReady(false);
    const lease = acquirePageRaster(pdf, page, scale, rotation, true);
    void lease.promise.then(raster => {
      if (cancelled || !canvas.current) return;
      canvas.current.width = raster.width; canvas.current.height = raster.height;
      const context = canvas.current.getContext('2d', { alpha: false });
      if (!context) throw new Error('Canvas allocation failed');
      context.drawImage(raster.canvas, 0, 0); setReady(true);
    }).catch(() => { if (!cancelled) setError(true); }).finally(lease.release);
    return () => { cancelled = true; lease.release(); };
  }, [pdf, page, scale, rotation, version]);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => previous?.focus();
  }, []);
  const point = (event: React.PointerEvent) => {
    const rect = paper.current!.getBoundingClientRect();
    return { x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)), y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)) };
  };
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="crop-dialog" ref={dialog} role="dialog" aria-modal="true" aria-label={t('显示区域')} tabIndex={-1}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
        if (event.key === 'Tab') {
          const items = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input')];
          const first = items[0], last = items.at(-1);
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <div className="crop-title"><strong>{t('显示区域')}</strong><button className="icon-button" aria-label={t('取消')} onClick={onClose}><X size={18} /></button></div>
      <p>{t('拖框选择要显示的区域；应用于当前文档所有页面，原文与译文同步。')}</p>
      <div className="crop-stage" ref={stage}>
        <div className="crop-paper" ref={paper} style={{ width: size.width * scale, height: size.height * scale }}>
          <canvas ref={canvas} />
          {!ready && !error && <div className="page-placeholder">{t('正在显示页面…')}</div>}
          {error && <button className="crop-load-error" onClick={() => setVersion(value => value + 1)}>{t('此页显示失败，请重试。')}</button>}
          <div className="crop-selector" aria-label={t('拖框选择显示区域')} onPointerDown={event => {
            if (event.button !== 0 || !ready || error) return;
            event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
            start.current = { ...point(event), previous: box };
          }} onPointerMove={event => {
            if (!start.current) return;
            const end = point(event), origin = start.current;
            setBox([Math.min(origin.x, end.x), Math.min(origin.y, end.y), Math.max(origin.x, end.x), Math.max(origin.y, end.y)]);
          }} onPointerUp={event => {
            if (!start.current) return;
            if (!validCrop(box)) setBox(start.current.previous);
            start.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
          }} onPointerCancel={() => { if (start.current) setBox(start.current.previous); start.current = null; }}>
            <div className="crop-selection" style={{ left: `${box[0] * 100}%`, top: `${box[1] * 100}%`, width: `${(box[2] - box[0]) * 100}%`, height: `${(box[3] - box[1]) * 100}%` }} />
          </div>
        </div>
      </div>
      <div className="crop-fields">{['左侧隐藏 (%)', '顶部隐藏 (%)', '右侧隐藏 (%)', '底部隐藏 (%)'].map((label, index) => <label key={label}>{t(label)}<input type="number" min="0" max="95" step="0.5" value={Math.round((index < 2 ? box[index] : 1 - box[index]) * 1000) / 10} onChange={event => {
        const value = Number(event.target.value) / 100;
        const next = [...box] as PageCrop; next[index] = index < 2 ? value : 1 - value;
        if (validCrop(next)) setBox(next);
      }} /></label>)}</div>
      <div className="crop-actions"><button className="secondary-button" onClick={() => onApply(null)}>{t('恢复完整页面')}</button><span />
        <button className="secondary-button" onClick={onClose}>{t('取消')}</button>
        <button className="primary-button" disabled={!ready || error || !validCrop(box)} onClick={() => onApply(box[0] === 0 && box[1] === 0 && box[2] === 1 && box[3] === 1 ? null : displayBox(box, (360 - rotation) % 360))}>{t('应用显示区域')}</button>
      </div>
    </div>
  </div>;
}
