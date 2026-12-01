import { Channel, invoke } from '@tauri-apps/api/core';

type Event = { kind: 'headers'; status: number; contentType: string } | { kind: 'chunk'; data: number[] } | { kind: 'done' };
export function nativeAiRequest(url: string, headers: Record<string, string>, body: string, signal?: AbortSignal): Promise<Response> {
  if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    let finished = false;
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const fail = (error: unknown) => {
      if (finished) return; finished = true; cleanup();
      const reason = error instanceof Error ? error : new Error(String(error));
      reject(reason); controller.error(reason);
    };
    const abort = () => { fail(new DOMException('Aborted', 'AbortError')); void invoke('cancel_ai_request', { requestId }).catch(() => {}); };
    const stream = new ReadableStream<Uint8Array>({ start(value) { controller = value; }, cancel() { abort(); } });
    const events = new Channel<Event>();
    events.onmessage = event => {
      if (finished) return;
      if (event.kind === 'headers') {
        try { resolve(new Response([204, 205, 304].includes(event.status) ? null : stream, { status: event.status, headers: { 'content-type': event.contentType } })); }
        catch (error) { fail(error); }
      } else if (event.kind === 'chunk') controller.enqueue(new Uint8Array(event.data));
      else { finished = true; cleanup(); controller.close(); }
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    // Channel completion can arrive after the command acknowledgement; only Done closes the stream.
    void invoke('ai_request', { requestId, url, headers, body, events }).catch(fail);
  });
}
