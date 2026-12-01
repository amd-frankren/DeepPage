import { useI18n } from './i18n';
import { Eye, EyeOff, X } from 'lucide-react';
import { useState } from 'react';
import { DEFAULT_READER, normalizeReader, saveSettings, type Settings, type ReaderPreferences } from './settings';
import { useLanguage } from './i18n';
import { UpdateSettings, type LocalUpdater } from './localUpdates';

export function SettingsDialog({ settings, onSave, onClose, theme, onThemeChange, onHelp, updater }: { settings: Settings; onSave: (settings: Settings) => void; onClose: () => void; theme?: 'light' | 'dark'; onThemeChange?: (theme: 'light' | 'dark') => void; onHelp?: () => void; updater?: LocalUpdater }) {
  const t = useI18n();
  const { language, setLanguage } = useLanguage();
  const [draft, setDraft] = useState(settings);
  const [showKey, setShowKey] = useState(false);
  const ai = (patch: Partial<Settings['ai']>) => setDraft({ ...draft, ai: { ...draft.ai, ...patch } });
  const reader = (patch: Partial<ReaderPreferences>) => setDraft({ ...draft, reader: { ...draft.reader, ...patch } });
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog" role="dialog" aria-modal="true" aria-label={t("设置")}>
      <div className="dialog-heading">{t("设置")}<button className="icon-button" aria-label={t("关闭")} onClick={onClose}><X size={16} /></button></div>
      <div className="dialog-body">
        {updater && <UpdateSettings updater={updater} />}
        <h4>{t("常规")}</h4>
        <label className="field"><span>{t("界面语言")}</span><select aria-label={t("界面语言")} value={language} onChange={event => setLanguage(event.target.value as typeof language)}><option value="en">English</option><option value="zh-CN">{t("简体中文")}</option><option value="zh-TW">{t("繁體中文")}</option></select></label>
        {onThemeChange && <label className="field"><span>{t("外观")}</span><select aria-label={t("外观")} value={theme} onChange={event => onThemeChange(event.target.value as 'light' | 'dark')}><option value="light">{t("浅色模式")}</option><option value="dark">{t("深色模式")}</option></select></label>}
        {onHelp && <button className="secondary-button" onClick={onHelp}>{t("帮助与快捷键")}</button>}
        <h4>{t('阅读偏好')}</h4>
        <label className="field"><span>{t('打开文档时的缩放')}</span><select aria-label={t('打开文档时的缩放')} value={draft.reader.defaultZoom} onChange={event => reader({ defaultZoom: event.target.value as ReaderPreferences['defaultZoom'] })}><option value="width">{t('适合宽度')}</option><option value="page">{t('适合页面')}</option><option value="actual">100%</option></select></label>
        <label className="field"><span>{t('滚轮缩放')}</span><select aria-label={t('滚轮缩放')} value={draft.reader.wheelZoom} onChange={event => reader({ wheelZoom: event.target.value as ReaderPreferences['wheelZoom'] })}><option value="ctrl">{t('Ctrl + 滚轮（推荐）')}</option><option value="always">{t('直接滚轮缩放')}</option><option value="off">{t('关闭滚轮缩放')}</option></select></label>
        <p className="hint">{t('在页面上缩放 PDF，在左侧栏上缩放目录、搜索结果和缩略图。默认普通滚轮仍用于滚动。')}</p>
        <label className="field"><span>{t('每次缩放步长')}</span><select aria-label={t('每次缩放步长')} value={draft.reader.zoomStep} onChange={event => reader({ zoomStep: Number(event.target.value) })}>{[5, 10, 15, 20, 25].map(step => <option key={step} value={step}>{step}%</option>)}</select></label>
        <h4>{t('导航与目录')}</h4>
        <label className="checkbox-field"><input type="checkbox" checked={draft.reader.sidebarVisible} onChange={event => reader({ sidebarVisible: event.target.checked })} /><span>{t('打开文档时显示左侧栏')}</span></label>
        <label className="field"><span>{t('默认导航面板')}</span><select aria-label={t('默认导航面板')} value={draft.reader.sidebarPanel} onChange={event => reader({ sidebarPanel: event.target.value as ReaderPreferences['sidebarPanel'] })}><option value="outline">{t('文档目录')}</option><option value="thumbnails">{t('缩略图')}</option><option value="search">{t('搜索')}</option></select></label>
        <label className="field"><span>{t('左侧栏宽度')} (px)</span><input aria-label={t('左侧栏宽度')} type="number" min="180" max="520" value={draft.reader.sidebarWidth} onChange={event => reader({ sidebarWidth: Number(event.target.value) })} /></label>
        <p className="hint">{t('也可以拖动左侧栏右边框调整宽度，双击边框恢复默认宽度。')}</p>
        <label className="field"><span>{t('左侧栏内容大小')} · {Math.round(draft.reader.sidebarScale * 100)}%</span><input aria-label={t('左侧栏内容大小')} type="range" min="75" max="200" step="5" value={draft.reader.sidebarScale * 100} onChange={event => reader({ sidebarScale: Number(event.target.value) / 100 })} /></label>
        <label className="field"><span>{t('目录初始展开层数')}</span><select aria-label={t('目录初始展开层数')} value={draft.reader.outlineDepth} onChange={event => reader({ outlineDepth: event.target.value === 'all' ? 'all' : Number(event.target.value) })}><option value="0">{t('全部收起（默认）')}</option>{[1, 2, 3, 4, 5].map(depth => <option key={depth} value={depth}>{depth}</option>)}<option value="all">{t('全部展开')}</option></select></label>
        <label className="field"><span>{t('点击目录箭头时')}</span><select aria-label={t('点击目录箭头时')} value={draft.reader.outlineExpansion} onChange={event => reader({ outlineExpansion: event.target.value as ReaderPreferences['outlineExpansion'] })}><option value="single">{t('只展开下一层（默认）')}</option><option value="subtree">{t('展开整个子目录')}</option></select></label>
        <button className="secondary-button" onClick={() => setDraft({ ...draft, reader: { ...DEFAULT_READER } })}>{t('恢复阅读偏好默认值')}</button>
        <h4>{t("翻译")}</h4>
        <label className="field"><span>{t("默认翻译方式")}</span>
          <select value={draft.engine} onChange={event => setDraft({ ...draft, engine: event.target.value as Settings['engine'] })}>
            <option value="machine">{t("机器翻译（免费，不消耗 token）")}</option>
            <option value="ai">{t("AI 翻译")}</option>
          </select></label>
        <h4>{t("AMD LLM Gateway（OpenAI 兼容接口）")}</h4>
        <label className="field"><span>{t("接口地址")}</span><input value={draft.ai.baseUrl} placeholder="https://llm-api.amd.com" onChange={event => ai({ baseUrl: event.target.value })} /></label>
        <label className="field"><span>Token（API Key）</span><div className="secret-input"><input type={showKey ? 'text' : 'password'} autoComplete="off" aria-label="Token" value={draft.ai.apiKey} placeholder="ak-…" onChange={event => ai({ apiKey: event.target.value })} /><button type="button" className="icon-button" aria-label={showKey ? t("隐藏 Token") : t("显示 Token")} title={showKey ? t("隐藏") : t("查看")} onClick={() => setShowKey(!showKey)}>{showKey ? <EyeOff size={15} /> : <Eye size={15} />}</button></div></label>
        <label className="field"><span>{t("推理强度（AI 对话）")}</span><select value={draft.ai.reasoning} onChange={event => ai({ reasoning: event.target.value as Settings['ai']['reasoning'] })}><option value="high">{t("高（深度推理）")}</option><option value="medium">{t("中")}</option><option value="low">{t("低（更快）")}</option></select></label>
        <label className="field"><span>{t("模型")}</span><input value={draft.ai.model} placeholder={t("例如 gpt-6.1-sol")} onChange={event => ai({ model: event.target.value })} /></label>
        <p className="hint">{t("AI 翻译与 AI 对话共用这组配置。Token 仅保存在本机，文档内容只会在你主动使用 AI 功能时发送到上面的网关。")}</p>
      </div>
      <div className="dialog-actions"><button className="secondary-button" onClick={onClose}>{t("取消")}</button>
        <button className="primary-button small" onClick={() => { const next = { ...draft, reader: normalizeReader(draft.reader), ai: { ...draft.ai, baseUrl: draft.ai.baseUrl.trim().replace(/\/+$/, ''), apiKey: draft.ai.apiKey.trim(), model: draft.ai.model.trim() } }; saveSettings(next); onSave(next); onClose(); }}>{t("保存")}</button></div>
    </div>
  </div>;
}
