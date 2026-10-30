import { readStorage, writeStorage } from './storage';

export type Engine = 'machine' | 'ai';
export interface Settings {
  engine: Engine;
  ai: { baseUrl: string; apiKey: string; model: string };
}

const KEY = 'deeppage.settings';
const defaults: Settings = { engine: 'machine', ai: { baseUrl: '', apiKey: '', model: '' } };

export function loadSettings(): Settings {
  const saved = readStorage<Partial<Settings>>(KEY, {});
  return {
    engine: saved.engine === 'ai' ? 'ai' : 'machine',
    ai: { ...defaults.ai, ...(saved.ai || {}) },
  };
}

export function saveSettings(settings: Settings) { writeStorage(KEY, settings); }

export function aiConfigured(settings: Settings) {
  return !!(settings.ai.baseUrl.trim() && settings.ai.model.trim());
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
