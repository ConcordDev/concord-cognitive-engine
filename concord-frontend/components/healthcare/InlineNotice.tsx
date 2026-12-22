'use client';

/** A short message that sits inside the panel it belongs to, in place of the browser's pop-up box. */
export type Notice = { text: string; tone: 'error' | 'ok' } | null;

export function InlineNotice({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  if (!notice) return null;
  const error = notice.tone === 'error';
  return (
    <div
      role={error ? 'alert' : 'status'}
      className={`flex items-start gap-2 rounded px-3 py-2 text-xs border ${error ? 'bg-rose-950/40 border-rose-900/60 text-rose-200' : 'bg-white/5 border-white/15 text-gray-200'}`}
    >
      <span className="flex-1">{notice.text}</span>
      <button type="button" onClick={onClose} aria-label="Dismiss message" className="text-gray-400 hover:text-white">×</button>
    </div>
  );
}
