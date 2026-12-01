import { test, expect } from '@playwright/test';
import { chatComplete, chatStream } from '../src/llm';
import type { Settings } from '../src/settings';

const ai: Settings['ai'] = { baseUrl: 'https://llm-api.amd.com', apiKey: 'test-only', model: 'test-model', reasoning: 'medium' };
const oldWindow = Object.getOwnPropertyDescriptor(globalThis, 'window'), oldNative = Object.getOwnPropertyDescriptor(globalThis, 'isTauri');
let handler: (args: any) => Promise<void>;
let cancels: string[];
let requests: any[];
const timers: ReturnType<typeof setTimeout>[] = [];
test.beforeEach(() => {
  cancels = []; requests = [];
  Object.defineProperty(globalThis, 'isTauri', { configurable: true, value: true });
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { __TAURI_INTERNALS__: {
    transformCallback: () => 1,
    invoke: async (name: string, args: any) => {
      if (name === 'cancel_ai_request') { cancels.push(args.requestId); return; }
      if (name !== 'ai_request') throw new Error(`Unexpected command ${name}`);
      requests.push(args); return handler(args);
    },
  } } });
});
test.afterEach(() => {
  for (const timer of timers.splice(0)) clearTimeout(timer);
  if (oldWindow) Object.defineProperty(globalThis, 'window', oldWindow); else Reflect.deleteProperty(globalThis, 'window');
  if (oldNative) Object.defineProperty(globalThis, 'isTauri', oldNative); else Reflect.deleteProperty(globalThis, 'isTauri');
});
test('native streaming survives split UTF-8, unterminated SSE and command acknowledgement before channel completion', async () => {
  handler = async ({ events }) => {
    events.onmessage({ kind: 'headers', status: 200, contentType: 'text/event-stream' });
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"中文回答"}}]}\n\ndata: {"usage":{"prompt_tokens":12,"completion_tokens":4}}');
    timers.push(setTimeout(() => {
      for (let i = 0; i < bytes.length; i += 2) events.onmessage({ kind: 'chunk', data: [...bytes.slice(i, i + 2)] });
      events.onmessage({ kind: 'done' });
    }, 20));
  };
  let text = ''; const result = await chatStream(ai, [{ role: 'user', content: 'test' }], delta => { text += delta; });
  expect(text).toBe('中文回答'); expect(result.usage).toEqual({ prompt: 12, completion: 4 });
  expect(requests[0].headers['Ocp-Apim-Subscription-Key']).toBe('test-only');
  expect(requests[0].url).toContain('/openai/deployments/test-model/chat/completions');
  expect(JSON.parse(requests[0].body).stream).toBe(true);
});
test('native JSON replies support chat and translation, with HTTP authentication errors preserved', async () => {
  let status = 200;
  handler = async ({ events }) => {
    events.onmessage({ kind: 'headers', status, contentType: 'application/json' });
    events.onmessage({ kind: 'chunk', data: [...new TextEncoder().encode(status === 200 ? '{"choices":[{"message":{"content":"回答"}}]}' : '{"error":"invalid subscription key"}')] });
    events.onmessage({ kind: 'done' });
  };
  expect((await chatComplete(ai, [])).text).toBe('回答');
  let text = ''; await chatStream(ai, [], delta => { text += delta; }); expect(text).toBe('回答');
  status = 401; await expect(chatComplete(ai, [])).rejects.toThrow('AI 网关返回 401');
});
test('native connection diagnostics are preserved instead of being replaced with a browser CORS message', async () => {
  handler = async () => { throw '无法建立 AI 网关连接：certificate error'; };
  await expect(chatComplete(ai, [])).rejects.toThrow('certificate error');
});
test('stopping a streamed answer cancels the native request and ignores late chunks', async () => {
  const abort = new AbortController();
  handler = async ({ events }) => {
    events.onmessage({ kind: 'headers', status: 200, contentType: 'text/event-stream' });
    timers.push(setTimeout(() => { events.onmessage({ kind: 'chunk', data: [...new TextEncoder().encode('data: {"choices":[{"delta":{"content":"first"}}]}\n\n')] }); }, 10));
  };
  await expect(chatStream(ai, [], () => abort.abort(), abort.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(cancels).toEqual([requests[0].requestId]);
});
