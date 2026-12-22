'use client';

/**
 * RichComposer — formatting toolbar + emoji picker + code blocks for the
 * message stream. Pure-presentational: it owns a textarea and applies
 * markdown-style wrapping; the parent owns send + schedule.
 */

import { useRef, useState } from 'react';
import { Bold, Italic, Code, Strikethrough, List, Link2, Smile } from 'lucide-react';

const EMOJIS = ['👍', '❤️', '😂', '🎉', '🙏', '🔥', '👀', '✅', '🚀', '😅', '💯', '👏', '🤔', '😎', '🥳', '💡', '⚡', '✨', '🙌', '😮', '🤝', '📌', '⏰', '☕'];

function wrap(text: string, start: number, end: number, before: string, after: string) {
  const sel = text.slice(start, end);
  const inner = sel || 'text';
  return {
    next: text.slice(0, start) + before + inner + after + text.slice(end),
    cursor: start + before.length + inner.length + after.length,
  };
}

export function RichComposer({
  value,
  onChange,
  onSubmit,
  placeholder,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  placeholder: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [showEmoji, setShowEmoji] = useState(false);
  const [showTools, setShowTools] = useState(false);

  function applyFormat(before: string, after: string) {
    const el = ref.current;
    if (!el) return;
    const { next, cursor } = wrap(value, el.selectionStart, el.selectionEnd, before, after);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(cursor, cursor);
    });
  }

  function insertAtCursor(snippet: string) {
    const el = ref.current;
    if (!el) { onChange(value + snippet); return; }
    const pos = el.selectionStart;
    const next = value.slice(0, pos) + snippet + value.slice(el.selectionEnd);
    onChange(next);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(pos + snippet.length, pos + snippet.length);
    });
  }

  const tools: { icon: typeof Bold; label: string; run: () => void }[] = [
    { icon: Bold, label: 'Bold', run: () => applyFormat('**', '**') },
    { icon: Italic, label: 'Italic', run: () => applyFormat('_', '_') },
    { icon: Strikethrough, label: 'Strikethrough', run: () => applyFormat('~~', '~~') },
    { icon: Code, label: 'Code', run: () => applyFormat('`', '`') },
    { icon: List, label: 'Bullet list', run: () => insertAtCursor('\n- ') },
    { icon: Link2, label: 'Link', run: () => applyFormat('[', '](url)') },
  ];

  return (
    <div className="tube-rich">
      <div className="tube-rich-bar" role="toolbar" aria-label="Formatting">
        <button type="button" className="tube-chip" aria-pressed={showTools} onClick={() => setShowTools((v) => !v)} title="Formatting">Aa</button>
        {showTools && tools.map((t) => {
          const Icon = t.icon;
          return (
            <button key={t.label} type="button" onClick={t.run} title={t.label} aria-label={t.label} className="tube-chip">
              <Icon size={14} aria-hidden />
            </button>
          );
        })}
        {showTools && (
          <button type="button" onClick={() => insertAtCursor('\n```\ncode\n```\n')} title="Code block" aria-label="Code block" className="tube-chip">{'{ }'}</button>
        )}
        <span className="tube-rich-emoji">
          <button type="button" onClick={() => setShowEmoji((v) => !v)} title="Emoji" aria-label="Emoji" className="tube-chip"><Smile size={14} aria-hidden /></button>
          {showEmoji && (
            <div className="tube-emoji-pop">
              {EMOJIS.map((e) => (
                <button key={e} type="button" onClick={() => { insertAtCursor(e); setShowEmoji(false); }} aria-label={`Insert ${e}`}>{e}</button>
              ))}
            </div>
          )}
        </span>
      </div>
      <textarea
        ref={ref}
        aria-label={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSubmit(); } }}
        placeholder={placeholder}
        rows={1}
        disabled={disabled}
        className="tube-input"
      />
    </div>
  );
}

export default RichComposer;
