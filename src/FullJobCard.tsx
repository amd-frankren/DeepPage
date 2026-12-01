import { CheckCircle2, Columns2, LoaderCircle, Pause, Play, TriangleAlert, X } from 'lucide-react';
import { estimateRemaining, formatDuration, type FullJob } from './useFullTranslation';
import { formatTokens } from './settings';

export function FullJobCard({ job, onView, onPause, onResume, onRetry, onClose }: {
  job: FullJob; onView: () => void; onPause: () => void; onResume: () => void; onRetry: () => void; onClose: () => void;
}) {
  const percent = Math.round(job.done / Math.max(1, job.total) * 100);
  const remaining = estimateRemaining(job);
  const finished = job.status === 'done';
  const tokens = job.engine === 'ai' && job.tokens > 0 ? ` · ${formatTokens(job.tokens)} tokens` : '';

  return <div className={`job-card ${job.status}`} role="status" aria-label="文档翻译进度">
    <div className="job-title">
      {finished ? <CheckCircle2 size={15} /> : job.status === 'error' ? <TriangleAlert size={15} /> : job.status === 'running' ? <LoaderCircle className="spin" size={15} /> : <Pause size={15} />}
      <strong>{finished ? '全文翻译完成' : job.status === 'error' ? '翻译已中断' : job.status === 'paused' ? '翻译已暂停' : '正在翻译全文'}</strong>
      <span className="pane-engine">{job.engine === 'ai' ? 'AI' : '机器'}</span>
      <button className="icon-button" aria-label="关闭翻译进度" title={finished ? '关闭' : '取消翻译'} onClick={onClose}><X size={14} /></button>
    </div>
    <div className="job-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><div style={{ width: `${percent}%` }} /></div>
    <div className="job-stats">
      <span>{job.done} / {job.total} 页 · {percent}%</span>
      <span>已用 {formatDuration(job.elapsedMs)}{finished ? '' : ` · 预计剩余 ${remaining === null ? '计算中…' : formatDuration(remaining)}`}{tokens}</span>
    </div>
    {job.status === 'error' && <div className="job-error">{job.error}</div>}
    <div className="job-actions">
      {job.status === 'running' && <button className="secondary-button small" onClick={onPause}><Pause size={13} />暂停</button>}
      {job.status === 'paused' && <button className="secondary-button small" onClick={onResume}><Play size={13} />继续</button>}
      {job.status === 'error' && <button className="secondary-button small" onClick={onRetry}><Play size={13} />重试</button>}
      <button className="primary-button small" onClick={onView} disabled={job.done === 0}><Columns2 size={13} />{finished ? '并列查看译文' : '边译边看'}</button>
    </div>
  </div>;
}
