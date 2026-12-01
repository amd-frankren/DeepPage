import { t } from './i18n';
import { LoaderCircle, Send, Settings as SettingsIcon, Sparkles, Square, Trash2, X } from 'lucide-react';
import { Fragment, useEffect, useRef, useState } from 'react';
import { chatStream, type ChatMessage } from './llm';
import type { PDFDocumentProxy } from './pdf';
import { allPagesText } from './pdfText';
import { aiConfigured, estimateTokens, formatTokens, type Settings } from './settings';

const CONTEXT_BUDGET = 24000;

interface Turn { role: 'user' | 'assistant'; content: string; quote?: string; error?: boolean }

function keywords(question: string) {
  const words = question.toLocaleLowerCase().match(/[a-z0-9]{2,}/g) || [];
  const cjkRuns = question.match(/[\u3400-\u9fff]+/g) || [];
  const grams = cjkRuns.flatMap(run => run.length < 2 ? [] : Array.from({ length: run.length - 1 }, (_, i) => run.slice(i, i + 2)));
  return [...new Set([...words, ...grams])];
}

// Small documents are sent whole; large ones get the current page plus the pages that best match the question.
function pickContext(texts: string[], page: number, question: string) {
  const total = texts.reduce((sum, text) => sum + text.length, 0);
  const label = (index: number) => `【第${index + 1}页】\n${texts[index]}`;
  if (total <= CONTEXT_BUDGET) return { text: texts.map((_, i) => label(i)).filter((_, i) => texts[i]).join('\n\n'), partial: false };
  const terms = keywords(question);
  const scores = texts.map((text, index) => {
    const lower = text.toLocaleLowerCase();
    let score = terms.reduce((sum, term) => sum + Math.min(5, lower.split(term).length - 1), 0);
    if (index + 1 === page) score += 1000; else if (Math.abs(index + 1 - page) === 1) score += 3;
    return { index, score };
  }).filter(item => texts[item.index]).sort((a, b) => b.score - a.score);
  const chosen: number[] = [];
  let used = 0;
  for (const { index, score } of scores) {
    if (score <= 0 && chosen.length) break;
    const size = Math.min(texts[index].length, 6000);
    if (used + size > CONTEXT_BUDGET && chosen.length) continue;
    chosen.push(index); used += size;
  }
  chosen.sort((a, b) => a - b);
  return { text: chosen.map(index => `【第${index + 1}页】\n${texts[index].slice(0, 6000)}`).join('\n\n'), partial: true };
}

function Message({ turn, onJump }: { turn: Turn; onJump: (page: number) => void }) {
  const parts = turn.content.split(/(【第\d+页】|\[第\d+页\])/g);
  return <div className={`chat-message ${turn.role} ${turn.error ? 'error' : ''}`}>
    {turn.quote && <div className="chat-quote">{turn.quote}</div>}
    <div className="chat-text">{parts.map((part, index) => {
      const match = /第(\d+)页/.exec(part);
      return match && /^[【[]/.test(part) ? <button key={index} className="cite" onClick={() => onJump(Number(match[1]))}>{t('第 {page} 页', { page: match[1] })}</button> : <Fragment key={index}>{part}</Fragment>;
    })}</div>
  </div>;
}

export function ChatPanel({ pdf, docName, page, quote, onClearQuote, settings, onSettings, onJump }: {
  pdf: PDFDocumentProxy; docName: string; page: number; quote: string; onClearQuote: () => void;
  settings: Settings; onSettings: () => void; onJump: (page: number) => void;
}) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [contextTokens, setContextTokens] = useState<number | null>(null);
  const [lastUsage, setLastUsage] = useState('');
  const controller = useRef<AbortController | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const ready = aiConfigured(settings);

  useEffect(() => {
    const abort = new AbortController();
    allPagesText(pdf, undefined, abort.signal).then(texts => {
      const joined = texts.join('\n');
      setContextTokens(estimateTokens(joined.slice(0, CONTEXT_BUDGET)));
    }).catch(() => {});
    return () => abort.abort();
  }, [pdf]);

  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [turns, status]);
  useEffect(() => () => controller.current?.abort(), []);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    if (!ready) { onSettings(); return; }
    const abort = new AbortController();
    controller.current = abort;
    const selected = quote;
    const history = turns.filter(turn => !turn.error).slice(-8);
    setTurns([...turns, { role: 'user', content: question, quote: selected || undefined }, { role: 'assistant', content: '' }]);
    setDraft(''); setBusy(true); setLastUsage(''); setStatus(t("正在读取文档…"));
    try {
      const texts = await allPagesText(pdf, undefined, abort.signal);
      const context = pickContext(texts, page, selected ? `${question} ${selected}` : question);
      const system = `你是 DeepPage 阅读器里的文档助手，正在帮助用户阅读文档《${docName}》。请基于下面提供的文档内容回答，默认使用中文。引用依据时用【第N页】标注页码。若文档内容不足以回答，请明确说明，不要编造。${context.partial ? t("\n注意：文档较长，只提供了与问题最相关的部分页面。") : ''}\n\n=== 文档内容 ===\n${context.text || t("（文档没有可提取的文字，可能是扫描件）")}`;
      const user = selected ? `我在第 ${page} 页附近选中了这段内容：\n"""\n${selected}\n"""\n\n${question}` : `（我当前正在阅读第 ${page} 页）\n${question}`;
      const messages: ChatMessage[] = [{ role: 'system', content: system }, ...history.map(turn => ({ role: turn.role, content: turn.content })), { role: 'user', content: user }];
      const sent = messages.reduce((sum, message) => sum + estimateTokens(message.content), 0);
      setStatus(t("AI 正在思考…"));
      let answer = '';
      const { usage } = await chatStream(settings.ai, messages, delta => {
        answer += delta; setStatus('');
        setTurns(prev => { const next = prev.slice(); next[next.length - 1] = { role: 'assistant', content: answer }; return next; });
      }, abort.signal);
      if (!answer) setTurns(prev => { const next = prev.slice(); next[next.length - 1] = { role: 'assistant', content: t("（AI 没有返回内容）"), error: true }; return next; });
      setLastUsage(usage ? t('本次用量 {count} tokens', { count: formatTokens(usage.prompt + usage.completion) }) : t('本次约 {count} tokens（估算）', { count: formatTokens(sent + estimateTokens(answer)) }));
      if (selected) onClearQuote();
    } catch (error) {
      if (abort.signal.aborted) {
        setTurns(prev => prev[prev.length - 1]?.content ? prev : prev.slice(0, -1));
      } else {
        const message = error instanceof Error ? error.message : t("请求失败");
        setTurns(prev => { const next = prev.slice(); next[next.length - 1] = { role: 'assistant', content: message, error: true }; return next; });
      }
    } finally { setBusy(false); setStatus(''); controller.current = null; }
  }

  const suggestions = quote ? [t("解释这段内容"), t("用通俗的话总结"), t("翻译并解释关键术语")] : [t("总结这份文档"), t("列出关键要点"), t("这一页在讲什么？")];

  return <div className="tool-body">
    <div className="tool-section-head"><Sparkles size={15} />{t("AI 对话")}<div className="head-actions">
        <button className="icon-button" title={t("清空对话")} aria-label={t("清空对话")} disabled={!turns.length || busy} onClick={() => setTurns([])}><Trash2 size={14} /></button>
        <button className="icon-button" title={t("翻译与 AI 设置")} aria-label={t("翻译与 AI 设置")} onClick={onSettings}><SettingsIcon size={14} /></button>
      </div></div>
    <div className="chat-list" ref={list}>
      {!ready && <div className="chat-empty"><Sparkles size={28} /><p>{t("先配置 AI 网关")}</p><small>{t("填写 OpenAI 兼容接口地址、API Key 和模型后，就可以让 AI 分析这份文档。")}</small><button className="primary-button small" onClick={onSettings}>{t("打开设置")}</button></div>}
      {ready && !turns.length && <div className="chat-empty"><Sparkles size={28} /><p>{t("向 AI 提问")}</p><small>{t("AI 会阅读文档内容来回答。选中文字后右键可直接引用提问。")}</small></div>}
      {turns.map((turn, index) => <Message key={index} turn={turn} onJump={onJump} />)}
      {status && <div className="tpage-status"><LoaderCircle className="spin" size={14} /> {status}</div>}
    </div>
    <div className="chat-input-area">
      {quote && <div className="chat-quote composing"><span>{t("引用：")}{quote}</span><button className="icon-button" aria-label={t("移除引用")} onClick={onClearQuote}><X size={13} /></button></div>}
      {!busy && !draft && ready && <div className="suggestions">{suggestions.map(item => <button key={item} onClick={() => void send(item)}>{item}</button>)}</div>}
      <div className="chat-input">
        <textarea rows={2} value={draft} placeholder={quote ? t("针对引用内容提问…") : t("询问关于这份文档的任何问题…")} onChange={event => setDraft(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(draft); } }} />
        {busy ? <button className="icon-button send" aria-label={t("停止")} title={t("停止生成")} onClick={() => controller.current?.abort()}><Square size={15} /></button>
          : <button className="icon-button send" aria-label={t("发送")} title={t("发送 (Enter)")} disabled={!draft.trim()} onClick={() => void send(draft)}><Send size={15} /></button>}
      </div>
      <small className="token-note">{lastUsage || (contextTokens !== null ? t('每次提问约附带 {count} tokens 的文档内容', { count: formatTokens(contextTokens) }) : '')}</small>
    </div>
  </div>;
}
