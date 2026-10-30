import { Copy, Languages, LoaderCircle, Settings as SettingsIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { aiConfigured, estimateTokens, formatTokens, type Engine, type Settings } from './settings';
import { translateText } from './translate';

export function SelectionTranslate({ text, settings, onSettings, onClose }: { text: string; settings: Settings; onSettings: () => void; onClose: () => void }) {
  const [engine, setEngine] = useState<Engine>(settings.engine);
  const [result, setResult] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tokens, setTokens] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const aiReady = aiConfigured(settings);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (!text.trim()) return;
    if (engine === 'ai' && !aiReady) { setError('尚未配置 AI 网关'); setResult(''); return; }
    const controller = new AbortController();
    setLoading(true); setError(''); setResult(''); setTokens(null);
    translateText(engine, text, settingsRef.current, controller.signal).then(({ text: translated, usage }) => {
      setResult(translated);
      if (engine === 'ai') setTokens(usage ? usage.prompt + usage.completion : estimateTokens(text) + estimateTokens(translated));
    }).catch(err => { if (!controller.signal.aborted) setError(err instanceof Error ? err.message : '翻译失败'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [text, engine, aiReady]);

  return <div className="tool-body">
    <div className="tool-section-head"><Languages size={15} />翻译
      <div className="segmented"><button className={engine === 'machine' ? 'on' : ''} onClick={() => setEngine('machine')}>机器</button><button className={engine === 'ai' ? 'on' : ''} onClick={() => setEngine('ai')}>AI</button></div></div>
    <div className="tool-scroll">
      <div className="quote-card"><small>原文</small><p>{text}</p></div>
      <div className="result-card"><small>译文{engine === 'ai' && tokens ? ` · 约 ${formatTokens(tokens)} tokens` : ''}</small>
        {loading ? <div className="tpage-status"><LoaderCircle className="spin" size={14} /> 正在翻译…</div>
          : error ? <div className="tpage-status error">{error}{engine === 'ai' && !aiReady && <button className="link-button" onClick={onSettings}><SettingsIcon size={12} /> 去设置</button>}</div>
          : result.split(/\n{2,}/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
      </div>
    </div>
    <div className="tool-footer">
      <button className="secondary-button" disabled={!result} onClick={() => { void navigator.clipboard?.writeText(result); setCopied(true); setTimeout(() => setCopied(false), 1200); }}><Copy size={12} /> {copied ? '已复制' : '复制译文'}</button>
      <button className="secondary-button" onClick={onClose}><X size={12} /> 关闭</button>
    </div>
  </div>;
}
