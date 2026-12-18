'use client';

/**
 * RecipientSearchInput — username/display-name autocomplete for DM
 * compose. Closes a real GENUINELY-MISSING gap flagged in the message
 * lens's Wave-3 rebuild audit: compose previously took a raw userId
 * string with zero lookup against Concord's own user table, which no
 * real messaging product ships (Gmail/Slack/Discord all autocomplete
 * recipients). Backend already had the endpoint — `GET
 * /api/social/users/search?q=` (server/routes/social-groups.js,
 * mounted at /api/social) — it just had no frontend consumer. This is
 * the ENGINEERING-class fix per CLAUDE.md's "closing the hard 20%"
 * invariant: no new backend endpoint needed, just wiring one that
 * already existed.
 *
 * Manual entry is preserved (not removed) — typing an exact userId
 * still flows straight through onChange, so a raw ID a user already
 * knows (or copy-pasted from elsewhere) keeps working even if the
 * search API is down or the user isn't discoverable by username.
 */

import { useEffect, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { api } from '@/lib/api/client';
import { cn } from '@/lib/utils';

export interface UserResult {
  id: string;
  username: string;
  handle?: string;
  displayName: string;
  avatarUrl?: string | null;
}

function Avatar({ u }: { u: UserResult }) {
  const initial = (u.displayName || u.username || '?').trim().charAt(0).toUpperCase();
  // eslint-disable-next-line @next/next/no-img-element
  if (u.avatarUrl) return <img src={u.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />;
  return <span aria-hidden="true" className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-violet-500/25 text-xs font-semibold text-violet-100">{initial}</span>;
}

interface Props {
  value: string;
  onChange: (userId: string) => void;
  placeholder?: string;
  className?: string;
  inputId?: string;
  /** Called with the whole person when one is picked (a multi-person picker uses this and clears `value`). */
  onPick?: (u: UserResult) => void;
}

export function RecipientSearchInput({ value, onChange, placeholder = 'Name or @handle', className, inputId, onPick }: Props) {
  const [results, setResults] = useState<UserResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [errored, setErrored] = useState(false);
  const [picked, setPicked] = useState<UserResult | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = value.trim();
    // A new query never shows the old query's rows: clear first, then load.
    setResults([]);
    if (picked && picked.id === value) { setLoading(false); return; }
    if (q.length < 2) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const myReqId = ++reqIdRef.current;
    debounceRef.current = setTimeout(async () => {
      try {
        const r = await api.get('/api/social/users/search', { params: { q } });
        if (reqIdRef.current !== myReqId) return; // stale response — a newer keystroke superseded this request
        const users = (r.data?.users ?? []) as UserResult[];
        setResults(Array.isArray(users) ? users : []);
        setErrored(false);
      } catch {
        if (reqIdRef.current !== myReqId) return;
        setResults([]);
        setErrored(true);
      } finally {
        if (reqIdRef.current === myReqId) setLoading(false);
      }
    }, 300);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [value, picked]);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const select = (u: UserResult) => {
    if (onPick) { onPick(u); setResults([]); setOpen(false); return; }
    setPicked(u);
    onChange(u.id);
    setResults([]);
    setOpen(false);
  };

  if (picked && picked.id === value) {
    return (
      <div className="relative" ref={boxRef}>
        <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-violet-400/40 bg-violet-500/15 py-1 pl-1 pr-2 text-sm text-gray-100" data-testid="recipient-chip">
          <Avatar u={picked} />
          <span className="truncate font-medium">{picked.displayName || picked.username}</span>
          <span className="truncate text-xs text-gray-300">@{picked.handle || picked.username}</span>
          <button type="button" aria-label={`Remove ${picked.displayName || picked.username}`} onClick={() => { setPicked(null); onChange(''); }} className="grid h-6 w-6 place-items-center rounded-full hover:bg-white/10">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </span>
      </div>
    );
  }

  const showList = open && value.trim().length >= 2;
  return (
    <div className="relative" ref={boxRef}>
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" aria-hidden="true" />
        <input
          id={inputId}
          aria-label="Recipient search"
          value={value}
          onChange={(e) => { onChange(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          autoComplete="off"
          className={cn(
            'w-full bg-white/5 border border-white/10 rounded pl-8 pr-8 py-2 text-sm',
            'focus:outline-none focus:border-violet-400/50',
            className,
          )}
        />
      </div>

      {showList && (
        <div className="absolute z-30 mt-1 left-0 right-0 max-h-64 overflow-auto rounded-md border border-white/10 bg-zinc-900 shadow-xl py-1" role="listbox" aria-label="People">
          {loading && (
            <p className="flex items-center gap-2 px-3 py-2 text-xs text-gray-300"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />Searching…</p>
          )}
          {!loading && !errored && results.length === 0 && (
            <p className="px-3 py-2 text-xs text-gray-300">No one found. Try their name or @handle.</p>
          )}
          {results.map((u) => (
            <button
              key={u.id}
              type="button"
              role="option"
              aria-selected="false"
              onClick={() => select(u)}
              className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/10"
            >
              <Avatar u={u} />
              <span className="min-w-0">
                <span className="block truncate text-sm text-gray-100">{u.displayName || u.username}</span>
                <span className="block truncate text-xs text-gray-400">@{u.handle || u.username}</span>
              </span>
            </button>
          ))}
          {!loading && errored && (
            <p className="px-3 py-2 text-xs text-gray-300">Search is not available right now. Try again in a moment.</p>
          )}
        </div>
      )}
    </div>
  );
}

export default RecipientSearchInput;
