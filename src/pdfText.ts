import type { PDFDocumentProxy } from './pdf';

const cache = new WeakMap<PDFDocumentProxy, Map<number, string>>();
export interface Paragraph {
  text: string; left: number; top: number; width: number; height: number; font: number;
}
const layouts = new WeakMap<PDFDocumentProxy, Map<number, Promise<{ width: number; height: number; paragraphs: Paragraph[] }>>>();

export function pageParagraphs(pdf: PDFDocumentProxy, page: number) {
  let pages = layouts.get(pdf);
  if (!pages) { pages = new Map(); layouts.set(pdf, pages); }
  let result = pages.get(page);
  if (!result) {
    result = (async () => {
      const proxy = await pdf.getPage(page);
      const viewport = proxy.getViewport({ scale: 1, rotation: 0 });
      const content = await proxy.getTextContent();
      const paragraphs: Paragraph[] = [];
      let block: Paragraph | undefined;
      let lastY = 0, lastRight = 0;
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const font = Math.abs(item.height) || Math.hypot(item.transform[2], item.transform[3]) || 10;
        const left = item.transform[4], top = viewport.height - item.transform[5] - font * .85;
        const width = Math.max(item.width, font * .3), height = font * 1.1;
        const gap = Math.abs(top - lastY);
        const sameLine = gap < font * .5;
        if (!block || gap > Math.max(font, block.font) * 1.9 || (!sameLine && left > block.left + block.width + font) ||
          (sameLine && left - lastRight > font * 1.5) || Math.abs(font - block.font) > block.font * .25) {
          block = { text: item.str, left, top, width, height, font };
          paragraphs.push(block);
        } else {
          block.text += ' ' + item.str;
          const right = Math.max(block.left + block.width, left + width);
          const bottom = Math.max(block.top + block.height, top + height);
          block.left = Math.min(block.left, left); block.top = Math.min(block.top, top);
          block.width = right - block.left; block.height = bottom - block.top;
        }
        lastY = top; lastRight = left + width;
      }
      return { width: viewport.width, height: viewport.height, paragraphs };
    })();
    pages.set(page, result);
    void result.catch(() => pages.delete(page));
  }
  return result;
}

interface Item { str: string; transform: number[]; hasEOL?: boolean; height?: number }

// Rebuild readable paragraphs from positioned text items: new line on y change, new paragraph on a large vertical gap.
export async function pageText(pdf: PDFDocumentProxy, page: number): Promise<string> {
  let pages = cache.get(pdf);
  if (!pages) { pages = new Map(); cache.set(pdf, pages); }
  const hit = pages.get(page);
  if (hit !== undefined) return hit;
  const proxy = await pdf.getPage(page);
  const content = await proxy.getTextContent();
  const paragraphs: string[] = [];
  let line = '', lastY: number | null = null, lastHeight = 10, paragraph = '';
  const flushLine = () => {
    const value = line.replace(/\s+/g, ' ').trim();
    if (value) paragraph += (paragraph && !/[-\u00AD]$/.test(paragraph) && !/[\u3000-\u9fff]$/.test(paragraph) ? ' ' : '') + value;
    line = '';
  };
  const flushParagraph = () => { flushLine(); if (paragraph.trim()) paragraphs.push(paragraph.trim()); paragraph = ''; };
  for (const raw of content.items) {
    if (!('str' in raw)) continue;
    const item = raw as unknown as Item;
    const y = item.transform[5];
    const height = Math.abs(item.height || item.transform[3] || lastHeight) || lastHeight;
    if (lastY !== null && Math.abs(y - lastY) > height * .5 && item.str.trim()) {
      const gap = Math.abs(y - lastY);
      flushLine();
      if (gap > Math.max(height, lastHeight) * 1.9) flushParagraph();
    }
    if (item.str.trim()) { lastY = y; lastHeight = height; }
    line += item.str;
    if (item.hasEOL) flushLine();
  }
  flushParagraph();
  const text = paragraphs.join('\n\n');
  pages.set(page, text);
  return text;
}

export async function allPagesText(pdf: PDFDocumentProxy, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<string[]> {
  const result: string[] = [];
  for (let page = 1; page <= pdf.numPages; page++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    result.push(await pageText(pdf, page));
    onProgress?.(page);
  }
  return result;
}
