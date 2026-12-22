'use client';

/**
 * ConflictsPanel — the sixth room's conflicts home (Chambers).
 *
 * Conflicts had no home of its own: `legal.conflict-search` was called
 * from ContactsPanel and `legal.conflictCheck` from the LegalActionPanel
 * strip. Chambers gives conflicts a first home, next to Intake (Ramaj's
 * ruling, 2026-12-11 ~00:14 ET: six rooms, the sixth holding Intake and
 * Conflicts).
 *
 * Two tools, both real macros, no new endpoints:
 *   - Name search — `legal.conflict-search` { name } over the caller's
 *     contacts + matters. A hit means the name already appears in the
 *     practice.
 *   - Party check — `legal.conflictCheck` { client, parties, checkAgainst }
 *     (the same input shape LegalActionPanel's conflict action uses). The
 *     handler also searches the caller's workspace contacts + matters for
 *     each checked name and names its scope either way.
 */

import { useState } from 'react';
import { ShieldAlert, Search, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';
import { cn } from '@/lib/utils';

interface SearchMatch {
  kind: string;
  /** Why the name hit: "name 1 letter off", "same name", "matches by initial"… */
  reason?: string;
  contact?: { name?: string; organization?: string; email?: string; number?: string };
  matter?: { name?: string; number?: string; clientName?: string };
}

interface SearchResult {
  query: string;
  hits: number;
  matches: SearchMatch[];
  hasConflict: boolean;
}

interface ConflictEntry {
  name: string;
  conflictType: string;
  detail?: string;
  caseId?: string | null;
}

interface CheckResult {
  hasConflict?: boolean;
  conflicts?: ConflictEntry[];
  scope?: string;
  checkedAt?: string;
}

export function ConflictsPanel() {
  const [name, setName] = useState('');
  const [partyA, setPartyA] = useState('');
  const [partyB, setPartyB] = useState('');
  const [searchResult, setSearchResult] = useState<SearchResult | null>(null);
  const [checkResult, setCheckResult] = useState<CheckResult | null>(null);
  const [busy, setBusy] = useState<'search' | 'check' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function runSearch() {
    if (!name.trim()) { setError('Enter a name to search.'); return; }
    setBusy('search'); setError(null); setSearchResult(null);
    try {
      const r = await lensRun<SearchResult>('legal', 'conflict-search', { name: name.trim() });
      if (r.data?.ok && r.data.result) setSearchResult(r.data.result);
      else setError(r.data?.error || 'Conflict search failed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Conflict search failed.');
    } finally {
      setBusy(null);
    }
  }

  async function runCheck() {
    if (!partyA.trim() || !partyB.trim()) { setError('Both parties are required for a conflict check.'); return; }
    setBusy('check'); setError(null); setCheckResult(null);
    try {
      const r = await lensRun<CheckResult>('legal', 'conflictCheck', {
        client: partyA.trim(),
        parties: [partyA.trim()],
        checkAgainst: [partyB.trim()],
      });
      if (r.data?.ok && r.data.result) setCheckResult(r.data.result);
      else setError(r.data?.error || 'Conflict check failed.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Conflict check failed.');
    } finally {
      setBusy(null);
    }
  }

  return (
    <div data-testid="chambers-conflicts" className="space-y-4">
      <div className="flex items-center gap-2">
        <ShieldAlert className="h-4 w-4 text-[var(--ch-ribbon)]" />
        <h3 className="ch-title text-base">Conflicts</h3>
        <p className="text-[11px] text-[var(--ch-foolscap-text)]">Screen a name against the practice before you take the matter.</p>
      </div>

      <div className="rounded-lg border border-[var(--ch-foolscap)] bg-[var(--ch-paper)] p-3 space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ch-foolscap-text)]">Search the practice</p>
        <div className="flex gap-2">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void runSearch(); }}
            placeholder="Name, organisation or email"
            aria-label="Name to search for conflicts"
            className="min-w-0 flex-1 rounded border border-[var(--ch-foolscap)] bg-white px-2 py-1.5 text-sm text-[var(--ch-silk)]"
          />
          <button
            type="button"
            onClick={() => void runSearch()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1 rounded bg-[var(--ch-ribbon)] px-3 py-1.5 text-xs font-semibold text-[var(--ch-silk)] disabled:opacity-50"
          >
            {busy === 'search' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Search className="h-3 w-3" />}
            Search
          </button>
        </div>
        {searchResult && (
          <div data-testid="chambers-conflict-search-result">
            {searchResult.hits === 0 ? (
              <p className="text-xs text-[var(--ch-foolscap-text)]">No match for “{searchResult.query}” in contacts or matters.</p>
            ) : (
              <ul className="space-y-1">
                {searchResult.matches.map((m, i) => (
                  <li key={i} className="text-xs text-[var(--ch-silk)] border-l-4 border-[var(--ch-ribbon)] pl-2">
                    {m.kind === 'contact'
                      ? <>Contact: <span className="font-semibold">{m.contact?.name}</span>{m.contact?.organization ? ` — ${m.contact.organization}` : ''}{m.contact?.email ? ` (${m.contact.email})` : ''}</>
                      : <>Matter: <span className="font-semibold">{m.matter?.name ?? m.matter?.number}</span>{m.matter?.clientName ? ` — client ${m.matter.clientName}` : ''}</>}
                    {m.reason && <span className="block text-[11px] text-[var(--ch-foolscap-text)]">Why it hit: {m.reason}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="rounded-lg border border-[var(--ch-foolscap)] bg-[var(--ch-paper)] p-3 space-y-2">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ch-foolscap-text)]">Check a new party</p>
        <div className="flex flex-wrap gap-2">
          <input
            value={partyA}
            onChange={(e) => setPartyA(e.target.value)}
            placeholder="Your client (party A)"
            aria-label="Client party A"
            className="min-w-[10rem] flex-1 rounded border border-[var(--ch-foolscap)] bg-white px-2 py-1.5 text-sm text-[var(--ch-silk)]"
          />
          <input
            value={partyB}
            onChange={(e) => setPartyB(e.target.value)}
            placeholder="Party to screen (party B)"
            aria-label="Party to screen"
            className="min-w-[10rem] flex-1 rounded border border-[var(--ch-foolscap)] bg-white px-2 py-1.5 text-sm text-[var(--ch-silk)]"
          />
          <button
            type="button"
            onClick={() => void runCheck()}
            disabled={busy !== null}
            className="inline-flex items-center gap-1 rounded bg-[var(--ch-ribbon)] px-3 py-1.5 text-xs font-semibold text-[var(--ch-silk)] disabled:opacity-50"
          >
            {busy === 'check' ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldAlert className="h-3 w-3" />}
            Check
          </button>
        </div>
        {checkResult && (
          <div data-testid="chambers-conflict-check-result" className={cn('rounded-lg border p-2', checkResult.hasConflict ? 'border-red-300 bg-red-50' : 'border-[var(--ch-foolscap)] bg-white')}>
            <p className="text-xs font-semibold text-[var(--ch-silk)]">
              {checkResult.hasConflict ? 'CONFLICT detected.' : 'No conflict.'}
              {checkResult.scope ? <span className="ml-2 font-normal text-[var(--ch-foolscap-text)]">Scope: {checkResult.scope}</span> : null}
            </p>
            {(checkResult.conflicts ?? []).map((c, i) => (
              <p key={i} className="text-[11px] text-[var(--ch-silk)]">
                {c.name} — {c.conflictType.replace(/_/g, ' ')}{c.detail ? ` · ${c.detail}` : ''}
              </p>
            ))}
          </div>
        )}
      </div>

      {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
