'use client';

/**
 * WritingStart — the "What are you writing?" first screen, shown when an
 * account has no manuscript yet. Each card does one real thing on one click:
 * a novel card creates a starter manuscript (chapter + scene) and opens its
 * binder; the poems card makes a starter poem and goes to Poetry; the reading
 * card goes to the Literary reader. Nothing is faked: every start is a real
 * record the writer can rename or delete.
 */

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BookText, Feather, BookOpen, Loader2 } from 'lucide-react';
import { lensRun } from '@/lib/api/client';

export function WritingStart({ onManuscriptCreated }: { onManuscriptCreated: (projectId: string) => void | Promise<void> }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const startNovel = async () => {
    setBusy('novel'); setError(null);
    const p = await lensRun('creative-writing', 'project-create', { title: 'Untitled novel', genre: 'fiction' });
    const pid = (p.data?.result?.project as { id?: string } | undefined)?.id;
    if (p.data?.ok === false || !pid) { setError(p.data?.error || 'Could not start a manuscript.'); setBusy(null); return; }
    const c = await lensRun('creative-writing', 'chapter-add', { projectId: pid, title: 'Chapter 1' });
    const cid = (c.data?.result?.chapter as { id?: string } | undefined)?.id;
    if (cid) await lensRun('creative-writing', 'scene-add', { projectId: pid, chapterId: cid, title: 'Scene 1' });
    await onManuscriptCreated(pid);
    setBusy(null);
  };

  const startPoem = async () => {
    setBusy('poems'); setError(null);
    const r = await lensRun('poetry', 'poem-create', { title: 'Untitled poem', body: '' });
    if (r.data?.ok === false) { setError(r.data?.error || 'Could not start a poem.'); setBusy(null); return; }
    router.push('/lenses/poetry');
  };

  const startReading = () => { setBusy('reading'); router.push('/lenses/literary'); };

  const cards = [
    { id: 'novel', icon: BookText, title: 'A novel or story', body: 'A manuscript with its first chapter and scene, binder open and ready to type.', go: startNovel },
    { id: 'poems', icon: Feather, title: 'Poems', body: 'A blank poem in your notebook, with form checks, syllables and rhyme as you write.', go: startPoem },
    { id: 'reading', icon: BookOpen, title: 'Reading and notes', body: 'Open the reader to search passages and keep your own notes.', go: startReading },
  ];

  return (
    <section aria-labelledby="writing-start-h" className="px-2 py-6" data-testid="writing-start">
      <h3 id="writing-start-h" className="gl-heading text-center" style={{ fontSize: '1.4rem' }}>What are you writing?</h3>
      <p className="gl-prose text-center mt-1 mb-4" style={{ fontSize: 15 }}>Pick one. You can rename or delete anything it starts for you.</p>
      {error && <p role="alert" className="text-center text-xs mb-2" style={{ color: 'var(--gl-bad)' }}>{error}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-3xl mx-auto">
        {cards.map((c) => (
          <button key={c.id} type="button" onClick={c.go} disabled={busy !== null}
            className="gl-card text-left p-4 hover:border-[var(--gl-green)] disabled:opacity-60" data-testid={`writing-start-${c.id}`}>
            <span className="flex items-center gap-2 gl-heading" style={{ fontSize: '1.05rem' }}>
              {busy === c.id ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <c.icon className="w-4 h-4" aria-hidden="true" />}
              {c.title}
            </span>
            <span className="gl-prose block mt-1" style={{ fontSize: 14 }}>{c.body}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
