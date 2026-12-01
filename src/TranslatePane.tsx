import { LoaderCircle, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PDFDocumentProxy } from './pdf';
import { allPagesText } from './pdfText';
import { estimateTokens, formatTokens, type Engine, type Settings, aiConfigured } from './settings';
import { translationPromptTokens } from './translate';

export type TranslateMode = 'live' | 'full';

export function TranslateStart({ pdf, settings, onStart, onSettings, onClose }: {
  pdf: PDFDocumentProxy; settings: Settings; onStart: (engine: Engine, mode: TranslateMode) => void; onSettings: () => void; onClose: () => void;
}) {
  const [engine, setEngine] = useState<Engine>(settings.engine);
  const [mode, setMode] = useState<TranslateMode>('live');
  const [progress, setProgress] = useState(0);
  const [texts, setTexts] = useState<string[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode !== 'full' || texts) return;
    const controller = new AbortController();
    allPagesText(pdf, setProgress, controller.signal).then(setTexts).catch(err => { if (!controller.signal.aborted) setError(String(err?.message || err)); });
    return () => controller.abort();
  }, [pdf, mode, texts]);

  const stats = useMemo(() => {
    if (!texts) return null;
    const pagesWithText = texts.filter(Boolean).length;
    const input = texts.reduce((sum, text) => sum + estimateTokens(text), 0);
    const overhead = pagesWithText * translationPromptTokens;
    return { chars: texts.reduce((sum, text) => sum + text.length, 0), pagesWithText, input, overhead, output: input };
  }, [texts]);
  const ready = engine === 'machine' || aiConfigured(settings);
  const full = mode === 'full';

  return <div className="dialog-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="dialog" role="dialog" aria-label="翻译全文">
      <div className="dialog-heading">翻译（原文 / 中文并列）<button className="icon-button" aria-label="关闭" onClick={onClose}><X size={16} /></button></div>
      <div className="dialog-body">
        <div className="dialog-label">翻译方式</div>
        <div className="engine-options">
          <label className={`engine-option ${mode === 'live' ? 'selected' : ''}`}><input type="radio" name="mode" checked={mode === 'live'} onChange={() => setMode('live')} />
            <div><strong>实时同步预览</strong><small>随阅读位置翻译当前页及前后几页，并列即时查看；只消耗你看过的页面</small></div></label>
          <label className={`engine-option ${mode === 'full' ? 'selected' : ''}`}><input type="radio" name="mode" checked={mode === 'full'} onChange={() => setMode('full')} />
            <div><strong>完整文档翻译</strong><small>后台翻译整本文档，显示进度、预计与剩余时间，完成后通知你</small></div></label>
        </div>
        <div className="dialog-label">翻译引擎</div>
        <div className="engine-options">
          <label className={`engine-option ${engine === 'machine' ? 'selected' : ''}`}><input type="radio" checked={engine === 'machine'} onChange={() => setEngine('machine')} />
            <div><strong>机器翻译</strong><small>免费，不消耗 token；速度快，译文偏直译</small></div></label>
          <label className={`engine-option ${engine === 'ai' ? 'selected' : ''}`}><input type="radio" checked={engine === 'ai'} onChange={() => { setEngine('ai'); if (!aiConfigured(settings)) onSettings(); }} />
            <div><strong>AI 翻译</strong><small>通过 LLM 网关，译文更通顺；会消耗 token</small></div></label>
        </div>
        {!full ? (engine === 'ai' && <p className="hint">实时预览按页翻译，用量随你浏览的页数增长，面板顶部会显示已用 tokens。</p>)
          : error ? <p className="hint error">读取文档文字失败：{error}</p> : !stats ? <p className="hint"><LoaderCircle className="spin" size={13} /> 正在读取文档文字… {progress} / {pdf.numPages} 页</p>
          : stats.chars === 0 ? <p className="hint error">没有可提取的文字（可能是扫描件，需要 OCR）。</p>
          : <div className="estimate">
            <div><span>文档</span><b>{pdf.numPages} 页 · {stats.chars.toLocaleString('zh-CN')} 字符</b></div>
            {engine === 'ai' ? <>
              <div><span>预计输入</span><b>≈ {formatTokens(stats.input + stats.overhead)} tokens</b></div>
              <div><span>预计输出</span><b>≈ {formatTokens(stats.output)} tokens</b></div>
              <div className="total"><span>预计合计</span><b>≈ {formatTokens(stats.input + stats.overhead + stats.output)} tokens</b></div>
              <small>基于字符数的粗略估算，实际用量以网关统计为准；将分 {stats.pagesWithText} 次请求（每页一次）。</small>
            </> : <div className="total"><span>Token 消耗</span><b>0</b></div>}
          </div>}
        {engine === 'ai' && !aiConfigured(settings) && <p className="hint error">尚未配置 AI Token。<button className="link-button" onClick={onSettings}>去设置</button></p>}
      </div>
      <div className="dialog-actions"><button className="secondary-button" onClick={onClose}>取消</button>
        <button className="primary-button small" disabled={(full && (!stats || stats.chars === 0)) || !ready} onClick={() => onStart(engine, mode)}>{full && engine === 'ai' ? '确认并开始翻译' : '开始翻译'}</button></div>
    </div>
  </div>;
}
