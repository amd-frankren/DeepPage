import { readStorage, writeStorage } from './storage';

export type Engine = 'machine' | 'ai';
export interface Settings {
  engine: Engine;
  language: 'en' | 'zh-CN' | 'zh-TW';
  ai: { baseUrl: string; apiKey: string; model: string };
}

const KEY = 'deeppage.settings';
const defaults: Settings = { engine: 'ai', language: 'en', ai: { baseUrl: 'https://llm-api.amd.com', apiKey: '', model: 'gpt-6.1-sol' } };

export function loadSettings(): Settings {
  const raw = readStorage<unknown>(KEY, {});
  const saved = raw && typeof raw === 'object' ? raw as Partial<Settings> : {};
  const ai = saved.ai && typeof saved.ai === 'object' ? saved.ai : defaults.ai;
  return {
    engine: saved.engine === 'machine' ? 'machine' : 'ai',
    language: saved.language === 'zh-CN' || saved.language === 'zh-TW' ? saved.language : 'en',
    ai: {
      baseUrl: typeof ai.baseUrl === 'string' ? ai.baseUrl : defaults.ai.baseUrl,
      apiKey: typeof ai.apiKey === 'string' ? ai.apiKey : defaults.ai.apiKey,
      model: typeof ai.model === 'string' ? ai.model : defaults.ai.model,
    },
  };
}

export function saveSettings(settings: Settings) { writeStorage(KEY, settings); }

export function aiConfigured(settings: Settings) {
  return !!(settings.ai.baseUrl.trim() && settings.ai.model.trim() && settings.ai.apiKey.trim());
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
