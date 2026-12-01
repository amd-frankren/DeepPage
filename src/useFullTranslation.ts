import { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from './pdf';
import { pageParagraphs } from './pdfText';
import { estimateTokens, type Engine, type Settings } from './settings';
import { translateParagraphs, translationPromptTokens } from './translate';
import { resultsFor } from './translateCache';
import { whenRenderIdle } from './renderGate';

export interface FullJob {
  engine: Engine;
  total: number;
  done: number;
  status: 'running' | 'paused' | 'done' | 'error';
  error: string;
  elapsedMs: number;
  tokens: number;
  notified: boolean;
}

const WORKERS = 3;

// Background whole-document translation that fills the shared cache page by page.
export function useFullTranslation(pdf: PDFDocumentProxy, settings: Settings) {
  const [job, setJob] = useState<FullJob | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const jobRef = useRef<FullJob | null>(null);
  const controller = useRef<AbortController | null>(null);
  const runId = useRef(0);

  const update = useCallback((patch: Partial<FullJob>) => {
    const next = jobRef.current ? { ...jobRef.current, ...patch } : null;
    jobRef.current = next;
    setJob(next);
  }, []);

  const run = useCallback((engine: Engine) => {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    const id = ++runId.current;
    const cache = resultsFor(pdf);
    const pending: number[] = [];
    for (let page = 1; page <= pdf.numPages; page++) if (!cache.has(`${engine}:${page}`)) pending.push(page);
    const base = jobRef.current && jobRef.current.engine === engine ? jobRef.current : null;
    const done = pdf.numPages - pending.length;
    jobRef.current = { engine, total: pdf.numPages, done, status: pending.length ? 'running' : 'done', error: '', elapsedMs: base?.elapsedMs ?? 0, tokens: base?.tokens ?? 0, notified: false };
    setJob(jobRef.current);
    if (!pending.length) return;
    let failed = false;
    let startedAt = Date.now();
    const baseElapsed = jobRef.current.elapsedMs;
    const tick = () => update({ elapsedMs: baseElapsed + Date.now() - startedAt });
    const timer = window.setInterval(() => { if (id === runId.current) tick(); }, 1000);
    const worker = async () => {
      while (!failed && !abort.signal.aborted) {
        const page = pending.shift();
        if (!page) return;
        try {
          await new Promise(resolve => setTimeout(resolve, 30));
          await whenRenderIdle();
          const { paragraphs } = await pageParagraphs(pdf, page);
          const sources = paragraphs.map(item => item.text);
          const { texts, usage } = await translateParagraphs(engine, sources, settingsRef.current, abort.signal);
          if (abort.signal.aborted) return;
          cache.set(`${engine}:${page}`, texts);
          const used = engine === 'ai' && sources.length
            ? (usage ? usage.prompt + usage.completion : sources.reduce((sum, text) => sum + estimateTokens(text), 0) + translationPromptTokens + texts.reduce((sum, text) => sum + estimateTokens(text), 0))
            : 0;
          const current = jobRef.current!;
          update({ done: current.done + 1, tokens: current.tokens + used });
        } catch (error) {
          if (abort.signal.aborted) return;
          failed = true;
          update({ status: 'error', error: error instanceof Error ? error.message : '翻译失败' });
        }
      }
    };
    void Promise.all(Array.from({ length: WORKERS }, worker)).then(() => {
      window.clearInterval(timer);
      if (id !== runId.current || abort.signal.aborted) return;
      tick();
      if (!failed) update({ status: 'done' });
    });
  }, [pdf, update]);

  const pause = useCallback(() => {
    controller.current?.abort();
    runId.current++;
    if (jobRef.current?.status === 'running') update({ status: 'paused' });
  }, [update]);

  const resume = useCallback(() => { if (jobRef.current) run(jobRef.current.engine); }, [run]);

  const cancel = useCallback(() => {
    controller.current?.abort();
    runId.current++;
    jobRef.current = null;
    setJob(null);
  }, []);

  const markNotified = useCallback(() => update({ notified: true }), [update]);

  useEffect(() => () => { controller.current?.abort(); runId.current++; }, []);

  return { job, start: run, pause, resume, cancel, markNotified };
}

export function formatDuration(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), s = total % 60;
  const pad = (value: number) => String(value).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// Remaining time from the average pace so far; unknown until a couple of pages are done.
export function estimateRemaining(job: FullJob) {
  if (job.done < 2 || job.elapsedMs < 1000) return null;
  return (job.elapsedMs / job.done) * (job.total - job.done);
}
