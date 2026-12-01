import type { PDFDocumentProxy } from './pdf';
import type { Engine, Settings } from './settings';

export function translationKey(engine: Engine, page: number, settings: Settings) {
  return engine === 'machine' ? `machine:${page}` : `ai:${settings.ai.baseUrl}:${settings.ai.model}:${page}`;
}

const results = new WeakMap<PDFDocumentProxy, Map<string, string[]>>();

// Translated paragraphs per document, keyed by "engine:page"; shared by the live preview and the full-document job.
export function resultsFor(pdf: PDFDocumentProxy) {
  let map = results.get(pdf);
  if (!map) { map = new Map(); results.set(pdf, map); }
  return map;
}
