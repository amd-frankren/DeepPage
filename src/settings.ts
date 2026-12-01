import { readStorage, writeStorage } from './storage';

export type Engine = 'machine' | 'ai';
export type Reasoning = 'low' | 'medium' | 'high';
export interface ReaderPreferences {
  defaultZoom: 'width' | 'page' | 'actual';
  wheelZoom: 'ctrl' | 'always' | 'off';
  zoomStep: number;
  sidebarVisible: boolean;
  sidebarPanel: 'outline' | 'thumbnails' | 'search';
  sidebarWidth: number;
  sidebarScale: number;
  outlineDepth: number | 'all';
  outlineExpansion: 'single' | 'subtree';
}
export const DEFAULT_READER: ReaderPreferences = {
  defaultZoom: 'width', wheelZoom: 'ctrl', zoomStep: 10,
  sidebarVisible: true, sidebarPanel: 'outline', sidebarWidth: 260, sidebarScale: 1,
  outlineDepth: 0, outlineExpansion: 'single',
};

export function normalizeReader(value: unknown): ReaderPreferences {
  const saved = value && typeof value === 'object' ? value as Partial<ReaderPreferences> : {};
  const number = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  return {
    defaultZoom: saved.defaultZoom === 'page' || saved.defaultZoom === 'actual' ? saved.defaultZoom : 'width',
    wheelZoom: saved.wheelZoom === 'always' || saved.wheelZoom === 'off' ? saved.wheelZoom : 'ctrl',
    zoomStep: number(saved.zoomStep, 10, 5, 25), sidebarVisible: saved.sidebarVisible !== false,
    sidebarPanel: saved.sidebarPanel === 'thumbnails' || saved.sidebarPanel === 'search' ? saved.sidebarPanel : 'outline',
    sidebarWidth: number(saved.sidebarWidth, 260, 180, 520), sidebarScale: number(saved.sidebarScale, 1, .75, 2),
    outlineDepth: saved.outlineDepth === 'all' ? 'all' : Math.round(number(saved.outlineDepth, 0, 0, 5)),
    outlineExpansion: saved.outlineExpansion === 'subtree' ? 'subtree' : 'single',
  };
}
export interface Settings {
  engine: Engine;
  reader: ReaderPreferences;
  ai: { baseUrl: string; apiKey: string; model: string; reasoning: Reasoning };
}

const KEY = 'deeppage.settings';
export const DEFAULT_GATEWAY = 'https://llm-api.amd.com';
export const DEFAULT_MODEL = 'gpt-6.1-sol';
const defaults: Settings = { engine: 'ai', reader: DEFAULT_READER, ai: { baseUrl: DEFAULT_GATEWAY, apiKey: '', model: DEFAULT_MODEL, reasoning: 'medium' } };

export function loadSettings(): Settings {
  const raw = readStorage<unknown>(KEY, {});
  const saved = raw && typeof raw === 'object' ? raw as Partial<Settings> : {};
  const string = (value: unknown) => typeof value === 'string' ? value.trim() : '';
  // Earlier builds defaulted to a non-working /v1 path and gpt-4o.
  const legacy = /llm-api\.amd\.com\/v1\/?$/i.test(string(saved.ai?.baseUrl));
  return {
    engine: saved.engine === 'machine' ? 'machine' : 'ai',
    reader: normalizeReader(saved.reader),
    ai: {
      baseUrl: legacy ? defaults.ai.baseUrl : string(saved.ai?.baseUrl) || defaults.ai.baseUrl,
      apiKey: string(saved.ai?.apiKey),
      model: legacy ? defaults.ai.model : string(saved.ai?.model) || defaults.ai.model,
      reasoning: ['low', 'medium', 'high'].includes(saved.ai?.reasoning as string) ? saved.ai!.reasoning : defaults.ai.reasoning,
    },
  };
}

export function saveSettings(settings: Settings) { writeStorage(KEY, settings); }

export function aiConfigured(settings: Settings) {
  return !!(settings.ai.apiKey.trim() && settings.ai.baseUrl.trim() && settings.ai.model.trim());
}

const cjk = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef\u3040-\u30ff\uac00-\ud7af]/g;

// Rough estimate without a tokenizer: CJK characters ≈ 1.3 tokens, other text ≈ 1 token per 4 characters.
export function estimateTokens(text: string) {
  const cjkCount = (text.match(cjk) || []).length;
  return Math.ceil(cjkCount * 1.3 + (text.length - cjkCount) / 4);
}

export function formatTokens(value: number) {
  return value >= 10000 ? `${(value / 10000).toFixed(1)} 万` : value.toLocaleString('zh-CN');
}
