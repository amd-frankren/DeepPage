import { X } from 'lucide-react';
import { useState } from 'react';
import { saveSettings, type Settings } from './settings';

export function SettingsDialog({ settings, onSave, onClose }: { settings: Settings; onSave: (settings: Settings) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(settings);
  const ai = (patch: Partial<Settings['ai']>) => setDraft({ ...draft, ai: { ...draft.ai, ...patch } });
  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog" role="dialog" aria-label="翻译与 AI 设置">
      <div className="dialog-heading">翻译与 AI 设置<button className="icon-button" aria-label="关闭" onClick={onClose}><X size={16} /></button></div>
      <div className="dialog-body">
        <label className="field"><span>默认翻译方式</span>
          <select value={draft.engine} onChange={event => setDraft({ ...draft, engine: event.target.value as Settings['engine'] })}>
            <option value="machine">机器翻译（免费，不消耗 token）</option>
            <option value="ai">AI 翻译（LLM 网关，翻译前会估算 token）</option>
          </select></label>
        <h4>LLM 网关（OpenAI 兼容接口）</h4>
        <label className="field"><span>接口地址</span><input value={draft.ai.baseUrl} placeholder="https://your-gateway.example.com/v1" onChange={event => ai({ baseUrl: event.target.value })} /></label>
        <label className="field"><span>API Key</span><input type="password" autoComplete="off" value={draft.ai.apiKey} placeholder="sk-…" onChange={event => ai({ apiKey: event.target.value })} /></label>
        <label className="field"><span>模型</span><input value={draft.ai.model} placeholder="例如 gpt-4o-mini" onChange={event => ai({ model: event.target.value })} /></label>
        <p className="hint">AI 翻译与 AI 对话共用这组配置。API Key 仅保存在本机，文档内容只会在你主动使用 AI 功能时发送到上面的网关。</p>
      </div>
      <div className="dialog-actions"><button className="secondary-button" onClick={onClose}>取消</button>
        <button className="primary-button small" onClick={() => { saveSettings(draft); onSave(draft); onClose(); }}>保存</button></div>
    </div>
  </div>;
}
