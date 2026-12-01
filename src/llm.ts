import type { Settings } from './settings';
import { isTauri } from '@tauri-apps/api/core';
import { nativeAiRequest } from './nativeAi';

export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string }
export interface Usage { prompt: number; completion: number }

const API_VERSION = '2024-10-21';
const isAmd = (baseUrl: string) => { try { return new URL(baseUrl).hostname.toLowerCase() === 'llm-api.amd.com'; } catch { return false; } };

// AMD LLM Gateway uses Azure-style deployment URLs and the Ocp-Apim-Subscription-Key header; other gateways are OpenAI compatible.
function endpoint(ai: Settings['ai']) {
  const url = ai.baseUrl.trim().replace(/\/+$/, '');
  if (isAmd(url)) return `https://llm-api.amd.com/openai/deployments/${encodeURIComponent(ai.model.trim())}/chat/completions?api-version=${API_VERSION}`;
  return /\/chat\/completions$/.test(url) ? url : `${url}/chat/completions`;
}

function authHeaders(ai: Settings['ai']): Record<string, string> {
  const key = ai.apiKey.trim();
  if (!key) return {};
  return isAmd(ai.baseUrl) ? { 'Ocp-Apim-Subscription-Key': key } : { Authorization: `Bearer ${key}` };
}

async function request(ai: Settings['ai'], messages: ChatMessage[], stream: boolean, effort: Settings['ai']['reasoning'], signal?: AbortSignal) {
  let response: Response;
  const headers = { 'Content-Type': 'application/json', ...authHeaders(ai) };
  const body = JSON.stringify({ model: ai.model.trim(), messages, stream, reasoning_effort: effort, ...(stream ? { stream_options: { include_usage: true } } : {}) });
  try {
    response = isTauri() ? await nativeAiRequest(endpoint(ai), headers, body, signal) : await fetch(endpoint(ai), {
      method: 'POST', signal,
      headers, body,
    });
  } catch (error) {
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    if (isTauri()) throw error instanceof Error ? error : new Error(String(error));
    throw new Error('无法连接 AI 网关，请检查地址、网络或网关的跨域（CORS）设置');
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 200);
    const hint: Record<number, string> = { 401: 'Token 无效或已过期，请在设置中更新 Token', 403: '当前 Token 没有访问权限，请检查网关或模型权限', 404: '请检查接口地址与模型名称', 429: '请求过于频繁或额度不足，请稍后重试' };
    throw new Error(`AI 网关返回 ${response.status}${hint[response.status] ? `：${hint[response.status]}` : ''}${detail ? `；${detail}` : ''}`);
  }
  return response;
}

function usageOf(data: { usage?: { prompt_tokens?: number; completion_tokens?: number } }): Usage | undefined {
  return data.usage ? { prompt: data.usage.prompt_tokens || 0, completion: data.usage.completion_tokens || 0 } : undefined;
}

export async function chatComplete(ai: Settings['ai'], messages: ChatMessage[], signal?: AbortSignal, effort: Settings['ai']['reasoning'] = ai.reasoning) {
  const response = await request(ai, messages, false, effort, signal);
  const data = await response.json();
  return { text: String(data.choices?.[0]?.message?.content ?? '').trim(), usage: usageOf(data) };
}

export async function chatStream(ai: Settings['ai'], messages: ChatMessage[], onDelta: (text: string) => void, signal?: AbortSignal) {
  const response = await request(ai, messages, true, ai.reasoning, signal);
  if (response.headers.get('content-type')?.includes('application/json')) {
    const data = await response.json();
    const text = String(data.choices?.[0]?.message?.content || '');
    if (text) onDelta(text);
    return { usage: usageOf(data) };
  }
  if (!response.body) throw new Error('AI 网关没有返回内容');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '', usage: Usage | undefined;
  const consume = (raw: string) => {
    const line = raw.trim();
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try {
      const data = JSON.parse(payload);
      const delta = data.choices?.[0]?.delta?.content;
      if (delta) onDelta(String(delta));
      usage = usageOf(data) || usage;
    } catch { /* Ignore non-JSON keep-alive events. */ }
  };
  try { for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const raw of lines) consume(raw);
  }
    consume(buffer + decoder.decode());
  } finally { reader.releaseLock(); }
  return { usage };
}
