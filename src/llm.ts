import type { Settings } from './settings';
import { t } from './i18n';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface Usage { prompt: number; completion: number }

function endpoint(baseUrl: string, model: string) {
  const url = baseUrl.trim().replace(/\/+$/, '');
  if (new URL(url).hostname === 'llm-api.amd.com' && !url.includes('/chat/completions')) {
    return `${url}/openai/deployments/${encodeURIComponent(model.trim())}/chat/completions?api-version=2024-10-21`;
  }
  return /\/chat\/completions$/.test(url) ? url : `${url}/chat/completions`;
}

async function request(ai: Settings['ai'], messages: ChatMessage[], stream: boolean, signal?: AbortSignal) {
  let response: Response;
  try {
    const url = endpoint(ai.baseUrl, ai.model);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (new URL(url).hostname === 'llm-api.amd.com') headers['Ocp-Apim-Subscription-Key'] = ai.apiKey.trim();
    else if (ai.apiKey.trim()) headers.Authorization = `Bearer ${ai.apiKey.trim()}`;
    response = await fetch(url, {
      method: 'POST', signal,
      headers,
      body: JSON.stringify({ model: ai.model.trim(), messages, stream, ...(/^gpt-(?:5|6)|^o[134]/.test(ai.model) ? { reasoning_effort: stream ? 'medium' : 'low' } : { temperature: 0.2 }), ...(stream ? { stream_options: { include_usage: true } } : {}) }),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new Error(t('无法连接 AI 网关，请检查地址、网络或网关的跨域（CORS）设置'));
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    throw new Error(`${t('AI 网关返回')} ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  return response;
}

function usageOf(data: { usage?: { prompt_tokens?: number; completion_tokens?: number } }): Usage | undefined {
  return data.usage ? { prompt: data.usage.prompt_tokens || 0, completion: data.usage.completion_tokens || 0 } : undefined;
}

export async function chatComplete(ai: Settings['ai'], messages: ChatMessage[], signal?: AbortSignal) {
  const response = await request(ai, messages, false, signal);
  const data = await response.json();
  return { text: String(data.choices?.[0]?.message?.content ?? '').trim(), usage: usageOf(data) };
}

export async function chatStream(ai: Settings['ai'], messages: ChatMessage[], onDelta: (text: string) => void, signal?: AbortSignal) {
  const response = await request(ai, messages, true, signal);
  if (!response.body) throw new Error(t('AI 网关没有返回内容'));
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', usage: Usage | undefined;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const raw of lines) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const data = JSON.parse(payload);
        const delta = data.choices?.[0]?.delta?.content;
        if (delta) onDelta(String(delta));
        usage = usageOf(data) || usage;
      } catch { /* Ignore keep-alive or partial lines. */ }
    }
  }
  return { usage };
}
