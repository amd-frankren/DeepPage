import type { PDFDocumentProxy } from './pdf';

export interface Paragraph {
  text: string;
  // Bounding box as fractions of the unrotated page: left, top, right, bottom (top-left origin).
  box: [number, number, number, number];
  // Font height and line pitch in PDF units (CSS px at scale 1), and the number of source lines.
  fh: number; step: number; lines: number;
}
export interface PageParagraphs { paragraphs: Paragraph[]; rotate: number }

const cache = new WeakMap<PDFDocumentProxy, Map<number, PageParagraphs>>();

interface Item { str: string; transform: number[]; width?: number; hasEOL?: boolean; height?: number }

const store = (pdf: PDFDocumentProxy) => {
  let pages = cache.get(pdf);
  if (!pages) { pages = new Map(); cache.set(pdf, pages); }
  return pages;
};

export const peekParagraphs = (pdf: PDFDocumentProxy, page: number) => store(pdf).get(page);

// Rebuild readable paragraphs from positioned text items: new line on y change, new paragraph on a large vertical gap or font change.
export async function pageParagraphs(pdf: PDFDocumentProxy, page: number): Promise<PageParagraphs> {
  const pages = store(pdf);
  const hit = pages.get(page);
  if (hit) return hit;
  const proxy = await pdf.getPage(page);
  const content = await proxy.getTextContent();
  const [vx0, vy0, vx1, vy1] = proxy.view;
  const vw = Math.max(1, vx1 - vx0), vh = Math.max(1, vy1 - vy0);
  const paragraphs: Paragraph[] = [];
  let line = '', lastY: number | null = null, lastHeight = 10, paragraph = '';
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  let heights: number[] = [], lineYs: number[] = [], lastEndX: number | null = null;
  const median = (values: number[]) => { const sorted = values.slice().sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] ?? 0; };
  const flushLine = () => {
    const value = line.replace(/\s+/g, ' ').trim();
    if (value) paragraph += (paragraph && !/[-\u00AD]$/.test(paragraph) && !/[\u3000-\u9fff]$/.test(paragraph) ? ' ' : '') + value;
    line = '';
  };
  const flushParagraph = () => {
    flushLine();
    const text = paragraph.trim();
    if (text) {
      const clamp = (value: number) => Math.max(0, Math.min(1, value));
      const fh = median(heights) || 10;
      const ys = [...new Set(lineYs.map(value => Math.round(value)))].sort((a, b) => b - a);
      const steps = ys.slice(1).map((value, i) => ys[i] - value).filter(value => value > 0);
      paragraphs.push({
        text, fh, lines: Math.max(1, ys.length), step: steps.length ? median(steps) : fh * 1.2,
        box: x1 > x0 ? [clamp((x0 - vx0) / vw), clamp(1 - (y1 - vy0) / vh), clamp((x1 - vx0) / vw), clamp(1 - (y0 - vy0) / vh)] : [0, 0, 0, 0],
      });
    }
    paragraph = ''; x0 = y0 = Infinity; x1 = y1 = -Infinity; heights = []; lineYs = [];
  };
  for (const raw of content.items) {
    if (!('str' in raw)) continue;
    const item = raw as unknown as Item;
    const y = item.transform[5];
    const height = Math.abs(item.height || item.transform[3] || lastHeight) || lastHeight;
    if (lastY !== null && Math.abs(y - lastY) > height * .5 && item.str.trim()) {
      const gap = Math.abs(y - lastY);
      flushLine();
      const sizeJump = Math.max(height, lastHeight) / Math.max(1, Math.min(height, lastHeight)) > 1.25;
      if (gap > Math.max(height, lastHeight) * 1.5 || (sizeJump && gap > Math.max(height, lastHeight) * 1.2)) flushParagraph();
    } else if (lastY !== null && lastEndX !== null && item.str.trim() && item.transform[4] - lastEndX > height * 1.5) {
      // Same line but far apart horizontally: a separate cell or diagram label.
      flushParagraph();
    }
    if (item.str.trim()) {
      lastY = y; lastHeight = height;
      const x = item.transform[4], width = item.width ?? 0;
      lastEndX = x + width;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x + width);
      y0 = Math.min(y0, y - height * .2); y1 = Math.max(y1, y + height * .85);
      heights.push(height); lineYs.push(y);
    }
    line += item.str;
    if (item.hasEOL) flushLine();
  }
  flushParagraph();
  const result = { paragraphs, rotate: proxy.rotate || 0 };
  pages.set(page, result);
  return result;
}

export async function pageText(pdf: PDFDocumentProxy, page: number): Promise<string> {
  return (await pageParagraphs(pdf, page)).paragraphs.map(item => item.text).join('\n\n');
}

// Box of a paragraph in the displayed (rotated) page, as fractions: [left, top, right, bottom].
export function displayBox(box: Paragraph['box'], rotation: number): [number, number, number, number] {
  const [l, t, r, b] = box;
  switch (((rotation % 360) + 360) % 360) {
    case 90: return [1 - b, l, 1 - t, r];
    case 180: return [1 - r, 1 - b, 1 - l, 1 - t];
    case 270: return [t, 1 - r, b, 1 - l];
    default: return box;
  }
}

export async function allPagesText(pdf: PDFDocumentProxy, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<string[]> {
  const result: string[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    result.push(await pageText(pdf, page));
    onProgress?.(page);
    // Leave the pdf.js worker free for page rendering between extractions.
    if (page % 4 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  return result;
}
