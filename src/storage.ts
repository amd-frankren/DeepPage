export interface RecentFile {
  id: string; name: string; path?: string; size: number;
  page: number; pages: number; opened: number; demo?: boolean;
}

export function readStorage<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; }
  catch { return fallback; }
}

export function writeStorage(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { /* Reading remains available when local storage is full or disabled. */ }
}

export function readRecents(): RecentFile[] {
  const entries = readStorage<unknown>('deeppage.recents', []);
  if (!Array.isArray(entries)) return [];
  return entries.filter((r): r is RecentFile => r && typeof r.id === 'string'
    && typeof r.name === 'string' && Number.isInteger(r.page) && Number.isInteger(r.pages)
    && r.page >= 1 && r.pages >= r.page && Number.isFinite(r.size) && r.size >= 0
    && Number.isFinite(r.opened) && !Number.isNaN(new Date(r.opened).getTime())
    && (r.path === undefined || typeof r.path === 'string')).slice(0, 20);
}

export function fileSize(bytes: number) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
