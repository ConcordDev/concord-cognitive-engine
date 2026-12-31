'use client';

/**
 * Language — The Phrasebook (approved look 2026-12-22).
 * Pocket phrasebook/dictionary: onionskin pages, typewriter black,
 * graphite pencil, berry sole action. Pencil to ink — machine or
 * unconfirmed output stays pencil grey labelled suggested, and inks
 * only on server-confirmed user action. Machine output never inks
 * itself. IPA/example/audio are operator- or source-entered, never
 * generated here; device voice is labelled as device voice.
 * Legacy vocab/decks read through the lexicon; old linguistics panels
 * remain unmounted (analysis/sentiment/gamification unsurfaced).
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { lensRun } from '@/lib/api/client';
import './phrasebook.css';

type Room = 'learn' | 'cards' | 'translate' | 'lexicon' | 'progress';
const ROOMS: { id: Room; label: string }[] = [
  { id: 'learn', label: 'Learn' }, { id: 'cards', label: 'Cards' },
  { id: 'translate', label: 'Translate' }, { id: 'lexicon', label: 'Lexicon' },
  { id: 'progress', label: 'Progress' },
];
const BERRY = 'var(--pb-berry)';

// Every call is an inlineError spec — refusals render in words on the
// page, the shell never toasts a raw error code.
function phraseWords(raw: unknown): string {
  const msg = String(raw || '');
  if (/STATE unavailable/i.test(msg)) return 'The phrasebook store is unavailable right now — nothing was changed. Try again in a moment.';
  if (/^[a-z][a-z0-9_]+$/.test(msg.trim())) return 'That did not save. Nothing was changed.';
  return msg || 'That did not save. Nothing was changed.';
}
async function run(name: string, params: Record<string, unknown> = {}) {
  const r: any = await lensRun({ domain: 'linguistics', action: name, input: params, inlineError: true });
  const data = r?.data ?? r;
  if (data?.ok === false) throw new Error(phraseWords(data.error));
  return data?.result ?? data;
}

/** A delete asks on the page first: the first press opens an inline ask,
 *  the second confirms, Keep cancels. */
function ConfirmButton({ question, onConfirm, children, className, disabled, ...rest }:
  { question: string; onConfirm: () => unknown; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'>) {
  const [asking, setAsking] = useState(false);
  if (asking) {
    return (
      <span role="alertdialog" aria-label={question} className="inline-flex flex-wrap items-center gap-2 text-sm font-semibold">
        {question}
        <button type="button" disabled={disabled} className={className} onClick={() => { setAsking(false); void onConfirm(); }}>{children}</button>
        <button type="button" className={className} onClick={() => setAsking(false)}>Keep</button>
      </span>
    );
  }
  return <button {...rest} type="button" className={className} disabled={disabled} onClick={() => setAsking(true)}>{children}</button>;
}

const onionskin: React.CSSProperties = {
  backgroundColor: 'var(--pb-paper)',
  backgroundImage:
    'repeating-linear-gradient(0deg, transparent 0 27px, var(--pb-rule) 27px 28px), radial-gradient(circle at 15% 10%, var(--pb-blush), transparent 40%)',
};
const page = 'relative rounded-sm border border-[color:var(--pb-line)] bg-[color:color-mix(in_srgb,var(--pb-card)_95%,transparent)] shadow-[0_3px_10px_var(--pb-shadow-2)]';
const panel = 'rounded-md border border-[color:var(--pb-line)] bg-[color:var(--pb-card)] shadow-[0_2px_7px_var(--pb-shadow)]';
const inputCls = 'w-full rounded border border-[color:var(--pb-line-2)] bg-[color:var(--pb-field)] px-2.5 py-2 text-sm text-[color:var(--pb-ink)] placeholder:text-[color:var(--pb-hint)] focus:outline-none focus:ring-2 focus:ring-[color:color-mix(in_srgb,var(--pb-berry)_35%,transparent)]';
const labelCls = 'block text-[11px] font-bold uppercase tracking-[0.13em] text-[color:var(--pb-ink-3)]';
const btnMain = 'rounded px-4 py-2 text-sm font-bold text-[color:var(--pb-on-berry)] disabled:opacity-50';
const btnQuiet = 'rounded border border-[color:var(--pb-ink)] bg-[color:var(--pb-card)] px-3 py-1.5 text-sm font-medium text-[color:var(--pb-ink)] hover:bg-[color:var(--pb-paper)] disabled:opacity-50';
const btnLink = 'text-xs font-medium text-[color:var(--pb-ink-3)] underline-offset-2 hover:underline disabled:opacity-50';

export default function Phrasebook() {
  const [room, setRoom] = useState<Room>('learn');
  const [board, setBoard] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [segmentEdits, setSegmentEdits] = useState<Record<string, string>>({});
  const [lookup, setLookup] = useState<any>(null);

  const [settingsForm, setSettingsForm] = useState({ myLanguage: '', myCode: '', targetLanguage: '', targetCode: '', weeklyGoal: '20' });
  const [phraseForm, setPhraseForm] = useState({ id: '', sourceText: '', targetText: '', ipa: '', example: '', note: '' });
  const [translateForm, setTranslateForm] = useState({ text: '', manualTarget: '' });
  const [vocabForm, setVocabForm] = useState({ word: '', definition: '', partOfSpeech: '', example: '', ipa: '', deckId: '' });
  const [deckForm, setDeckForm] = useState({ name: '', description: '', theme: 'travel' });
  const [lookupWord, setLookupWord] = useState('');
  const [vocabEdit, setVocabEdit] = useState<{ id: string; definition: string } | null>(null);
  const [calendarForm, setCalendarForm] = useState({ date: '', title: 'Trip phrases review' });
  const [importText, setImportText] = useState('');

  const load = useCallback(async () => {
    const raw = await run('phrase-board', {});
    const b = {
      settings: { myLanguage: null, targetLanguage: null, weeklyGoal: 20 },
      phrases: [], segments: [], cards: [], lexicon: { vocab: [], decks: [] },
      aggregate: null, progress: null, calendar: {}, note: '', ...(raw || {}),
    };
    setBoard(b);
    if (b.settings?.myLanguage) {
      setSettingsForm((prev) => prev.myLanguage ? prev : {
        myLanguage: b.settings.myLanguage || '', myCode: b.settings.myCode || '',
        targetLanguage: b.settings.targetLanguage || '', targetCode: b.settings.targetCode || '',
        weeklyGoal: String(b.settings.weeklyGoal || 20),
      });
    }
    return b;
  }, []);

  useEffect(() => {
    load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const act = useCallback(async (name: string, params: Record<string, unknown>, fallbackNote?: string) => {
    setBusy(true); setError('');
    try {
      const r = await run(name, params);
      await load();
      setNotice((typeof r?.note === 'string' ? r.note : null) || fallbackNote || 'Saved — recorded.');
      return r;
    } catch (e: any) {
      setError(String(e.message || e));
      return null;
    } finally { setBusy(false); }
  }, [load]);

  const phrases = useMemo(() => {
    const all = board?.phrases || [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((p: any) => `${p.sourceText} ${p.targetText} ${p.ipa || ''}`.toLowerCase().includes(q)) : all;
  }, [board, search]);
  const vocab = useMemo(() => {
    const all = board?.lexicon?.vocab || [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((w: any) => `${w.word} ${w.definition || ''}`.toLowerCase().includes(q)) : all;
  }, [board, search]);

  if (loading) return <div className="pb-root min-h-full p-6 text-sm text-[color:var(--pb-ink)]" style={onionskin} role="status">Opening the phrasebook…</div>;
  if (!board) return (
    <div className="pb-root min-h-full p-6 text-sm text-[color:var(--pb-ink)]" style={onionskin}>
      <p role="alert">{error || 'The phrasebook could not load.'}</p>
      <button type="button" className={`${btnMain} mt-3`} style={{ backgroundColor: BERRY }}
        onClick={() => { setLoading(true); load().catch((e) => setError(String(e.message || e))).finally(() => setLoading(false)); }}>
        Retry
      </button>
    </div>
  );

  const settings = board.settings;
  const agg = board.aggregate;
  const dueCards = (board.cards || []).filter((c: any) => c.dueNow);
  const nextStep = !settings.myLanguage
    ? 'Next: choose your language and the language you are learning. Left page yours, right page theirs.'
    : agg.suggested > 0
      ? `Next: ${agg.suggested} phrase${agg.suggested === 1 ? '' : 's'} in pencil — check the wording, then Confirm and ink it.`
      : agg.due > 0
        ? `Next: ${agg.due} card${agg.due === 1 ? '' : 's'} due for review. Again is fine; pencil is for learning.`
        : 'Phrasebook in order. Add phrases you actually need, or translate a segment and confirm it yourself.';

  const speak = (text: string, lang?: string | null) => {
    try {
      const u = new SpeechSynthesisUtterance(text);
      if (lang) u.lang = lang;
      window.speechSynthesis?.speak(u);
      setNotice('Device voice speaking — a device voice, not a native recording. Check IPA with a speaker or dictionary source.');
    } catch {
      setError('Device voice is not available in this browser. No audio was claimed or played.');
    }
  };
  const download = async () => {
    const r = await act('phrase-export', {});
    if (!r?.content) return;
    const blob = new Blob([r.content], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = r.filename || 'phrasebook.json'; a.click();
    URL.revokeObjectURL(url);
  };
  const doImport = async () => {
    let rows: any[] = [];
    const text = importText.trim();
    try {
      if (text.startsWith('[')) rows = JSON.parse(text);
      else {
        const [head, ...rest] = text.split('\n').filter(Boolean);
        const keys = head.split(',').map((k) => k.trim());
        rows = rest.map((line) => {
          const vals = line.split(',').map((v) => v.trim());
          const row: any = {};
          keys.forEach((k, i) => { row[k] = vals[i]; });
          return row;
        });
      }
    } catch { setError('Import text is not valid JSON or CSV with a header row.'); return; }
    const r = await act('phrase-import', { rows });
    if (r) setNotice(`${r.imported} imported in pencil, ${r.deduped} already present, ${r.rejected.length} rejected of ${r.total ?? r.imported + r.deduped + r.rejected.length} rows${r.rejected.length ? `: ${r.rejected.slice(0, 5).map((x: any) => `row ${x.row} — ${x.reason}`).join('; ')}${r.rejected.length > 5 ? `; and ${r.rejected.length - 5} more rejected rows` : ''} ` : '. '}${r.note || ''}`);
  };
  const doLookup = async () => {
    setBusy(true); setError(''); setLookup(null);
    try {
      const r = await run('dictionary-lookup', { word: lookupWord, lang: settings.targetCode || 'en' });
      setLookup(r);
      setNotice('Dictionary result in pencil — an external source suggestion, not confirmed. Save it to the lexicon only if it fits your meaning.');
    } catch (e: any) {
      setError(`Dictionary lookup unavailable or word not found: ${String(e.message || e)}. Nothing was invented.`);
    } finally { setBusy(false); }
  };

  const settingsFormEl = (
    <form className={`${panel} p-4`} onSubmit={(e) => {
      e.preventDefault();
      act('phrase-settings-save', {
        ...settingsForm,
        weeklyGoal: settingsForm.weeklyGoal ? Number(settingsForm.weeklyGoal) : undefined,
      });
    }}>
      <h3 className="font-serif text-lg font-extrabold">{settings.myLanguage ? 'Languages' : 'Choose your languages'}</h3>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <span><label className={labelCls} htmlFor="my-language">My language</label>
          <input id="my-language" className={inputCls} value={settingsForm.myLanguage} onChange={(e) => setSettingsForm({ ...settingsForm, myLanguage: e.target.value })} placeholder="English" required /></span>
        <span><label className={labelCls} htmlFor="my-code">My language code</label>
          <input id="my-code" className={inputCls} value={settingsForm.myCode} onChange={(e) => setSettingsForm({ ...settingsForm, myCode: e.target.value })} placeholder="en" /></span>
        <span><label className={labelCls} htmlFor="target-language">Learning language</label>
          <input id="target-language" className={inputCls} value={settingsForm.targetLanguage} onChange={(e) => setSettingsForm({ ...settingsForm, targetLanguage: e.target.value })} placeholder="Portuguese" required /></span>
        <span><label className={labelCls} htmlFor="target-code">Learning language code</label>
          <input id="target-code" className={inputCls} value={settingsForm.targetCode} onChange={(e) => setSettingsForm({ ...settingsForm, targetCode: e.target.value })} placeholder="pt" /></span>
        <span><label className={labelCls} htmlFor="weekly-goal">Weekly review goal</label>
          <input id="weekly-goal" className={inputCls} inputMode="numeric" value={settingsForm.weeklyGoal} onChange={(e) => setSettingsForm({ ...settingsForm, weeklyGoal: e.target.value })} /></span>
      </div>
      <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: BERRY }}>Save languages</button>
      <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">Codes help device voice and dictionary lookup; names are what the pages show. Nothing is assumed from locale.</p>
    </form>
  );

  return (
    <div className="pb-root relative min-h-full text-[color:var(--pb-ink)]" style={onionskin}>
      <div className="relative mx-auto max-w-[1400px] px-3 pb-10 pt-3 sm:px-5">
        <nav aria-label="Language rooms" className="flex flex-wrap items-center gap-1.5">
          {ROOMS.map((r) => (
            <button key={r.id} type="button" onClick={() => setRoom(r.id)}
              aria-current={room === r.id ? 'page' : undefined}
              className={`relative min-h-11 px-3 py-2 font-serif text-base transition-colors ${room === r.id ? 'font-bold text-[color:var(--pb-ink)]' : 'text-[color:var(--pb-ink-3)] hover:text-[color:var(--pb-ink)]'}`}>
              {r.label}
              {/* A berry ribbon marker slides to the chosen room. */}
              {room === r.id && (
                <motion.span layoutId="pb-room-ribbon" aria-hidden
                  className="absolute inset-x-1 bottom-0 h-[3px] rounded-full bg-[color:var(--pb-berry)]"
                  transition={{ type: 'spring', stiffness: 560, damping: 40 }} />
              )}
            </button>
          ))}
          <span className="ml-auto w-full max-w-xs">
            <label className={labelCls} htmlFor="phrase-search">Search phrasebook</label>
            <input id="phrase-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Phrase, word, IPA…" />
          </span>
        </nav>

        {error && <p role="alert" className="mt-3 rounded border border-[color:var(--pb-err-line)] bg-[color:var(--pb-err-bg)] px-3 py-2 text-sm font-medium text-[color:var(--pb-err-ink)]">{error}</p>}
        {notice && !error && <p role="status" className="mt-3 rounded border border-[color:color-mix(in_srgb,var(--pb-berry)_50%,transparent)] bg-[color:var(--pb-card)] px-3 py-2 text-sm font-medium text-[color:var(--pb-berry-deep)]">{notice}</p>}
        <p className="mt-3 text-sm font-medium text-[color:var(--pb-ink-4)]">{board.note}</p>
        {agg && (
          <p className="mt-1 text-sm font-semibold">
            {agg.phrases} phrases · {agg.inked} inked · {agg.suggested} in pencil · {agg.due} cards due · {agg.mastered} mastered · {agg.vocab} lexicon words
          </p>
        )}

        <AnimatePresence mode="wait" initial={false}>
        <motion.div key={room} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.18, ease: [0.25, 0.1, 0.25, 1] }}>
        {room === 'learn' && (
          <section aria-label="Learn" className="mt-4">
            {!settings.myLanguage && <div className="mb-4 max-w-xl">{settingsFormEl}</div>}
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--pb-ink-3)]">
              Open spread · showing {phrases.length} of {board.phrases.length} phrases{search.trim() ? ` for “${search.trim()}”` : ''} · {settings.myLanguage || 'my language'} → {settings.targetLanguage || 'target language'}
            </p>
            <div className="relative grid overflow-hidden rounded-md lg:grid-cols-2"
              style={{ boxShadow: '0 10px 28px var(--pb-shadow-3), 6px 6px 0 var(--pb-stack-1), 12px 12px 0 var(--pb-stack-3), -6px 6px 0 var(--pb-stack-2)' }}>
              <div aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 z-10 hidden w-8 -translate-x-1/2 bg-gradient-to-r from-transparent via-[color:color-mix(in_srgb,var(--pb-brown)_25%,transparent)] to-transparent lg:block" />
              <div className={`${page} rounded-r-none p-5`}>
                <p className="text-[11px] font-bold uppercase tracking-[0.24em] text-[color:var(--pb-ink-3)]">My language · left page</p>
                <h2 className="font-serif text-4xl font-extrabold leading-tight">{settings.myLanguage || 'My language'}</h2>
                <p className="font-serif italic text-[color:var(--pb-ink-3)]">entries you know — say it there</p>
                <div className="mt-4 space-y-0">
                  {phrases.length === 0 && <p className="py-6 text-sm text-[color:var(--pb-ink-3)]">No phrases yet. Add one you actually need below — it starts in pencil until you confirm it.</p>}
                  {phrases.map((p: any) => (
                    <div key={p.id} className="relative flex min-h-[8.5rem] flex-col justify-start border-b border-[color:var(--pb-bar)] py-4 pl-9">
                      <span aria-hidden className="absolute left-0 top-5 flex h-6 w-6 items-center justify-center rounded-full border text-xs"
                        style={{ borderColor: p.inked ? BERRY : 'var(--pb-line-2)', color: p.inked ? BERRY : 'var(--pb-mute)' }}>{p.inked ? '✓' : '✎'}</span>
                      <p className={`font-serif text-xl ${p.inked ? 'font-bold text-[color:var(--pb-ink)]' : 'italic text-[color:var(--pb-mute)]'}`}>{p.sourceText}</p>
                      {p.example && <p className="text-sm italic text-[color:var(--pb-ink-3)]">{p.example}</p>}
                      <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[color:var(--pb-ink-3)]">
                        <span className="rounded-sm border border-[color:var(--pb-line)] bg-[color:var(--pb-paper)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider">{p.inked ? 'Inked · confirmed' : 'In pencil'}</span>
                        <span>{p.inked ? 'Inked — confirmed by you' : 'Suggested — not confirmed yet'} · {p.sourceKind}</span>
                      </p>
                    </div>
                  ))}
                </div>
              </div>
              <div className={`${page} rounded-l-none p-5`}>
                <p className="text-[11px] font-bold uppercase tracking-[0.24em]" style={{ color: BERRY }}>Other language · right page</p>
                <h2 className="font-serif text-4xl font-extrabold italic leading-tight">{settings.targetLanguage || 'Learning language'}</h2>
                <p className="font-serif italic text-[color:var(--pb-ink-3)]">entries you're learning — hear it back</p>
                <div className="mt-4 space-y-0">
                  {phrases.length === 0 && <p className="py-6 text-sm text-[color:var(--pb-ink-3)]">Target phrases align here, row by row with the left page.</p>}
                  {phrases.map((p: any) => (
                    <div key={p.id} className="relative flex min-h-[8.5rem] flex-col justify-start border-b border-[color:var(--pb-bar)] py-4 pl-9">
                      <span aria-hidden className="absolute left-0 top-5 flex h-6 w-6 items-center justify-center rounded-full border text-xs"
                        style={{ borderColor: p.inked ? BERRY : 'var(--pb-line-2)', color: p.inked ? BERRY : 'var(--pb-mute)' }}>{p.inked ? '✓' : '✎'}</span>
                      <p className={`font-serif text-xl ${p.inked ? 'font-bold text-[color:var(--pb-ink)]' : 'italic text-[color:var(--pb-mute)]'}`}>
                        {p.inked && <span aria-label="inked" className="mr-1" style={{ color: BERRY }}>✓</span>}{p.targetText}
                      </p>
                      <p className="font-mono text-sm text-[color:var(--pb-ink-3)]">{p.ipa ? `/${p.ipa}/` : 'IPA not recorded — never invented here'}</p>
                      <span className="mt-1 w-fit rounded-sm border border-[color:var(--pb-line)] bg-[color:var(--pb-paper)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[color:var(--pb-ink-3)]">{p.inked ? 'Inked · confirmed' : 'Suggested — not confirmed yet'}</span>
                      <div className="mt-1 flex flex-wrap gap-3">
                        {!p.inked && (
                          <button type="button" disabled={busy} className="rounded px-3 py-1.5 text-sm font-bold text-[color:var(--pb-on-berry)] disabled:opacity-50"
                            style={{ backgroundColor: BERRY }}
                            onClick={() => act('phrase-confirm', { id: p.id })}>
                            Confirm and ink it
                          </button>
                        )}
                        <button type="button" className={btnLink} onClick={() => speak(p.targetText, settings.targetCode)}>Speak (device voice)</button>
                        <button type="button" className={btnLink} onClick={() => setPhraseForm({
                          id: p.id, sourceText: p.sourceText, targetText: p.targetText,
                          ipa: p.ipa || '', example: p.example || '', note: p.note || '',
                        })}>Edit phrase</button>
                        <ConfirmButton disabled={busy} className={btnLink} question="Delete this phrase and its review history?"
                          onConfirm={() => act('phrase-delete', { id: p.id })}>Delete phrase</ConfirmButton>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <p className="mt-4 rounded border-l-4 bg-[color:var(--pb-card)] px-3 py-2 text-sm font-semibold" style={{ borderColor: BERRY }}>{nextStep}</p>

            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4" aria-label="Phrasebook at a glance">
              <div className={`${panel} p-4`}>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[color:var(--pb-ink-3)]">Today's review queue</p>
                <p className="mt-1 font-serif text-4xl font-extrabold">{agg.due} <span className="text-base font-normal">cards due</span></p>
                <p className="text-xs text-[color:var(--pb-ink-3)]">{agg.mastered} mastered · {agg.suggested} in pencil · {agg.inked} inked</p>
                <button type="button" className={`${btnMain} mt-3 w-full`} style={{ backgroundColor: BERRY }} onClick={() => setRoom('cards')}>Review now</button>
              </div>
              <div className={`${panel} p-4`}>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[color:var(--pb-ink-3)]">Translate</p>
                <p className="mt-1 font-serif text-4xl font-extrabold">{board.segments.length} <span className="text-base font-normal">pencil segments</span></p>
                <p className="text-xs text-[color:var(--pb-ink-3)]">Machine output stays in pencil until you confirm it.</p>
                <button type="button" className={`${btnQuiet} mt-3 w-full`} onClick={() => setRoom('translate')}>Open Translate</button>
              </div>
              <div className={`${panel} p-4`}>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[color:var(--pb-ink-3)]">Lexicon — saved words</p>
                <p className="mt-1 font-serif text-4xl font-extrabold">{agg.vocab} <span className="text-base font-normal">words · {agg.decks} decks</span></p>
                <p className="text-xs text-[color:var(--pb-ink-3)]">Local word lists, kept in your lexicon and export.</p>
                <button type="button" className={`${btnQuiet} mt-3 w-full`} onClick={() => setRoom('lexicon')}>Open Lexicon</button>
              </div>
              <div className={`${panel} p-4`}>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[color:var(--pb-ink-3)]">Progress — this week</p>
                <p className="mt-1 font-serif text-4xl font-extrabold">{board.progress?.reviewsThisWeek ?? 0} <span className="text-base font-normal">reviews · goal {board.progress?.weeklyGoal ?? settings.weeklyGoal}</span></p>
                <div className="mt-2 flex h-10 items-end gap-1" aria-hidden>
                  {(board.progress?.weekly || []).map((d: any) => {
                    const max = Math.max(1, ...(board.progress?.weekly || []).map((x: any) => x.reviews));
                    return <div key={d.day} className="flex-1 rounded-t" style={{ height: `${Math.max(8, (d.reviews / max) * 100)}%`, backgroundColor: d.reviews ? BERRY : 'var(--pb-bar)' }} />;
                  })}
                </div>
                <button type="button" className={`${btnQuiet} mt-3 w-full`} onClick={() => setRoom('progress')}>Open Progress</button>
              </div>
            </div>

            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('phrase-add', { ...phraseForm, id: phraseForm.id || undefined })
                  .then((r) => r && setPhraseForm({ id: '', sourceText: '', targetText: '', ipa: '', example: '', note: '' }));
              }}>
                <h3 className="font-serif text-lg font-extrabold">{phraseForm.id ? 'Edit phrase — back to pencil' : 'Add a phrase in pencil'}</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="phrase-source">Phrase in {settings.myLanguage || 'my language'}</label>
                    <input id="phrase-source" className={inputCls} value={phraseForm.sourceText} onChange={(e) => setPhraseForm({ ...phraseForm, sourceText: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="phrase-target">Phrase in {settings.targetLanguage || 'target language'}</label>
                    <input id="phrase-target" className={inputCls} value={phraseForm.targetText} onChange={(e) => setPhraseForm({ ...phraseForm, targetText: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="phrase-ipa">IPA (optional, from a source)</label>
                    <input id="phrase-ipa" className={`${inputCls} font-mono`} value={phraseForm.ipa} onChange={(e) => setPhraseForm({ ...phraseForm, ipa: e.target.value })} placeholder="Leave blank if unsure" /></span>
                  <span><label className={labelCls} htmlFor="phrase-example">Example (optional)</label>
                    <input id="phrase-example" className={inputCls} value={phraseForm.example} onChange={(e) => setPhraseForm({ ...phraseForm, example: e.target.value })} /></span>
                </div>
                <div className="mt-3 flex gap-2">
                  <button type="submit" disabled={busy} className={btnMain} style={{ backgroundColor: BERRY }}>
                    {phraseForm.id ? 'Save edit in pencil' : 'Add phrase in pencil'}
                  </button>
                  {phraseForm.id && <button type="button" className={btnQuiet} onClick={() => setPhraseForm({ id: '', sourceText: '', targetText: '', ipa: '', example: '', note: '' })}>Cancel edit</button>}
                </div>
                <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">Editing an inked phrase returns it to pencil until you confirm the new wording. IPA is never generated here.</p>
              </form>
              {settings.myLanguage && settingsFormEl}
            </div>
          </section>
        )}

        {room === 'cards' && (
          <section aria-label="Cards" className="mt-4">
            <div className={`${panel} p-4`}>
              <h3 className="font-serif text-xl font-extrabold">Today's review queue · {dueCards.length} due</h3>
              <p className="mt-1 text-sm text-[color:var(--pb-ink-3)]">
                Cards come from inked phrases and lexicon words only — pencil suggestions are not drilled as fact.
                Again returns to level 0, Good +1, Easy +2; mastered is level 5 with a berry check.
              </p>
              {dueCards.length === 0 && <p className="mt-4 text-sm">Nothing due. Ink a phrase or add a lexicon word, or come back when the next review lands.</p>}
              <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {dueCards.map((c: any) => (
                  <article key={`${c.kind}-${c.id}`} className={`${page} p-4`}>
                    <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-[color:var(--pb-ink-3)]">
                      {c.kind} · level {c.level}{c.mastered ? ' · mastered ✓' : ''}
                    </p>
                    <h4 className="mt-2 font-serif text-2xl font-extrabold">{c.front}</h4>
                    <p className="font-mono text-sm text-[color:var(--pb-ink-3)]">{c.ipa || 'IPA not recorded'}</p>
                    {revealed[`${c.kind}-${c.id}`]
                      ? <p className="mt-3 rounded bg-[color:var(--pb-paper)] px-3 py-2 font-serif text-lg">{c.back}{c.example ? <span className="block text-sm text-[color:var(--pb-ink-3)]">{c.example}</span> : null}</p>
                      : <button type="button" className={`${btnQuiet} mt-3`}
                          onClick={() => setRevealed((r) => ({ ...r, [`${c.kind}-${c.id}`]: true }))}>
                          Reveal answer
                        </button>}
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act('phrase-grade', { kind: c.kind, id: c.id, grade: 'again' })}>Again</button>
                      <button type="button" disabled={busy} className={btnMain} style={{ backgroundColor: BERRY }}
                        onClick={() => act('phrase-grade', { kind: c.kind, id: c.id, grade: 'good' })}>Good</button>
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act('phrase-grade', { kind: c.kind, id: c.id, grade: 'easy' })}>Easy</button>
                      <button type="button" className={btnLink} onClick={() => speak(c.kind === 'phrase' ? c.back : c.front, settings.targetCode)}>Speak (device voice)</button>
                    </div>
                  </article>
                ))}
              </div>
              {(agg?.cardsHeldNoMeaning ?? 0) > 0 && (
                <p className="mt-3 text-xs text-[color:var(--pb-ink-3)]">{agg.cardsHeldNoMeaning} lexicon word(s) held from cards — no meaning recorded yet. Add a meaning in Lexicon and they join the queue; a card with no answer is never drilled.</p>
              )}
              {(board.cards || []).length > dueCards.length && (
                <p className="mt-3 text-xs text-[color:var(--pb-ink-3)]">{board.cards.length - dueCards.length} card(s) scheduled later — not due, not drilled early by default.</p>
              )}
            </div>
          </section>
        )}

        {room === 'translate' && (
          <section aria-label="Translate" className="mt-4 grid gap-4 xl:grid-cols-2">
            <form className={`${panel} p-4`} onSubmit={(e) => e.preventDefault()}>
              <h3 className="font-serif text-xl font-extrabold">Translate a segment</h3>
              <p className="mt-1 text-sm text-[color:var(--pb-ink-3)]">
                Machine output stays pencil grey — suggested, not confirmed yet — and never inks itself.
                If the translation engine is unavailable, nothing is fabricated; write your own and save it in pencil.
              </p>
              <label className={`${labelCls} mt-3`} htmlFor="translate-text">Text to translate</label>
              <textarea id="translate-text" className={inputCls} rows={4} value={translateForm.text}
                onChange={(e) => setTranslateForm({ ...translateForm, text: e.target.value })}
                placeholder={`From ${settings.myLanguage || 'your language'} to ${settings.targetLanguage || 'target language'}…`} />
              <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">{translateForm.text.length} characters (counted from your text)</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy || !translateForm.text.trim()} className={btnMain} style={{ backgroundColor: BERRY }}
                  onClick={() => act('phrase-translate', { text: translateForm.text, targetLanguage: settings.targetLanguage })}>
                  Machine translate (pencil)
                </button>
              </div>
              <label className={`${labelCls} mt-4`} htmlFor="manual-target">Your translation (optional)</label>
              <textarea id="manual-target" className={inputCls} rows={3} value={translateForm.manualTarget}
                onChange={(e) => setTranslateForm({ ...translateForm, manualTarget: e.target.value })}
                placeholder="Write it yourself; it still starts in pencil until you confirm." />
              <button type="button" disabled={busy || !translateForm.text.trim()} className={`${btnQuiet} mt-2`}
                onClick={() => act('phrase-segment-save', {
                  sourceText: translateForm.text, targetText: translateForm.manualTarget, sourceKind: 'operator',
                }).then((r) => r && setTranslateForm({ text: '', manualTarget: '' }))}>
                Save segment in pencil
              </button>
            </form>

            <div className={`${panel} p-4`}>
              <h3 className="font-serif text-xl font-extrabold">Pencil segments · {board.segments.length}</h3>
              {board.segments.length === 0 && <p className="mt-2 text-sm text-[color:var(--pb-ink-3)]">No pencil segments. Machine or manual translations land here first — never straight into ink.</p>}
              <div className="mt-3 space-y-3">
                {board.segments.map((seg: any) => (
                  <article key={seg.id} className="rounded border border-dashed border-[color:var(--pb-line-2)] bg-[color:var(--pb-card)] p-3">
                    <p className="text-xs font-bold uppercase tracking-wide text-[color:var(--pb-mute)]">
                      Suggested — not confirmed yet · {seg.sourceKind}{seg.model ? ` · ${seg.model}` : ''} · {seg.chars} chars
                    </p>
                    <p className="mt-1 font-serif text-lg italic text-[color:var(--pb-ink-2)]">{seg.sourceText}</p>
                    <label className={labelCls} htmlFor={`segment-${seg.id}`}>Translation to confirm</label>
                    <textarea id={`segment-${seg.id}`} className={`${inputCls} italic text-[color:var(--pb-ink-2)]`} rows={2}
                      value={segmentEdits[seg.id] ?? seg.targetText}
                      onChange={(e) => setSegmentEdits((m) => ({ ...m, [seg.id]: e.target.value }))} />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button type="button" disabled={busy} className={btnMain} style={{ backgroundColor: BERRY }}
                        onClick={() => act('phrase-segment-confirm', {
                          id: seg.id, targetText: segmentEdits[seg.id] ?? seg.targetText,
                        })}>
                        Confirm and ink it
                      </button>
                      <button type="button" disabled={busy} className={btnQuiet}
                        onClick={() => act('phrase-segment-delete', { id: seg.id })}>Discard pencil</button>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </section>
        )}

        {room === 'lexicon' && (
          <section aria-label="Lexicon" className="mt-4 grid gap-4 xl:grid-cols-[minmax(320px,460px)_1fr]">
            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('phrase-vocab-add', { ...vocabForm, deckId: vocabForm.deckId || undefined })
                  .then((r) => r && setVocabForm({ word: '', definition: '', partOfSpeech: '', example: '', ipa: '', deckId: '' }));
              }}>
                <h3 className="font-serif text-lg font-extrabold">Add a word you choose</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="vocab-word">Word</label>
                    <input id="vocab-word" className={inputCls} value={vocabForm.word} onChange={(e) => setVocabForm({ ...vocabForm, word: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="vocab-pos">Part of speech</label>
                    <input id="vocab-pos" className={inputCls} value={vocabForm.partOfSpeech} onChange={(e) => setVocabForm({ ...vocabForm, partOfSpeech: e.target.value })} /></span>
                  <span className="col-span-2"><label className={labelCls} htmlFor="vocab-definition">Definition in your words / from a source</label>
                    <textarea id="vocab-definition" className={inputCls} rows={2} value={vocabForm.definition} onChange={(e) => setVocabForm({ ...vocabForm, definition: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="vocab-ipa">IPA (optional)</label>
                    <input id="vocab-ipa" className={`${inputCls} font-mono`} value={vocabForm.ipa} onChange={(e) => setVocabForm({ ...vocabForm, ipa: e.target.value })} /></span>
                  <span><label className={labelCls} htmlFor="vocab-deck">Deck</label>
                    <select id="vocab-deck" aria-label="Deck" className={`${inputCls} min-h-11`} value={vocabForm.deckId} onChange={(e) => setVocabForm({ ...vocabForm, deckId: e.target.value })}>
                      <option value="">No deck</option>
                      {board.lexicon.decks.map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select></span>
                  <span className="col-span-2"><label className={labelCls} htmlFor="vocab-example">Example (optional)</label>
                    <input id="vocab-example" className={inputCls} value={vocabForm.example} onChange={(e) => setVocabForm({ ...vocabForm, example: e.target.value })} /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: BERRY }}>Save word to lexicon</button>
                <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">No definition is auto-fetched or invented on this form.</p>
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Dictionary lookup (external source)</h3>
                <div className="mt-3 flex items-end gap-2">
                  <span className="flex-1"><label className={labelCls} htmlFor="lookup-word">Lookup word</label>
                    <input id="lookup-word" className={inputCls} value={lookupWord} onChange={(e) => setLookupWord(e.target.value)} /></span>
                  <button type="button" disabled={busy || !lookupWord.trim()} className={btnQuiet} onClick={doLookup}>Look up</button>
                </div>
                {lookup && (
                  <div className="mt-3 rounded border border-dashed border-[color:var(--pb-line-2)] p-3 text-sm italic text-[color:var(--pb-ink-2)]">
                    <p className="text-xs font-bold uppercase tracking-wide not-italic">Suggested — external dictionary, not confirmed</p>
                    {(lookup.entries || []).slice(0, 2).map((entry: any, i: number) => (
                      <div key={i} className="mt-2">
                        <p className="font-serif text-lg not-italic text-[color:var(--pb-ink)]">{entry.word} <span className="font-mono text-sm">{entry.phonetic || ''}</span></p>
                        {(entry.meanings || []).slice(0, 2).map((m: any, j: number) => (
                          <p key={j}>{m.partOfSpeech}: {(m.definitions || [])[0]?.definition}</p>
                        ))}
                      </div>
                    ))}
                    <button type="button" className={`${btnQuiet} mt-2 not-italic`} onClick={() => {
                      const entry = (lookup.entries || [])[0];
                      const meaning = entry?.meanings?.[0];
                      setVocabForm({
                        word: entry?.word || lookupWord,
                        definition: meaning?.definitions?.[0]?.definition || '',
                        partOfSpeech: meaning?.partOfSpeech || '',
                        example: meaning?.definitions?.[0]?.example || '',
                        ipa: entry?.phonetic || '', deckId: '',
                      });
                      setNotice('Dictionary suggestion copied into the form in pencil — review it, then Save word to confirm it as yours.');
                    }}>Copy suggestion into form</button>
                  </div>
                )}
              </div>

              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('phrase-deck-create', deckForm).then((r) => r && setDeckForm({ name: '', description: '', theme: 'travel' }));
              }}>
                <h3 className="font-serif text-lg font-extrabold">Decks · {board.lexicon.decks.length}</h3>
                <ul className="mt-2 space-y-1 text-sm">
                  {board.lexicon.decks.map((d: any) => (
                    <li key={d.id}><strong>{d.name}</strong> · {d.theme} · {d.wordCount} words · {d.mastered} mastered</li>
                  ))}
                  {board.lexicon.decks.length === 0 && <li className="text-[color:var(--pb-ink-3)]">No decks yet. Local word lists live here and in the export.</li>}
                </ul>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="deck-name">Deck name</label>
                    <input id="deck-name" className={inputCls} value={deckForm.name} onChange={(e) => setDeckForm({ ...deckForm, name: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="deck-theme">Deck theme</label>
                    <input id="deck-theme" className={inputCls} value={deckForm.theme} onChange={(e) => setDeckForm({ ...deckForm, theme: e.target.value })} /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnQuiet} mt-3`}>Create deck</button>
              </form>
            </div>

            <div className={`${page} p-5`}>
              <h3 className="font-serif text-xl font-extrabold">Lexicon · showing {vocab.length} of {board.lexicon.vocab.length} words</h3>
              {vocab.length === 0 && <p className="mt-3 text-sm text-[color:var(--pb-ink-3)]">No saved words match. Add words you meet; older vocabulary records read through here.</p>}
              <div className="mt-3 space-y-0">
                {vocab.map((w: any) => (
                  <article key={w.id} className="border-b border-[color:var(--pb-bar)] py-3">
                    <p className="font-serif text-xl font-bold">
                      {w.mastered && <span style={{ color: BERRY }}>✓ </span>}{w.word}
                      <span className="ml-2 font-mono text-sm font-normal text-[color:var(--pb-ink-3)]">{w.ipa || 'IPA not recorded'}</span>
                      <span className="ml-2 text-xs uppercase tracking-wide text-[color:var(--pb-ink-3)]">{w.partOfSpeech || ''} · level {w.level}</span>
                    </p>
                    <p className="text-sm">{w.definition || 'Definition not recorded — add yours from a source you trust.'}</p>
                    {!w.definition && (
                      <p className="mt-1 text-xs font-semibold text-[color:var(--pb-berry-deep)]">Held from cards — no meaning recorded yet. Add a meaning and it joins the queue; a card with no answer is never drilled.</p>
                    )}
                    {w.example && <p className="text-sm italic text-[color:var(--pb-ink-3)]">{w.example}</p>}
                    {w.etymology && <p className="text-xs text-[color:var(--pb-ink-3)]">Origin (source record): {w.etymology}</p>}
                    {vocabEdit?.id === w.id ? (
                      <div className="mt-2">
                        <label className={labelCls} htmlFor={`vocab-meaning-${w.id}`}>Meaning for {w.word}</label>
                        <textarea id={`vocab-meaning-${w.id}`} className={inputCls} rows={2}
                          value={vocabEdit?.definition ?? ''}
                          onChange={(e) => setVocabEdit({ id: w.id, definition: e.target.value })} />
                        <div className="mt-2 flex flex-wrap gap-2">
                          <button type="button" disabled={busy} className={btnMain} style={{ backgroundColor: BERRY }}
                            aria-label={`Save meaning for ${w.word}`}
                            onClick={() => act('phrase-vocab-update', { id: w.id, definition: vocabEdit?.definition ?? '' })
                              .then((r) => r && setVocabEdit(null))}>
                            Save meaning
                          </button>
                          <button type="button" className={btnQuiet} onClick={() => setVocabEdit(null)}>Cancel</button>
                        </div>
                        <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">Changing a meaning resets its level and review counts — mastered is earned on the current wording.</p>
                      </div>
                    ) : (
                      <div className="mt-1 flex flex-wrap gap-3">
                        <button type="button" className={btnLink} onClick={() => speak(w.word, settings.targetCode)}>Speak (device voice)</button>
                        <button type="button" className={btnLink} aria-label={`Edit meaning for ${w.word}`}
                          onClick={() => setVocabEdit({ id: w.id, definition: w.definition || '' })}>Edit meaning</button>
                        <ConfirmButton disabled={busy} className={btnLink} aria-label={`Delete word ${w.word}`} question={`Delete “${w.word}” from your lexicon?`}
                          onConfirm={() => act('phrase-vocab-delete', { id: w.id })}>Delete word</ConfirmButton>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          </section>
        )}

        {room === 'progress' && (
          <section aria-label="Progress" className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className={`${panel} p-4`}>
              <h3 className="font-serif text-xl font-extrabold">This week, from graded reviews</h3>
              {board.progress && (
                <>
                  <p className="mt-1 text-sm">
                    {board.progress.reviewsThisWeek} reviews · {board.progress.correctThisWeek} correct
                    {board.progress.accuracyThisWeek != null ? ` · ${board.progress.accuracyThisWeek}% accuracy` : ' · accuracy not shown until reviews exist'}
                    {' '}· goal {board.progress.weeklyGoal} reviews/week
                  </p>
                  <div className="mt-4 flex h-36 items-end gap-2" aria-label="Weekly review bars">
                    {board.progress.weekly.map((d: any) => {
                      const max = Math.max(1, ...board.progress.weekly.map((x: any) => x.reviews));
                      return (
                        <div key={d.day} className="flex flex-1 flex-col items-center gap-1">
                          <span className="text-xs font-bold">{d.reviews}</span>
                          <div className="w-full rounded-t" style={{
                            height: `${Math.max(4, (d.reviews / max) * 96)}px`,
                            backgroundColor: d.reviews ? BERRY : 'var(--pb-bar)',
                          }} />
                          <span className="text-[10px] text-[color:var(--pb-ink-3)]">{d.day.slice(5)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-xs text-[color:var(--pb-ink-3)]">{board.progress.goalBasis}</p>
                </>
              )}
              {agg && <p className="mt-3 text-xs text-[color:var(--pb-ink-3)]">{agg.basis}</p>}
              <div className="mt-4">{settingsFormEl}</div>
            </div>

            <div className="space-y-4">
              <form className={`${panel} p-4`} onSubmit={(e) => {
                e.preventDefault();
                act('phrase-calendar', calendarForm);
              }}>
                <h3 className="font-serif text-lg font-extrabold">Trip phrases in Calendar</h3>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <span><label className={labelCls} htmlFor="calendar-date">Review / trip date</label>
                    <input id="calendar-date" type="date" className={inputCls} value={calendarForm.date} onChange={(e) => setCalendarForm({ ...calendarForm, date: e.target.value })} required /></span>
                  <span><label className={labelCls} htmlFor="calendar-title">Calendar title</label>
                    <input id="calendar-title" className={inputCls} value={calendarForm.title} onChange={(e) => setCalendarForm({ ...calendarForm, title: e.target.value })} required /></span>
                </div>
                <button type="submit" disabled={busy} className={`${btnMain} mt-3`} style={{ backgroundColor: BERRY }}>Add review to Calendar</button>
                <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">Server-confirmed and deduped by date + title. In-app only — no push reminder is claimed.</p>
              </form>

              <div className={`${panel} p-4`}>
                <h3 className="font-serif text-lg font-extrabold">Carry the word list</h3>
                <button type="button" disabled={busy} className={`${btnMain} mt-2`} style={{ backgroundColor: BERRY }} onClick={download}>Download phrasebook export</button>
                <label className={`${labelCls} mt-4`} htmlFor="phrase-import">Import phrases — JSON list or CSV with header</label>
                <textarea id="phrase-import" className={inputCls} rows={4} value={importText} onChange={(e) => setImportText(e.target.value)}
                  placeholder={'sourceText,targetText\nPlease,Por favor'} />
                <button type="button" disabled={busy} className={`${btnQuiet} mt-2`} onClick={doImport}>Import phrases in pencil</button>
                <p className="mt-1 text-xs text-[color:var(--pb-ink-3)]">Imported phrases stay suggested until you confirm and ink each one.</p>
                <p className="mt-4 text-sm">
                  Elsewhere: <Link className="underline" href="/lenses/messages">Messages partner practice</Link> (link only — nobody is contacted from here) ·{' '}
                  <Link className="underline" href="/lenses/education">Reading Room</Link> (link only) ·{' '}
                  <Link className="underline" href="/lenses/calendar">Calendar</Link> (review block transfers above).
                </p>
              </div>
            </div>
          </section>
        )}

        </motion.div>
        </AnimatePresence>

        <footer className="mt-8 border-t border-[color:var(--pb-line)] pt-3 text-xs text-[color:var(--pb-ink-4)]">
          <p>
            Not built / unsurfaced, named: text sentiment/morphology/frequency analysis panels, points/badges/streak
            gamification, generated word lists or IPA, native-speaker audio recordings (device voice only, labelled),
            partner matching or messaging sends, signed-out phrasebook sharing. Dictionary/Datamuse external results
            stay pencil suggestions with source named. Manifest label/tier held for the Home pass.
          </p>
        </footer>
      </div>
    </div>
  );
}
