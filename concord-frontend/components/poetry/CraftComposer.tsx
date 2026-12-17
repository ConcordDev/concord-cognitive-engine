'use client';

/**
 * CraftComposer — the Poetry body editor with live craft checks.
 *
 * Line numbers stay on the left (Poetry keeps its numbers). The right
 * gutter shows, per line, the syllable count and the end-rhyme letter.
 * Where the numbers come from:
 *   - syllables + form verdict: the poetry.form-check macro (server).
 *   - rhyme letters: the poetry.rhymeScheme macro, asked for real
 *     Datamuse rhyme lookups first; if that is unavailable the macro's
 *     spelling heuristic is used and the panel says so.
 *   - If the server cannot be reached the gutter falls back to a LOCAL
 *     count (same vowel-group algorithm as the server) and says so.
 * Word suggestions call poetry.word-suggest (Datamuse via the server);
 * a failed lookup shows the reason, never made-up words.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { lensRun } from '@/lib/api/client';

export const CRAFT_FORMS: { id: string; label: string }[] = [
  { id: 'free-verse', label: 'Free verse' },
  { id: 'haiku', label: 'Haiku' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'villanelle', label: 'Villanelle' },
  { id: 'limerick', label: 'Limerick' },
  { id: 'quatrain', label: 'Quatrain' },
  { id: 'tercet', label: 'Tercet' },
  { id: 'couplet', label: 'Couplet' },
];

export function craftFormId(form: string): string {
  return CRAFT_FORMS.some((f) => f.id === form) ? form : 'free-verse';
}

function formLabel(form: string): string {
  return CRAFT_FORMS.find((f) => f.id === form)?.label ?? 'Free verse';
}

/** Same algorithm as server/domains/poetry.js syllablesForLine. */
export function localSyllables(line: string): number {
  return line.trim().split(/\s+/).filter(Boolean)
    .reduce((sum, w) => sum + Math.max(1, (w.match(/[aeiouy]+/gi) || []).length), 0);
}

interface LineReport { index: number; syllables: number; target: number | null; ok: boolean }
interface FormResult {
  valid: boolean;
  lineCount: number;
  expectedLineCount: number | null;
  lineReports: LineReport[];
  violations: string[];
}
interface Rhyme { scheme: string; source: 'datamuse' | 'heuristic' }

function envelope(res: { data?: { ok?: boolean; result?: unknown; error?: string | null } } | undefined) {
  const data = res?.data;
  if (!data?.ok || !data.result || typeof data.result !== 'object') {
    return { ok: false as const, error: data?.error || 'no result' };
  }
  const inner = data.result as Record<string, unknown>;
  if (inner.ok === false) return { ok: false as const, error: String(inner.error || inner.reason || 'failed') };
  return { ok: true as const, result: inner };
}

function parseForm(raw: Record<string, unknown>): FormResult | null {
  if (!Array.isArray(raw.lineReports) || typeof raw.lineCount !== 'number') return null;
  return {
    valid: raw.valid === true,
    lineCount: raw.lineCount,
    expectedLineCount: typeof raw.expectedLineCount === 'number' ? raw.expectedLineCount : null,
    lineReports: raw.lineReports as LineReport[],
    violations: Array.isArray(raw.violations) ? (raw.violations as string[]) : [],
  };
}

/** Plain-language verdict for the form check. */
export function formVerdict(form: string, r: FormResult): { pass: boolean; messages: string[] } {
  if (form === 'free-verse') return { pass: true, messages: ['Free verse: no form check.'] };
  if (r.lineCount === 0) return { pass: false, messages: [`Write some lines to check the ${formLabel(form).toLowerCase()}.`] };
  const messages: string[] = [];
  if (r.expectedLineCount != null && r.lineCount !== r.expectedLineCount) {
    messages.push(`${formLabel(form)} needs ${r.expectedLineCount} lines; this has ${r.lineCount}.`);
  }
  for (const v of r.violations) {
    if (!/^expected \d+ lines/.test(v)) messages.push(v.charAt(0).toUpperCase() + v.slice(1) + '.');
  }
  if (r.valid && messages.length === 0) return { pass: true, messages: [`${formLabel(form)}: passes.`] };
  return { pass: false, messages };
}

const KINDS: { id: string; label: string }[] = [
  { id: 'rhyme', label: 'Rhymes' },
  { id: 'near', label: 'Near rhymes' },
  { id: 'synonym', label: 'Synonyms' },
  { id: 'means-like', label: 'Means like' },
];

function WordSuggest({ selected, onPick }: { selected: string; onPick: (word: string) => void }) {
  const [word, setWord] = useState('');
  const [kind, setKind] = useState('rhyme');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [words, setWords] = useState<string[] | null>(null);

  useEffect(() => { if (selected) setWord(selected); }, [selected]);

  const run = async () => {
    const w = word.trim();
    if (!w || busy) return;
    setBusy(true);
    setError('');
    try {
      const env = envelope(await lensRun('poetry', 'word-suggest', { word: w, kind }));
      if (!env.ok) {
        setWords(null);
        setError(`Suggestions unavailable: ${env.error}`);
      } else {
        const list = Array.isArray(env.result.words) ? (env.result.words as { word?: unknown }[]) : [];
        setWords(list.map((x) => String(x.word ?? '')).filter(Boolean));
      }
    } catch (err) {
      setWords(null);
      setError(`Suggestions unavailable: ${err instanceof Error ? err.message : 'request failed'}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-testid="po-suggest" className="mt-4 border-t border-white/10 pt-3">
      <p className="text-[13px] text-zinc-400">Word suggestions. Select a word in the poem, or type one.</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          aria-label="Word to look up"
          data-testid="po-suggest-word"
          value={word}
          onChange={(e) => setWord(e.target.value)}
          className="w-36 rounded border border-white/10 bg-zinc-900 px-2 py-1 text-[14px] text-zinc-200"
        />
        <select
          aria-label="Kind of suggestion"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className="rounded border border-white/10 bg-zinc-900 px-2 py-1 text-[14px] text-zinc-200"
        >
          {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
        </select>
        <button
          type="button"
          data-testid="po-suggest-run"
          onClick={() => { void run(); }}
          disabled={!word.trim() || busy}
          className="text-[14px] text-teal-400 underline disabled:opacity-60"
        >
          {busy ? 'Looking…' : 'Suggest'}
        </button>
      </div>
      {error ? <p data-testid="po-suggest-error" role="alert" className="mt-2 text-[13px] text-zinc-300">{error}</p> : null}
      {words && words.length === 0 ? <p className="mt-2 text-[13px] text-zinc-500">No suggestions for that word.</p> : null}
      {words && words.length > 0 ? (
        <ul data-testid="po-suggest-list" className="mt-2 flex flex-wrap gap-2">
          {words.map((w) => (
            <li key={w}>
              <button
                type="button"
                onClick={() => onPick(w)}
                className="rounded border border-white/10 px-2 py-0.5 text-[13px] text-zinc-200 hover:border-teal-400"
              >
                {w}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export interface CraftComposerProps {
  body: string;
  form: string;
  onBody: (body: string) => void;
  onForm: (form: string) => void;
}

export function CraftComposer({ body, form, onBody, onForm }: CraftComposerProps) {
  const craftForm = craftFormId(form);
  const [formResult, setFormResult] = useState<FormResult | null>(null);
  const [formNote, setFormNote] = useState('');
  const [rhyme, setRhyme] = useState<Rhyme | null>(null);
  const [selected, setSelected] = useState('');
  const taRef = useRef<HTMLTextAreaElement>(null);
  const selRange = useRef<[number, number]>([0, 0]);

  const rawLines = useMemo(() => body.split('\n'), [body]);
  const nonEmpty = useMemo(() => rawLines.map((l, i) => ({ l, i })).filter((x) => x.l.trim()), [rawLines]);

  // Debounced server checks. A failed or unexpected response is shown as
  // a note and the gutter falls back to the local count.
  useEffect(() => {
    if (!body.trim()) { setFormResult(null); setRhyme(null); setFormNote(''); return; }
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const env = envelope(await lensRun('poetry', 'form-check', { form: craftForm, body }));
        const parsed = env.ok ? parseForm(env.result) : null;
        if (cancelled) return;
        if (parsed) { setFormResult(parsed); setFormNote(''); }
        else { setFormResult(null); setFormNote(env.ok ? 'Form check returned an unexpected shape.' : env.error); }
      } catch (err) {
        if (!cancelled) { setFormResult(null); setFormNote(err instanceof Error ? err.message : 'request failed'); }
      }
      if (cancelled) return;
      const askRhyme = async (datamuse: boolean): Promise<Rhyme | null> => {
        try {
          const env = envelope(await lensRun('poetry', 'rhymeScheme', { data: { text: body, datamuse } }));
          if (env.ok && typeof env.result.scheme === 'string' && env.result.status !== 'NOT_COMPUTED') {
            return { scheme: env.result.scheme, source: datamuse ? 'datamuse' : 'heuristic' };
          }
        } catch { /* fall through to the next source */ }
        return null;
      };
      const r = (await askRhyme(true)) ?? (await askRhyme(false));
      if (!cancelled) setRhyme(r);
    }, 350);
    return () => { cancelled = true; clearTimeout(t); };
  }, [body, craftForm]);

  const serverCounts = formResult && formResult.lineReports.length === nonEmpty.length;
  const gutter = rawLines.map((line, i) => {
    if (!line.trim()) return { syllables: null as number | null, ok: true, letter: '' };
    const k = nonEmpty.findIndex((x) => x.i === i);
    const report = serverCounts ? formResult!.lineReports[k] : undefined;
    const letter = rhyme && rhyme.scheme.length === nonEmpty.length ? rhyme.scheme[k] : '';
    return {
      syllables: report ? report.syllables : localSyllables(line),
      ok: report ? report.ok : true,
      letter,
    };
  });

  const verdict = formResult ? formVerdict(craftForm, formResult) : null;
  const n = Math.max(rawLines.length, 4);

  const onSelect = () => {
    const ta = taRef.current;
    if (!ta) return;
    selRange.current = [ta.selectionStart, ta.selectionEnd];
    const text = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
    const first = text.split(/\s+/)[0]?.replace(/[^A-Za-z'-]/g, '') ?? '';
    if (first) setSelected(first);
  };

  const pick = (word: string) => {
    const [a, b] = selRange.current;
    const next = a !== b ? body.slice(0, a) + word + body.slice(b) : body;
    if (next !== body) onBody(next);
  };

  return (
    <div data-testid="po-craft-composer">
      <div className="mt-1 flex border-b border-white/15">
        <ol aria-hidden="true" className="w-10 shrink-0 select-none border-r border-white/10 py-4 text-right font-mono text-[13px] text-zinc-600">
          {Array.from({ length: n }, (_, i) => (
            <li key={i} className="h-7 px-2 leading-7">{i + 1}</li>
          ))}
        </ol>
        <textarea
          ref={taRef}
          aria-label="Lines"
          data-testid="po-body"
          value={body}
          wrap="off"
          rows={n}
          onChange={(event) => onBody(event.target.value)}
          onSelect={onSelect}
          className="min-w-0 flex-1 resize-none overflow-x-auto whitespace-pre bg-transparent px-4 py-4 font-mono text-[14px] leading-7 text-zinc-100 outline-none"
        />
        <ol data-testid="po-gutter" aria-label="Syllables and rhyme per line" className="w-24 shrink-0 select-none border-l border-white/10 py-4 font-mono text-[13px]">
          {Array.from({ length: n }, (_, i) => {
            const g = gutter[i];
            return (
              <li key={i} data-testid="po-gutter-line" className="flex h-7 items-center justify-between px-3 leading-7">
                {g && g.syllables != null ? (
                  <>
                    <span className={g.ok ? 'text-zinc-400' : 'text-amber-300'} title="syllables">{g.syllables}</span>
                    <span className="text-teal-400" title="rhyme">{g.letter}</span>
                  </>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>

      <section aria-label="Craft checks" data-testid="po-craft" className="mt-4">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="text-[14px] text-zinc-300">Craft checks</h3>
          <label className="text-[13px] text-zinc-400">
            Form{' '}
            <select
              aria-label="Form"
              data-testid="po-form"
              value={craftForm}
              onChange={(e) => onForm(e.target.value)}
              className="rounded border border-white/10 bg-zinc-900 px-2 py-1 text-[14px] text-zinc-200"
            >
              {CRAFT_FORMS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
            </select>
          </label>
        </div>
        {verdict ? (
          <div data-testid="po-form-verdict" data-pass={verdict.pass ? 'true' : 'false'} className="mt-2 text-[14px]">
            {verdict.messages.map((m) => (
              <p key={m} className={verdict.pass ? 'text-teal-400' : 'text-amber-300'}>{m}</p>
            ))}
          </div>
        ) : null}
        {!verdict && body.trim() && craftForm === 'free-verse' ? (
          <p data-testid="po-form-verdict" data-pass="true" className="mt-2 text-[14px] text-teal-400">Free verse: no form check.</p>
        ) : null}
        {formNote ? (
          <p data-testid="po-craft-note" className="mt-2 text-[13px] text-zinc-500">
            Form check unavailable ({formNote}). Syllable numbers are a local count.
          </p>
        ) : null}
        {rhyme ? (
          <p data-testid="po-rhyme" className="mt-2 text-[14px] text-zinc-300">
            Rhyme scheme: <span className="font-mono tracking-widest text-teal-400">{rhyme.scheme}</span>
            <span className="ml-2 text-[12px] text-zinc-500">
              {rhyme.source === 'datamuse' ? 'from Datamuse rhyme lookups' : 'estimated from spelling (advisory)'}
            </span>
          </p>
        ) : null}
        <WordSuggest selected={selected} onPick={pick} />
      </section>
    </div>
  );
}
