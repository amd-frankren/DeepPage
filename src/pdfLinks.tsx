import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from './pdf';
import { useI18n } from './i18n';

export type PdfLinkTarget = { dest?: unknown; action?: string };
export async function resolvePdfDestination(pdf: PDFDocumentProxy, destination: unknown, rotation: number) {
  const dest = typeof destination === 'string' ? await pdf.getDestination(destination) : destination;
  if (!Array.isArray(dest) || dest.length < 2) throw new Error('文档链接的目标无效或不存在');
  const page = typeof dest[0] === 'number' ? dest[0] + 1 : (await pdf.getPageIndex(dest[0])) + 1;
  if (!Number.isInteger(page) || page < 1 || page > pdf.numPages) throw new Error('文档链接的目标页无效');
  const proxy = await pdf.getPage(page), viewport = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + rotation) % 360 });
  const [left, , , top] = proxy.view;
  const kind = dest[1]?.name;
  const number = (value: unknown, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  let x = left, y = top, rect: number[] | undefined;
  if (kind === 'XYZ') { x = number(dest[2], left); y = number(dest[3], top); }
  else if (kind === 'FitH' || kind === 'FitBH') y = number(dest[2], top);
  else if (kind === 'FitV' || kind === 'FitBV') x = number(dest[2], left);
  else if (kind === 'FitR') {
    if (!dest.slice(2, 6).every((v: unknown) => typeof v === 'number' && Number.isFinite(v)) || dest.length < 6) throw new Error('文档链接的目标区域无效');
    const v = [...viewport.convertToViewportPoint(dest[2], dest[3]), ...viewport.convertToViewportPoint(dest[4], dest[5])];
    rect = [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.abs(v[2] - v[0]), Math.abs(v[3] - v[1])];
    if (!rect[2] || !rect[3]) throw new Error('文档链接的目标区域无效');
  } else if (kind !== 'Fit' && kind !== 'FitB') throw new Error('文档链接的目标类型不受支持');
  const point = rect ?? viewport.convertToViewportPoint(x, y);
  return { page, kind: kind as string, x: Math.max(0, Math.min(1, point[0] / viewport.width)), y: Math.max(0, Math.min(1, point[1] / viewport.height)),
    width: viewport.width, height: viewport.height, rect, zoom: kind === 'XYZ' && typeof dest[4] === 'number' && dest[4] > 0 && Number.isFinite(dest[4]) ? dest[4] as number : undefined };
}
type Region = { id: string; box: number[]; target: PdfLinkTarget; label: string };
const actions = new Set(['NextPage', 'PrevPage', 'FirstPage', 'LastPage', 'GoBack', 'GoForward']);
export function PdfLinks({ pdf, page, rotation, near, onNavigate }: { pdf: PDFDocumentProxy; page: number; rotation: number; near: boolean; onNavigate: (link: PdfLinkTarget) => void }) {
  const t = useI18n();
  const [regions, setRegions] = useState<Region[]>([]), [error, setError] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!near) return;
    let cancelled = false; setError(false); setRegions([]);
    void (async () => {
      const proxy = await pdf.getPage(page), annotations = await proxy.getAnnotations({ intent: 'display' });
      const viewport = proxy.getViewport({ scale: 1, rotation: (proxy.rotate + rotation) % 360 });
      const next: Region[] = [];
      for (const data of annotations) {
        if (data.subtype !== 'Link') continue;
        let dest: unknown = data.dest;
        const url = data.url || data.unsafeUrl;
        if (!dest && typeof url === 'string' && url.startsWith('#')) {
          const fragment = url.slice(1), params = new URLSearchParams(fragment), named = params.get('nameddest');
          if (named) dest = named;
          else if (params.has('page')) {
            const number = Number(params.get('page'));
            if (Number.isInteger(number) && number >= 1 && number <= pdf.numPages) dest = [number - 1, { name: 'Fit' }];
          } else if (fragment && !fragment.includes('=')) { try { dest = decodeURIComponent(fragment); } catch { /* Malformed fragments have no action. */ } }
        }
        if (!dest && !actions.has(data.action)) continue;
        const rects: number[][] = [];
        if (data.quadPoints?.length >= 8) {
          for (let i = 0; i + 7 < data.quadPoints.length; i += 8) {
            const xs = [], ys = [];
            for (let p = 0; p < 8; p += 2) { const [x, y] = viewport.convertToViewportPoint(data.quadPoints[i + p], data.quadPoints[i + p + 1]); xs.push(x); ys.push(y); }
            rects.push([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
          }
        } else if (data.rect?.length === 4) {
          const r = [...viewport.convertToViewportPoint(data.rect[0], data.rect[1]), ...viewport.convertToViewportPoint(data.rect[2], data.rect[3])]; rects.push([Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]);
        }
        for (const [i, rect] of rects.entries()) {
          const box = rect.map((n, index) => Math.max(0, Math.min(1, n / (index % 2 ? viewport.height : viewport.width))));
          if (!box.every(Number.isFinite) || box[2] <= box[0] || box[3] <= box[1]) continue;
          next.push({ id: `${data.id}:${i}`, box, target: { dest, action: data.action }, label: data.contentsObj?.str || '' });
        }
      }
      if (!cancelled) setRegions(next);
    })().catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [pdf, page, rotation, near, retry]);
  if (!near) return null;
  return <div className="pdf-links">
    {regions.map((region, i) => <a key={region.id} href="#pdf-reference" data-pdf-link={region.id} aria-label={region.label || `${t('文档内部链接')} ${i + 1}`} title={region.label || t('跳转到文档引用')}
      style={{ left: `${region.box[0] * 100}%`, top: `${region.box[1] * 100}%`, width: `${(region.box[2] - region.box[0]) * 100}%`, height: `${(region.box[3] - region.box[1]) * 100}%` }}
      onMouseDown={event => event.stopPropagation()} onMouseUp={event => event.stopPropagation()}
      onClick={event => { event.preventDefault(); event.stopPropagation(); onNavigate(region.target); }} />)}
    {error && <button className="pdf-links-error" onClick={() => setRetry(n => n + 1)}>{t('链接加载失败，点击重试')}</button>}
  </div>;
}
