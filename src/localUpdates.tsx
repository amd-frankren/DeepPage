import { useCallback, useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { useI18n } from './i18n';

interface Config { enabled: boolean; directory: string }
interface Release { version: string; build: { id: string; timestamp: number } }
interface Status { config: Config; currentVersion: string; currentBuild: Release['build']; available: Release | null }
export function useLocalUpdates() {
  const native = isTauri();
  const [config, setConfig] = useState<Config | null>(null), [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [installing, setInstalling] = useState(false);
  const [dismissed, setDismissed] = useState('');
  const running = useRef(false), alive = useRef(true), generation = useRef(0);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const check = useCallback(async (manual = false) => {
    if (!native || running.current) return;
    running.current = true; setBusy(true); const token = generation.current;
    try {
      const next = await invoke<Status>('local_update_status');
      if (alive.current && token === generation.current) { setStatus(next); setError(''); if (manual) setDismissed(''); }
    } catch (e) { if (alive.current && token === generation.current) setError(String(e)); }
    finally { running.current = false; if (alive.current) setBusy(false); }
  }, [native]);
  useEffect(() => {
    if (!native) return;
    let cancelled = false;
    void invoke<Config>('local_update_config').then(value => { if (!cancelled) setConfig(value); }).catch(e => { if (!cancelled) setError(String(e)); });
    return () => { cancelled = true; };
  }, [native]);
  useEffect(() => {
    if (!config?.enabled) return;
    const startup = setTimeout(() => void check(), 3000);
    const interval = setInterval(() => void check(), 60000);
    return () => { clearTimeout(startup); clearInterval(interval); };
  }, [config, check]);
  const save = async (value: Config) => {
    setError('');
    try {
      const next = await invoke<Config>('save_local_update_config', { config: value });
      generation.current++; setStatus(null); setConfig(next); setDismissed('');
      return true;
    } catch (e) { setError(String(e)); return false; }
  };
  const install = async () => {
    if (!status?.available || installing) return;
    setInstalling(true); setError('');
    try { await invoke('install_local_update', { expectedBuild: status.available.build.id }); }
    catch (e) { setError(String(e)); }
    finally { if (alive.current) setInstalling(false); }
  };
  return { native, config, status, error, busy, installing, check, save, install, dismissed, dismiss: () => setDismissed(status?.available?.build.id || '') };
}
export type LocalUpdater = ReturnType<typeof useLocalUpdates>;
export function UpdateSettings({ updater }: { updater: LocalUpdater }) {
  const t = useI18n();
  const [directory, setDirectory] = useState(''), [enabled, setEnabled] = useState(true), [saving, setSaving] = useState(false);
  useEffect(() => { if (updater.config) { setDirectory(updater.config.directory); setEnabled(updater.config.enabled); } }, [updater.config]);
  const choose = async () => {
    setChooseError('');
    try { const value = await invoke<string | null>('choose_update_directory'); if (value) setDirectory(value); }
    catch (e) { setChooseError(String(e)); }
  };
  const [chooseError, setChooseError] = useState('');
  if (!updater.native) return null;
  return <section className="local-update-settings"><h4>{t('本地更新')}</h4>
    <p className="hint">{t('启动后及每分钟检查本地目录。新版本就绪后提示安装，安装时退出应用。')}</p>
    <label className="checkbox-field"><input type="checkbox" checked={enabled} disabled={!updater.config || saving} onChange={event => setEnabled(event.target.checked)} />{t('自动检测本地新版本')}</label>
    <label className="field"><span>{t('本地更新目录')}</span><input value={directory} onChange={event => setDirectory(event.target.value)} /></label>
    <div className="update-actions"><button className="secondary-button" onClick={() => void choose()}>{t('选择目录')}</button>
      <button className="secondary-button" disabled={!updater.config || saving || !directory.trim()} onClick={async () => { setSaving(true); await updater.save({ enabled, directory: directory.trim() }); setSaving(false); }}>{t('保存更新设置')}</button>
      <button className="secondary-button" disabled={!updater.config || updater.busy || saving || directory.trim() !== updater.config.directory || enabled !== updater.config.enabled} onClick={() => void updater.check(true)}>{updater.busy ? t('正在检查更新…') : t('检查更新')}</button></div>
    {updater.status && <p role="status">{t('当前版本')} {updater.status.currentVersion} · {updater.status.currentBuild.id.slice(0, 12)}<br />{updater.status.available ? `${t('发现本地新版本')} ${updater.status.available.version} · ${updater.status.available.build.id.slice(0, 12)}` : t('当前没有更新的本地构建')}</p>}
    {updater.status?.available && <button className="primary-button" disabled={updater.installing || saving || directory.trim() !== updater.config?.directory} onClick={() => void updater.install()}>{t('安装更新并退出')}</button>}
    {(updater.error || chooseError) && <p role="alert">{t('本地更新检查失败：')}{updater.error || chooseError}</p>}
  </section>;
}
export function UpdateNotice({ updater }: { updater: LocalUpdater }) {
  const t = useI18n(), release = updater.status?.available;
  if (!updater.native || !updater.config?.enabled || !release || updater.dismissed === release.build.id) return null;
  return <div className="local-update-notice" role="status"><strong>{t('发现本地新版本')} {release.version} · {release.build.id.slice(0, 8)}</strong>
    <div className="update-actions"><button className="primary-button" disabled={updater.installing} onClick={() => void updater.install()}>{t('安装更新并退出')}</button><button className="secondary-button" onClick={updater.dismiss}>{t('稍后')}</button></div>
    {updater.error && <span role="alert">{updater.error}</span>}</div>;
}
