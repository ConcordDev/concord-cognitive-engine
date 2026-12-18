'use client';

import { useRef, useState } from 'react';
import { Send } from 'lucide-react';

/**
 * The composer. On send the text shrinks into a capsule that slides along the tube
 * line; the bubble settles as "sending" and its tick fills when the server confirms.
 */
export function TubeComposer({
  placeholder, onSend, onTyping, error, children,
}: {
  placeholder: string;
  onSend: (text: string) => Promise<boolean> | boolean;
  onTyping?: () => void;
  error?: string | null;
  children?: React.ReactNode;
}) {
  const [text, setText] = useState('');
  const [go, setGo] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  async function submit() {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setGo(true);
    window.setTimeout(() => setGo(false), 200);
    const ok = await onSend(t);
    if (ok) setText(''); // a failed send keeps the words
    setBusy(false);
    ref.current?.focus();
  }

  return (
    <div className="tube-composer" data-sending={go}>
      <span className="tube-line" aria-hidden />
      <span className="tube-capsule" data-go={go} aria-hidden />
      <div className="tube-composer-row">
        <textarea
          ref={ref}
          className="tube-input"
          aria-label="Message"
          rows={1}
          value={text}
          placeholder={placeholder}
          onChange={(e) => { setText(e.target.value); onTyping?.(); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }}
        />
        {children}
        <button type="button" className="tube-send" aria-label="Send" disabled={!text.trim() || busy} onClick={() => void submit()}>
          <Send size={18} aria-hidden />
        </button>
      </div>
      {error && <p role="alert" className="tube-error">{error}</p>}
    </div>
  );
}
