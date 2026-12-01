import { t } from './i18n';
import { X } from 'lucide-react';
import { useState } from 'react';
import { saveSettings, type Settings } from './settings';

export function SettingsDialog({ settings, onSave, onClose, theme, onTheme, onHelp }: {
  settings: Settings; onSave: (settings: Settings) => void; onClose: () => void;
  theme: 'light' | 'dark'; onTheme: (theme: 'light' | 'dark') => void; onHelp: () => void;
}) {
  const [draft, setDraft] = useState(settings);
  const [showToken, setShowToken] = useState(false);
  const ai = (patch: Partial<Settings['ai']>) => setDraft({ ...draft, ai: { ...draft.ai, ...patch } });
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog" role="dialog" aria-modal="true" aria-label={t("设置")}>
      <div className="dialog-heading">{t("设置")}<button className="icon-button" aria-label={t("关闭")} onClick={onClose}><X size={16} /></button></div>
      <div className="dialog-body">
        <label className="field"><span>{t("界面语言")}</span><select aria-label={t("界面语言")} value={draft.language} onChange={event => setDraft({ ...draft, language: event.target.value as Settings['language'] })}>
          <option value="en">English</option><option value="zh-CN">{t("简体中文")}</option><option value="zh-TW">{t("繁體中文")}</option>
        </select></label>
        <label className="field"><span>{t("外观")}</span><select aria-label={t("外观")} value={theme} onChange={event => onTheme(event.target.value as 'light' | 'dark')}>
          <option value="light">{t("浅色模式")}</option><option value="dark">{t("深色模式")}</option>
        </select></label>
        <button className="secondary-button" onClick={onHelp}>{t("帮助与快捷键")}</button>
        <label className="field"><span>{t("默认翻译方式")}</span>
          <select aria-label={t("默认翻译方式")} value={draft.engine} onChange={event => setDraft({ ...draft, engine: event.target.value as Settings['engine'] })}>
            <option value="machine">{t("机器翻译（免费，不消耗 token）")}</option>
            <option value="ai">{t("AI 翻译（LLM 网关，翻译前会估算 token）")}</option>
          </select></label>
        <h4>{t("LLM 网关（OpenAI 兼容接口）")}</h4>
        <label className="field"><span>{t("接口地址")}</span><input value={draft.ai.baseUrl} placeholder="https://your-gateway.example.com/v1" onChange={event => ai({ baseUrl: event.target.value })} /></label>
        <label className="field"><span>API Key</span><input type={showToken ? 'text' : 'password'} autoComplete="off" value={draft.ai.apiKey} placeholder="API token" onChange={event => ai({ apiKey: event.target.value })} /></label>
        <button className="link-button" onClick={() => setShowToken(!showToken)}>{showToken ? t("隐藏 token") : t("显示 token")}</button>
        <label className="field"><span>{t("模型")}</span><input value={draft.ai.model} placeholder={t("例如 gpt-4o-mini")} onChange={event => ai({ model: event.target.value })} /></label>
        <p className="hint">{t("AI 翻译与 AI 对话共用这组配置。API Key 仅保存在本机，文档内容只会在你主动使用 AI 功能时发送到上面的网关。")}</p>
      </div>
      <div className="dialog-actions"><button className="secondary-button" onClick={onClose}>{t("取消")}</button>
        <button className="primary-button small" onClick={() => { saveSettings(draft); onSave(draft); onClose(); }}>{t("保存")}</button></div>
    </div>
  </div>;
}
