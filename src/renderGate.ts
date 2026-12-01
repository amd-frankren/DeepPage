// Page rendering has priority over background text extraction: both share one pdf.js worker.
let rendering = 0;
const waiters = new Set<() => void>();

export function beginRender() { rendering++; }

export function endRender() {
  rendering = Math.max(0, rendering - 1);
  if (!rendering) { const pending = [...waiters]; waiters.clear(); pending.forEach(resolve => resolve()); }
}

// Resolves when no page is rendering, or after maxMs so translation never stalls.
export function whenRenderIdle(maxMs = 2500): Promise<void> {
  if (!rendering) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); waiters.delete(finish); resolve(); };
    const timer = setTimeout(finish, maxMs);
    waiters.add(finish);
  });
}
