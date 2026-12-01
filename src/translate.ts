import { chatComplete, type Usage } from './llm';
import type { Engine, Settings } from './settings';
import { invoke, isTauri } from '@tauri-apps/api/core';

const hasCjkOnly = (text: string) => !/[A-Za-z\u00c0-\u024f\u0400-\u04ff]/.test(text);

function chunks(text: string, limit: number) {
  const parts: string[] = [];
  let current = '';
  for (const piece of text.split(/(?<=[.!?。！？\n])\s*/)) {
    if (current && current.length + piece.length + 1 > limit) { parts.push(current); current = ''; }
    if (piece.length > limit) { for (let i = 0; i < piece.length; i += limit) parts.push(piece.slice(i, i + limit)); continue; }
    current += (current ? ' ' : '') + piece;
  }
  if (current) parts.push(current);
  return parts;
}

async function timedFetch(url: string, init: RequestInit, signal?: AbortSignal, timeout = 8000) {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  try { return await fetch(url, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

async function google(text: string, signal?: AbortSignal) {
  const response = await timedFetch('https://translate.googleapis.com/translate_a/single', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client: 'gtx', sl: 'auto', tl: 'zh-CN', dt: 't', q: text }),
  }, signal);
  if (!response.ok) throw new Error(`Google HTTP ${response.status}`);
  const data = await response.json();
  return (data[0] as unknown[][]).map(part => String(part[0] ?? '')).join('');
}

async function myMemory(text: string, signal?: AbortSignal) {
  const response = await timedFetch(`https://api.mymemory.translated.net/get?langpair=${encodeURIComponent('en|zh-CN')}&q=${encodeURIComponent(text)}`, {}, signal);
  if (!response.ok) throw new Error(`MyMemory HTTP ${response.status}`);
  const data = await response.json();
  if (data.responseStatus && Number(data.responseStatus) !== 200) throw new Error(String(data.responseDetails || data.responseStatus));
  return String(data.responseData?.translatedText || '');
}

async function machinePart(part: string, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (isTauri()) {
    const requestId = crypto.randomUUID();
    const cancel = () => { void invoke('cancel_machine_translation', { requestId }).catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const value = await invoke<string>('machine_translate', { requestId, text: part });
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      return value;
    } catch (error) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new Error(String(error));
    } finally { signal?.removeEventListener('abort', cancel); }
  }
  try { return await google(part, signal); }
  catch (error) {
    if (signal?.aborted) throw error;
    try {
      const translated: string[] = [];
      for (const piece of chunks(part, 450)) translated.push(await myMemory(piece, signal));
      return translated.join('');
    } catch (fallbackError) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new Error(`Machine translation unavailable: ${error instanceof Error ? error.message : 'Google connection failed'}; ${fallbackError instanceof Error ? fallbackError.message : 'MyMemory connection failed'}. HTTP 429 means the service is rate-limiting requests. Please retry later or use the Windows app's alternate translation channel.`);
    }
  }
}

// Free machine translation: no tokens are consumed. Tries Google first, then MyMemory as fallback.
export async function machineTranslate(text: string, signal?: AbortSignal): Promise<string> {
  if (hasCjkOnly(text)) return text;
  const out: string[] = [];
  for (const part of chunks(text, 1200)) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    out.push(await machinePart(part, signal));
  }
  return out.join('');
}

// Translates a list of paragraphs, keeping a strict one-to-one mapping with the input.
async function machineParagraphs(paragraphs: string[], signal?: AbortSignal): Promise<string[]> {
  const result = paragraphs.slice();
  const todo = paragraphs.map((text, index) => ({ text: text.replace(/\n+/g, ' '), index })).filter(item => !hasCjkOnly(item.text));
  let group: typeof todo = [], size = 0;
  const groups: (typeof todo)[] = [];
  for (const item of todo) {
    if (group.length && size + item.text.length > 1500) { groups.push(group); group = []; size = 0; }
    group.push(item); size += item.text.length + 1;
  }
  if (group.length) groups.push(group);
  for (const batch of groups) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    let lines: string[] | null = null;
    if (batch.length > 1 && batch.every(item => item.text.length < 1200)) {
      const joined = (await machinePart(batch.map(item => item.text).join('\n'), signal)).split(/\n+/).map(line => line.trim()).filter(Boolean);
      if (joined.length === batch.length) lines = joined;
    }
    if (!lines) { lines = []; for (const item of batch) lines.push(await machineTranslate(item.text, signal)); }
    batch.forEach((item, i) => { result[item.index] = lines![i]; });
  }
  return result;
}

const systemPrompt = '你是专业的文档翻译。把用户给出的文本翻译成简体中文。保持段落结构（段落之间保留空行），保留数字、公式、代码、专有名词和人名的原文写法。只输出译文，不要解释，不要添加任何前后缀。如果文本已是中文则原样输出。';

const paragraphPrompt = '你是专业的文档翻译。用户给出若干段落，每段以 [[编号]] 开头。把每段翻译成简体中文，输出时保持同样的 [[编号]] 标记且一段对应一段，不要合并、拆分、遗漏或重排。保留数字、公式、代码、专有名词和人名的原文写法。只输出译文，不要解释。如果某段已是中文则原样输出。';

export async function aiTranslate(text: string, settings: Settings, signal?: AbortSignal): Promise<{ text: string; usage?: Usage }> {
  if (hasCjkOnly(text)) return { text };
  return chatComplete(settings.ai, [{ role: 'system', content: systemPrompt }, { role: 'user', content: text }], signal, 'low');
}

async function aiParagraphs(paragraphs: string[], settings: Settings, signal?: AbortSignal): Promise<{ texts: string[]; usage?: Usage }> {
  const input = paragraphs.map((text, i) => `[[${i + 1}]] ${text.replace(/\n+/g, ' ')}`).join('\n\n');
  const { text, usage } = await chatComplete(settings.ai, [{ role: 'system', content: paragraphPrompt }, { role: 'user', content: input }], signal, 'low');
  const texts = paragraphs.map(() => '');
  const parts = text.split(/\[\[(\d+)\]\]/);
  let matched = 0;
  for (let i = 1; i < parts.length; i += 2) {
    const index = Number(parts[i]) - 1;
    if (index >= 0 && index < texts.length) { texts[index] = parts[i + 1].trim(); matched++; }
  }
  if (!matched) {
    const blocks = text.split(/\n{2,}/).map(block => block.trim()).filter(Boolean);
    if (blocks.length === paragraphs.length) blocks.forEach((block, i) => { texts[i] = block; });
    else texts[0] = text.trim();
  }
  return { texts: texts.map((value, i) => value || paragraphs[i]), usage };
}

export async function translateParagraphs(engine: Engine, paragraphs: string[], settings: Settings, signal?: AbortSignal): Promise<{ texts: string[]; usage?: Usage }> {
  if (!paragraphs.length) return { texts: [] };
  if (engine === 'ai') return paragraphs.every(hasCjkOnly) ? { texts: paragraphs } : aiParagraphs(paragraphs, settings, signal);
  return { texts: await machineParagraphs(paragraphs, signal) };
}

export async function translateText(engine: Engine, text: string, settings: Settings, signal?: AbortSignal): Promise<{ text: string; usage?: Usage }> {
  return engine === 'ai' ? aiTranslate(text, settings, signal) : { text: await machineTranslate(text, signal) };
}

export const translationPromptTokens = Math.ceil(paragraphPrompt.length * 1.3);
