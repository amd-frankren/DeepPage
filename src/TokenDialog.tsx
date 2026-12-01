import { useI18n } from './i18n';
import { Eye, EyeOff, KeyRound, X } from 'lucide-react';
import { useState } from 'react';
import { saveSettings, type Settings } from './settings';

export function TokenDialog({ settings, onSave, onClose }: { settings: Settings; onSave: (settings: Settings) => void; onClose: () => void }) {
  const t = useI18n();
  const [token, setToken] = useState(settings.ai.apiKey);
  const [visible, setVisible] = useState(false);
  const submit = () => {
    const next = { ...settings, ai: { ...settings.ai, apiKey: token.trim() } };
    saveSettings(next); onSave(next); onClose();
  };
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <form className="dialog" role="dialog" aria-modal="true" aria-label={t("配置 AI Token")} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }} onSubmit={event => { event.preventDefault(); if (token.trim()) submit(); }}>
      <div className="dialog-heading"><span><KeyRound size={15} style={{ verticalAlign: -2, marginRight: 6 }} />{t("配置 AI Token")}</span><button type="button" className="icon-button" aria-label={t("关闭")} onClick={onClose}><X size={16} /></button></div>
      <div className="dialog-body">
        <p className="hint">{t("AI 翻译和 AI 对话通过 AMD LLM Gateway 调用大模型，首次使用需要填写你的 Token（API Key）。")}</p>
        <label className="field"><span>Token</span>
          <div className="secret-input">
            <input autoFocus type={visible ? 'text' : 'password'} autoComplete="off" value={token} placeholder="ak-…" aria-label="Token" onChange={event => setToken(event.target.value)} />
            <button type="button" className="icon-button" aria-label={visible ? t("隐藏 Token") : t("显示 Token")} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={15} /> : <Eye size={15} />}</button>
          </div></label>
        <p className="hint">{t("Token 只保存在本机，之后可以在“翻译与 AI 设置”中查看或修改。网关地址：")}{settings.ai.baseUrl}</p>
      </div>
      <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>{t("取消")}</button>
        <button type="submit" className="primary-button small" disabled={!token.trim()}>{t("保存并继续")}</button></div>
    </form>
  </div>;
}
