import { useI18n } from './i18n';
import { Check, Copy } from 'lucide-react';
import { isValidElement, memo, useState, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';

const CITE = /(?:【|\[)第\s*(\d+)\s*页(?:】|\])/g;

// Models often write \( \) and \[ \] for math; remark-math only understands $ and $$.
function normalize(source: string) {
  return source
    .replace(CITE, (_, page) => `[第 ${page} 页](#page-${page})`)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, body) => `\n$$\n${body}\n$$\n`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, body) => `$${body}$`);
}

function textOf(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const t = useI18n();
  const [copied, setCopied] = useState(false);
  const language = isValidElement<{ className?: string }>(children) ? /language-([\w-]+)/.exec(children.props.className || '')?.[1] : undefined;
  async function copy() {
    try { await navigator.clipboard.writeText(textOf(children).replace(/\n$/, '')); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* clipboard unavailable */ }
  }
  return <div className="md-code">
    <div className="md-code-head"><span>{language || 'text'}</span>
      <button type="button" onClick={() => void copy()} aria-label={t("复制代码")}>{copied ? <Check size={12} /> : <Copy size={12} />}{copied ? t("已复制") : t("复制")}</button></div>
    <pre>{children}</pre>
  </div>;
}

export const Markdown = memo(function Markdown({ text, onJump }: { text: string; onJump?: (page: number) => void }) {
  const components: Components = {
    a({ href, children }) {
      const cite = /^#page-(\d+)$/.exec(href || '');
      if (cite) return <button type="button" className="cite" onClick={() => onJump?.(Number(cite[1]))}>{children}</button>;
      return <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
    },
    pre({ children }) { return <CodeBlock>{children}</CodeBlock>; },
    table({ children }) { return <div className="md-table"><table>{children}</table></div>; },
    input({ checked, type }) { return <input type={type} checked={checked} disabled readOnly />; },
  };
  return <div className="markdown">
    <ReactMarkdown
      remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: true }]]}
      rehypePlugins={[[rehypeKatex, { throwOnError: false, strict: false }], [rehypeHighlight, { detect: true, ignoreMissing: true }]]}
      urlTransform={url => (/^(https?:|mailto:|#)/i.test(url) ? url : '')}
      components={components}>{normalize(text)}</ReactMarkdown>
  </div>;
});
