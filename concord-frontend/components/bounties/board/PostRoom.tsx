'use client';

/** Writing a notice, with somewhere to start from: a common kind of job, or a published security advisory. */
import { useEffect, useState, type FormEvent } from 'react';
import { Choose, Field, Files, Panel, day, keepAll, run, today, zone, type Commission, type Draft, type RoomProps } from './kit';
import css from './board.module.css';

const STARTS: (Draft & { name: string })[] = [
  { name: 'A logo or poster', kind: 'design', title: 'Design a logo', brief: 'What it is for:\nWhere it will be used:\nWords that must be on it:\nThings I like and do not like:', steps: ['Two or three rough ideas', 'One finished version', 'Final files'] },
  { name: 'Fix a bug', kind: 'bug', title: 'Fix a bug in ', brief: 'What happens:\nWhat should happen:\nHow to see it for yourself:', steps: ['A test that shows the bug', 'The fix'] },
  { name: 'Translate something', kind: 'translation', title: 'Translate a page into ', brief: 'From and to which language:\nHow many words:\nWho will read it:', steps: ['First draft', 'Read through by a second person'] },
  { name: 'A piece of music', kind: 'music', title: 'Write a short theme for ', brief: 'What it is for:\nHow long:\nThe feeling I am after, and two songs like it:', steps: ['A rough idea', 'The finished recording'] },
  { name: 'Find something out', kind: 'research', title: 'Find out ', brief: 'The question:\nWhat I already know:\nWhat a good answer looks like:', steps: ['Answer with sources'] },
];
interface SavedDraft { id: string; savedAt: string; form: Record<string, string> }
interface Advisory { ghsa_id: string; summary: string; severity: string; html_url: string; published_at: string }

export default function PostRoom({ w, act, busy, open, draft }: RoomProps) {
  const blank = { title: '', brief: '', kind: 'other', level: 'anyone', size: '', due: '', links: '', steps: '', seenBy: 'members', invite: '', pick: 'first' };
  const from = (d: Draft | null) => ({ ...blank, ...(d ? { title: d.title || '', brief: d.brief || '', kind: d.kind || 'other', level: d.level || 'anyone', size: d.size || '', links: (d.links || []).join('\n'), steps: (d.steps || []).join('\n') } : {}) });
  const [f, setF] = useState(() => from(draft));
  const [advisory, setAdvisory] = useState<Commission['advisory']>(draft?.advisory || null);
  const [files, setFiles] = useState<File[]>([]);
  const [twin, setTwin] = useState(false);
  const [found, setFound] = useState<Advisory[] | string | null>(null);
  // Drafts: saved before deciding who sees it, private to this person until posted.
  const [draftId, setDraftId] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedDraft[] | null>(null);
  useEffect(() => {
    if (!w.signedIn) return;
    let live = true;
    run<{ drafts: SavedDraft[] }>('board-drafts').then((r) => { if (live) setSaved(r.drafts); }).catch(() => { if (live) setSaved([]); });
    return () => { live = false; };
  }, [w.signedIn]);
  const keep = () => void act(async () => {
    const r = await run<{ draft: SavedDraft }>('board-draft-save', { ...f, draftId });
    setDraftId(r.draft.id);
    setSaved((x) => [r.draft, ...(x || []).filter((d) => d.id !== r.draft.id)]);
    return 'Draft saved. Only you can see it until you post it.';
  });
  const reopen = (d: SavedDraft) => { setF({ ...blank, ...d.form }); setDraftId(d.id); setAdvisory(null); };
  const drop = (d: SavedDraft) => void act(async () => {
    await run('board-draft-delete', { draftId: d.id });
    setSaved((x) => (x || []).filter((y) => y.id !== d.id));
    if (draftId === d.id) { setDraftId(null); setF(from(null)); setAdvisory(null); return 'Draft deleted, and the form is clear.'; }
    return 'Draft deleted.';
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } } | string) => { setF((x) => ({ ...x, [k]: typeof e === 'string' ? e : e.target.value })); if (k === 'title') setTwin(false); };
  const begin = (d: Draft) => { setF((x) => ({ ...from(d), due: x.due, seenBy: x.seenBy, invite: x.invite, pick: x.pick })); setAdvisory(d.advisory || null); };
  const lines = (v: string) => v.split('\n').map((x) => x.trim()).filter(Boolean);
  const send = (e: FormEvent) => {
    e.preventDefault();
    void act(async () => {
      try {
        let made = '';
        await keepAll(files, async (mediaIds) => { made = (await run('board-create', { ...f, due: f.due || null, tz: zone(), links: lines(f.links), steps: lines(f.steps), advisory, mediaIds, confirmDuplicate: twin })).commission.id; });
        if (draftId) { await run('board-draft-delete', { draftId }).catch(() => null); setSaved((x) => (x || []).filter((d) => d.id !== draftId)); setDraftId(null); }
        open(made);
      } catch (x) { if ((x as { code?: string }).code === 'duplicate') setTwin(true); throw x; }
      return f.seenBy === 'invited' ? 'Posted. Only the people you invited can see it.' : 'Pinned to the board. You will be told when someone picks it up.';
    });
  };
  const load = async () => {
    setFound('Asking GitHub');
    try { const r = await run<{ items: Advisory[] }>('github-advisories', {}, 'repos'); const list = r.items; setFound(list.length ? list.slice(0, 8) : 'GitHub sent no advisories.'); }
    catch { setFound('GitHub could not be reached. Try again in a minute.'); }
  };
  if (!w.signedIn) return <Panel title="Post a commission"><p className={css.blank}>Sign in to post a commission.</p></Panel>;
  return (
    <div className={css.desk}>
      <Panel title="Post a commission" className={css.paper}>
        <form className={css.form} aria-label="Post a commission" onSubmit={send}>
          <Field label="What do you need?" wide><input value={f.title} onChange={set('title')} required minLength={4} maxLength={120} placeholder="A poster for the spring fair" /></Field>
          <Field label="Describe the work" wide><textarea value={f.brief} onChange={set('brief')} required minLength={12} maxLength={6000} rows={7} placeholder="What it is for, what good looks like, and anything they should know first." /></Field>
          <div className={css.three}>
            <Field label="Kind of work"><Choose options={w.kinds} value={f.kind} onChange={set('kind')} /></Field>
            <Field label="Who can do it"><Choose options={w.levels} value={f.level} onChange={set('level')} /></Field>
            <Field label="How long it takes"><Choose options={w.sizes} value={f.size} onChange={set('size')} blank="Not sure" /></Field>
            <Field label="Needed by" hint="optional"><input type="date" min={today()} value={f.due} onChange={set('due')} /></Field>
            <Field label="Who picks it up"><Choose options={{ first: 'First person to claim it', ask: 'I choose from people who ask' }} value={f.pick} onChange={set('pick')} /></Field>
            <Field label="Who can see it"><Choose options={{ members: 'People signed in to Concord', everyone: 'Everyone, signed in or not', invited: 'Only people I invite' }} value={f.seenBy} onChange={set('seenBy')} /></Field>
          </div>
          <Field label={f.seenBy === 'invited' ? 'Who to invite' : 'Invite someone'} hint={f.seenBy === 'invited' ? 'usernames, with commas between' : 'optional, usernames with commas between'} wide><input value={f.invite} onChange={set('invite')} required={f.seenBy === 'invited'} placeholder="@maria, @tom" /></Field>
          <div className={css.two}>
            <Field label="Milestones" hint="optional, one on each line"><textarea value={f.steps} onChange={set('steps')} rows={4} placeholder={'Two rough ideas\nFinal files'} /></Field>
            <Field label="Links" hint="optional, one on each line"><textarea value={f.links} onChange={set('links')} rows={4} placeholder="https://" /></Field>
          </div>
          <Files files={files} onPick={setFiles} />
          {files.length > 0 && <p className={css.note}>Only the person who does the work can open your files.</p>}
          {advisory && <p className={css.note}>About advisory <a href={advisory.url} target="_blank" rel="noopener noreferrer">{advisory.id}</a>, published {day(advisory.publishedAt)}. <button type="button" className={css.link} onClick={() => setAdvisory(null)}>Leave it off</button></p>}
          <div className={css.row}><button type="submit" className={css.main} disabled={busy}>{busy ? 'Posting' : twin ? 'Post it anyway' : 'Post it'}</button><button type="button" className={css.btn} disabled={busy || (!f.title.trim() && !f.brief.trim())} onClick={keep}>{draftId ? 'Save draft again' : 'Save as draft'}</button><span className={css.note}>Rewards are not open yet, so nothing is paid through Concord.</span></div>
        </form>
      </Panel>
      <div className={css.stack}>
        {saved && saved.length > 0 && (
          <Panel title="Your drafts">
            <ul className={css.lines}>{saved.map((d) => (
              <li key={d.id}><div><b>{d.form.title || 'Untitled draft'}</b><small>Saved {day(d.savedAt)}</small></div>
                <span><button type="button" className={css.link} aria-label={`Open the draft ${d.form.title || 'Untitled draft'}`} onClick={() => reopen(d)}>Open</button>{' '}
                <button type="button" className={css.link} aria-label={`Delete the draft ${d.form.title || 'Untitled draft'}`} onClick={() => drop(d)}>Delete</button></span></li>
            ))}</ul>
          </Panel>
        )}
        <Panel title="Start from"><ul className={css.starts}>{STARTS.map((s) => <li key={s.name}><button type="button" onClick={() => begin(s)}>{s.name}</button></li>)}</ul></Panel>
        <Panel title="Security advisories" aside={<button type="button" className={css.btn} disabled={found === 'Asking GitHub'} onClick={load}>{Array.isArray(found) ? 'Check again' : 'See the latest'}</button>}>
          {Array.isArray(found) ? <ul className={css.lines}>{found.map((a) => <li key={a.ghsa_id}><div><b>{a.summary}</b><small>{a.severity}, published {day(a.published_at)}</small></div><button type="button" className={css.link} aria-label={`Ask for a fix for ${a.summary}`} onClick={() => begin({ kind: 'security', level: 'expert', title: `Fix ${a.ghsa_id} in `, brief: `${a.summary}\n\nWhere it affects us:\nHow to check it is fixed:`, steps: ['Say where we are affected', 'The fix, with a test'], advisory: { id: a.ghsa_id, url: a.html_url, publishedAt: a.published_at } })}>Ask for a fix</button></li>)}</ul>
            : <p className={css.pad} role={found ? 'status' : undefined}>{found || 'Weak spots in shared code, published by GitHub. Pick one that affects you and ask for a fix.'}</p>}
        </Panel>
      </div>
    </div>
  );
}
