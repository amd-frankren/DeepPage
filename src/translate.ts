import { chatComplete, type Usage } from './llm';
import type { Engine, Settings } from './settings';
import { t } from './i18n';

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
  if (!response.ok) throw new Error(String(response.status));
  const data = await response.json();
  return (data[0] as unknown[][]).map(part => String(part[0] ?? '')).join('');
}

async function myMemory(text: string, signal?: AbortSignal) {
  const response = await timedFetch(`https://api.mymemory.translated.net/get?langpair=${encodeURIComponent('en|zh-CN')}&q=${encodeURIComponent(text)}`, {}, signal);
  if (!response.ok) throw new Error(String(response.status));
  const data = await response.json();
  if (data.responseStatus && Number(data.responseStatus) !== 200) throw new Error(String(data.responseDetails || data.responseStatus));
  return String(data.responseData?.translatedText || '');
}

// Free machine translation: no tokens are consumed. Tries Google first, then MyMemory as fallback.
export async function machineTranslate(text: string, signal?: AbortSignal): Promise<string> {
  if (hasCjkOnly(text)) return text;
  const out: string[] = [];
  for (const part of chunks(text, 1200)) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    try { out.push(await google(part, signal)); }
    catch (error) {
      if (signal?.aborted) throw error;
      try {
        const small = chunks(part, 450);
        const translated: string[] = [];
        for (const piece of small) translated.push(await myMemory(piece, signal));
        out.push(translated.join(''));
      } catch {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        throw new Error(t('机器翻译服务暂时无法访问，请检查网络，或改用 AI 翻译'));
      }
    }
  }
  return out.join('');
}

const systemPrompt = '你是专业的文档翻译。把用户给出的文本翻译成简体中文。保持段落结构（段落之间保留空行），保留数字、公式、代码、专有名词和人名的原文写法。只输出译文，不要解释，不要添加任何前后缀。如果文本已是中文则原样输出。';

export async function aiTranslate(text: string, settings: Settings, signal?: AbortSignal): Promise<{ text: string; usage?: Usage }> {
  if (hasCjkOnly(text)) return { text };
  return chatComplete(settings.ai, [{ role: 'system', content: systemPrompt }, { role: 'user', content: text }], signal);
}

export async function translateText(engine: Engine, text: string, settings: Settings, signal?: AbortSignal): Promise<{ text: string; usage?: Usage }> {
  return engine === 'ai' ? aiTranslate(text, settings, signal) : { text: await machineTranslate(text, signal) };
}

export const translationPromptTokens = Math.ceil(systemPrompt.length * 1.3);

export async function translateParagraphs(engine: Engine, sources: string[], settings: Settings, signal: AbortSignal) {
  if (!sources.length) return { texts: [] as string[], usage: undefined };
  if (engine === 'machine') {
    const texts: string[] = [];
    for (const source of sources) texts.push(await machineTranslate(source, signal));
    return { texts, usage: undefined };
  }
  const result = await chatComplete(settings.ai, [
    { role: 'system', content: systemPrompt + ' 用户提供 JSON 字符串数组。逐项翻译并仅返回同样长度和顺序的 JSON 字符串数组，不要合并或删除项目。' },
    { role: 'user', content: JSON.stringify(sources) },
  ], signal);
  const content = result.text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  let texts: unknown;
  try { texts = JSON.parse(content); }
  catch { throw new Error(t('AI 翻译未返回有效的 JSON，请重试')); }
  if (!Array.isArray(texts) || texts.length !== sources.length || !texts.every(text => typeof text === 'string' && text.trim())) {
    throw new Error(t('AI 翻译段落数量不匹配，请重试'));
  }
  return { texts: texts as string[], usage: result.usage };
}
