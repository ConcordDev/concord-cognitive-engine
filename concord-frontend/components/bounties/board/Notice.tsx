'use client';

/** One commission, opened up: the notice, the work, the questions and whatever the person can do next. */
import { useState, type FormEvent, type ReactNode } from 'react';
import AppLink from 'next/link';
import { Choose, Field, FileList, Files, Link, STATUS, Sure, Talk, day, dueText, keepAll, live, many, moment, run, today, zone, type Act, type BoardData, type Commission, type Draft, type Work } from './kit';
import { WorkThread } from '@/components/threads/WorkThread';
import Disagreement from './Disagreement';
import css from './board.module.css';

const REPORTS = { spam: 'It is an advert or a scam', harassment: 'It targets someone', hate_speech: 'It is hateful', violence: 'It is violent or dangerous', sexual_content: 'It is sexual', other: 'Something else' };
const WORK: Record<Work['status'], string> = { waiting: 'Waiting for an answer', changes: 'Changes asked for', accepted: 'Accepted', replaced: 'Replaced by a newer version', withdrawn: 'Withdrawn' };
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className={css.part} aria-label={title}><h3>{title}</h3>{children}</section>;

function HandIn({ c, act, busy }: { c: Commission; act: Act; busy: boolean }) {
  const [f, setF] = useState({ summary: '', link: '', commit: '' });
  const [files, setFiles] = useState<File[]>([]);
  const code = ['code', 'bug', 'security'].includes(c.kind);
  const send = (e: FormEvent) => { e.preventDefault(); void act(async () => { await keepAll(files, (mediaIds) => run('board-submit', { id: c.id, ...f, mediaIds })); setF({ summary: '', link: '', commit: '' }); setFiles([]); return `Handed in. ${c.poster} has been told.`; }); };
  return (
    <form className={css.form} aria-label="Hand in work" onSubmit={send}>
      <Field label="What you did" wide><textarea rows={3} required minLength={8} maxLength={2000} value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
      <div className={code ? css.two : undefined}><Field label="Link" hint="optional" wide={!code}><input type="url" placeholder="https://" value={f.link} onChange={(e) => setF({ ...f, link: e.target.value })} /></Field>{code && <Field label="Commit" hint="optional"><input value={f.commit} pattern="[a-fA-F0-9]{7,64}" title="7 to 64 letters a to f and numbers" onChange={(e) => setF({ ...f, commit: e.target.value })} /></Field>}</div>
      <Files files={files} onPick={setFiles} />
      <button type="submit" className={css.main} disabled={busy}>{busy ? 'Handing in' : c.work.length ? `Hand in version ${c.work.length + 1}` : 'Hand it in'}</button>
    </form>
  );
}
function Answer({ c, work, act, busy }: { c: Commission; work: Work; act: Act; busy: boolean }) {
  const [words, setWords] = useState('');
  const send = (decision: string) => act(async () => { await run('board-review', { id: c.id, workId: work.id, decision, words }); setWords(''); return decision === 'accept' ? `Finished. ${c.worker} has been told.` : `${c.worker} knows what to change.`; });
  return (
    <form className={css.form} aria-label="Answer the work" onSubmit={(e) => { e.preventDefault(); void send('accept'); }}>
      <Field label="Your answer" hint="a thank-you, or what to change" wide><textarea rows={2} maxLength={2000} value={words} onChange={(e) => setWords(e.target.value)} /></Field>
      <div className={css.row}><button type="submit" className={css.main} disabled={busy}>Accept and finish</button><button type="button" className={css.btn} disabled={busy || words.trim().length < 4} onClick={() => void send('changes')}>Ask for changes</button></div>
    </form>
  );
}
function Change({ c, w, act, busy, done }: { c: Commission; w: BoardData; act: Act; busy: boolean; done: () => void }) {
  const [f, setF] = useState({ title: c.title, brief: c.brief, kind: c.kind, level: c.level, size: c.size || '', due: c.due || '', links: c.links.join('\n'), seenBy: c.seenBy, pick: c.pick });
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));
  const taken = Boolean(c.worker);
  const send = (e: FormEvent) => { e.preventDefault(); void act(async () => { await run('board-update', { id: c.id, ...(taken ? {} : { ...f, links: f.links.split('\n').map((x) => x.trim()).filter(Boolean) }), due: f.due || null, tz: zone() }); return 'Saved.'; }).then((good) => good && done()); };
  return (
    <form className={css.form} aria-label="Change this commission" onSubmit={send}>
      {!taken && <><Field label="What do you need?" wide><input required minLength={4} maxLength={120} value={f.title} onChange={(e) => set('title')(e.target.value)} /></Field><Field label="Describe the work" wide><textarea rows={6} required minLength={12} value={f.brief} onChange={(e) => set('brief')(e.target.value)} /></Field>
        <div className={css.two}><Field label="Kind of work"><Choose options={w.kinds} value={f.kind} onChange={set('kind')} /></Field><Field label="Who can do it"><Choose options={w.levels} value={f.level} onChange={set('level')} /></Field><Field label="How long it takes"><Choose options={w.sizes} value={f.size} onChange={set('size')} blank="Not sure" /></Field><Field label="Who picks it up"><Choose options={{ first: 'First person to claim it', ask: 'I choose from people who ask' }} value={f.pick} onChange={set('pick')} /></Field><Field label="Who can see it"><Choose options={{ members: 'People signed in to Concord', everyone: 'Everyone, signed in or not', invited: 'Only people I invite' }} value={f.seenBy} onChange={set('seenBy')} /></Field><Field label="Links" hint="one on each line"><textarea rows={2} value={f.links} onChange={(e) => set('links')(e.target.value)} /></Field></div></>}
      <Field label="Needed by" hint={taken ? 'they will be told if it moves' : 'optional'}><input type="date" min={c.due && c.due < today() ? undefined : today()} value={f.due} onChange={(e) => set('due')(e.target.value)} /></Field>
      <div className={css.row}><button type="submit" className={css.main} disabled={busy}>Save</button><button type="button" className={css.link} onClick={done}>Never mind</button></div>
    </form>
  );
}

export default function Notice({ c, w, act, busy, close, post }: { c: Commission; w: BoardData; act: Act; busy: boolean; close: () => void; post: (d: Draft) => void }) {
  const [note, setNote] = useState('');
  const [step, setStep] = useState('');
  const [guest, setGuest] = useState('');
  const [bad, setBad] = useState({ category: 'spam', reason: '' });
  const [pane, setPane] = useState<'' | 'change' | 'report' | 'dispute'>('');
  const [why, setWhy] = useState('');
  const poster = c.role === 'poster', worker = c.role === 'worker', on = live(c), id = c.id;
  const send = (action: string, input: Record<string, unknown>, said?: string) => act(async () => { await run(action, { id, ...input }); return said; });
  const flip = (p: typeof pane) => setPane(pane === p ? '' : p);
  const waiting = c.work.find((x) => x.status === 'waiting');
  return (
    <article className={css.notice} data-kind={c.kind} aria-label={c.title}>
      {c.role && <WorkThread on={`bounties.commission:${c.id}`} within="bounties" stamp={`${c.status}${c.due}${c.inCalendar}${c.task?.id}`} onChange={() => void act(async () => '')} />}
      <button type="button" className={css.back} onClick={close}>Back to the list</button>
      <header><span className={css.tab}>{c.kindName}</span><button type="button" className={css.shut} aria-label="Close" onClick={close}>×</button><h2>{c.title}</h2>
        <p>{poster ? 'You' : c.poster} posted this {day(c.createdAt)}. <b data-late={(c.late && on) || undefined}>{dueText(c)}.</b></p></header>
      {c.hidden && <p className={css.warn}>People reported this notice, so only you can see it until a moderator has looked.</p>}
      <dl className={css.facts}><div><dt>Where it is</dt><dd>{STATUS[c.status]}</dd></div><div><dt>Who can do it</dt><dd>{c.levelName}</dd></div><div><dt>How long</dt><dd>{c.sizeName || 'Not said'}</dd></div><div><dt>Seen by</dt><dd>{c.seenBy === 'everyone' ? 'Everyone' : c.seenBy === 'members' ? 'Signed-in members' : 'Invited people'}</dd></div></dl>

      {pane === 'change' ? <Change c={c} w={w} act={act} busy={busy} done={() => setPane('')} /> : <div className={css.words}>{c.brief}</div>}
      {c.links.length > 0 && <ul className={css.links}>{c.links.map((l) => <li key={l}><Link href={l} /></li>)}</ul>}
      {c.advisory && <p className={css.note}>Advisory <a href={c.advisory.url} target="_blank" rel="noopener noreferrer">{c.advisory.id}</a>, published by GitHub {day(c.advisory.publishedAt)}.</p>}
      <FileList files={c.files} onRemove={poster && on ? (f) => void send('board-files', { removeId: f.id }, `${f.name} removed.`) : undefined} />
      {poster && on && pane !== 'change' && <div className={css.row}><button type="button" className={css.link} onClick={() => flip('change')}>{c.worker ? 'Move the date' : 'Change this'}</button><label className={css.link}>Add a file<input className={css.sr} type="file" multiple accept="application/pdf,image/*" onChange={(e) => { const all = [...(e.target.files || [])]; e.target.value = ''; if (all.length) void act(async () => { await keepAll(all, (mediaIds) => run('board-files', { id, mediaIds })); return 'Added. Only the person who does the work can open it.'; }); }} /></label></div>}

      {!c.role && c.status === 'open' && w.signedIn && (c.asked ? <div className={css.row}><b>You asked to do this. {c.poster} has not chosen yet.</b><button type="button" className={css.link} onClick={() => void send('board-unask', {}, 'You took back your offer.')}>Take it back</button></div> : (
        <form className={css.form} aria-label="Pick this up" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await run<{ asked?: boolean }>('board-claim', { id, note }); setNote(''); return r.asked ? `Sent. ${c.poster} will choose.` : 'It is yours. Hand your work in here when it is ready.'; }); }}>
          <Field label={c.pick === 'ask' ? 'How you would do it' : 'A note to the poster'} hint={c.pick === 'ask' ? 'they choose from everyone who asks' : 'optional'} wide><textarea rows={2} maxLength={800} required={c.pick === 'ask'} minLength={c.pick === 'ask' ? 8 : undefined} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
          <button type="submit" className={css.main} disabled={busy}>{c.pick === 'ask' ? 'Ask to do it' : 'Claim it'}</button>
        </form>))}
      {!w.signedIn && c.status === 'open' && <p className={css.note}>Sign in to pick this up or ask a question.</p>}

      {poster && c.status === 'open' && c.pick === 'ask' && <Part title="Who asked">{c.asks.length ? <ul className={css.lines}>{c.asks.map((a) => <li key={a.id}><div><b>{a.name}</b><small>{a.finished ? `Finished ${a.finished} here` : 'First one here'}</small><p>{a.note}</p></div><button type="button" className={css.btn} disabled={busy} onClick={() => void send('board-choose', { askId: a.id }, `${a.name} has it now.`)}>Choose {a.name}</button></li>)}</ul> : <p className={css.note}>Nobody yet. You will be told when someone does.</p>}</Part>}
      {poster && c.status === 'open' && <Part title="Invited"><div className={css.row}>{c.invited.map((n) => <span key={n} className={css.chip}>{n}<button type="button" aria-label={`Take ${n} off the list`} onClick={() => void send('board-uninvite', { name: n })}>×</button></span>)}<form className={css.inline} aria-label="Invite someone" onSubmit={(e) => { e.preventDefault(); void send('board-invite', { invite: guest }, 'Invited. They have been told.').then((good) => good && setGuest('')); }}><input aria-label="Username to invite" placeholder="Username" value={guest} required onChange={(e) => setGuest(e.target.value)} /><button type="submit" className={css.btn} disabled={busy}>Invite</button></form></div></Part>}

      {c.worker && <Part title="Who is doing it"><p><b>{worker ? 'You' : c.worker}</b>{c.claimedAt && `, since ${day(c.claimedAt)}`}. {!worker && (c.workerFinished ? `Finished ${many(c.workerFinished, 'commission')} here.` : 'Their first one here.')}</p>{c.claimNote && <blockquote>{c.claimNote}</blockquote>}{c.thanks && <blockquote><small>{poster ? 'You' : c.poster} said</small> {c.thanks}</blockquote>}</Part>}

      {(c.steps.length > 0 || (poster && on)) && <Part title="Milestones">
        <ul className={css.steps}>{c.steps.map((s) => <li key={s.id} data-status={s.status}><span>{s.title}<small>{{ open: 'Not done yet', ready: poster ? 'Ready for you to check' : 'Waiting for the poster to check', confirmed: 'Confirmed' }[s.status]}</small></span>
          {on && c.worker && worker && s.status !== 'confirmed' && <button type="button" className={css.btn} disabled={busy} onClick={() => void send('board-milestone-set', { milestoneId: s.id, status: s.status === 'open' ? 'ready' : 'open' })}>{s.status === 'open' ? 'It is ready' : 'Not yet'}</button>}
          {on && c.worker && poster && <button type="button" className={css.btn} disabled={busy} onClick={() => void send('board-milestone-set', { milestoneId: s.id, status: s.status === 'confirmed' ? 'open' : 'confirmed' })}>{s.status === 'confirmed' ? 'Undo' : 'Confirm'}</button>}
          {on && poster && s.status !== 'confirmed' && <button type="button" className={css.link} aria-label={`Remove the milestone ${s.title}`} onClick={() => void send('board-milestone-delete', { milestoneId: s.id })}>Remove</button>}</li>)}</ul>
        {poster && on && c.steps.length < 12 && <form className={css.inline} aria-label="Add a milestone" onSubmit={(e) => { e.preventDefault(); void send('board-milestone-add', { title: step }).then((good) => good && setStep('')); }}><input aria-label="New milestone" placeholder="Add a milestone" value={step} required minLength={2} maxLength={160} onChange={(e) => setStep(e.target.value)} /><button type="submit" className={css.btn} disabled={busy}>Add</button></form>}</Part>}

      {(c.work.length > 0 || (worker && on)) && <Part title="The work">
        <ol className={css.work}>{[...c.work].reverse().map((x) => <li key={x.id} data-status={x.status}><p><b>Version {x.version}</b> <small>{x.name}, {moment(x.at)}{x.late && ', after the date'}</small></p><p>{x.summary}</p>{x.link && <p><Link href={x.link} /></p>}{x.commit && <p><code>{x.commit}</code></p>}<FileList files={x.files} /><small>{WORK[x.status]}{x.answer && `: ${x.answer}`}</small></li>)}</ol>
        {poster && waiting && !c.disputed && <Answer c={c} work={waiting} act={act} busy={busy} />}
        {worker && on && !c.disputed && <HandIn c={c} act={act} busy={busy} />}</Part>}
      {!c.role && c.versions > 0 && <p className={css.note}>{many(c.versions, 'version')} handed in. Only the two of them can open the work.</p>}

      {c.role && c.disputes.length > 0 && <Disagreement c={c} w={w} act={act} busy={busy} />}
      {c.role && c.worker && <Part title="Between the two of you"><Talk said={c.notes} busy={busy} label={`Write to ${poster ? c.worker : c.poster}`} empty="Only you two can read this." onSay={(body) => send('board-say', { body, private: true })} onTake={(m) => void send('board-unsay', { messageId: m.id })} /></Part>}
      <Part title="Questions"><Talk said={c.questions} busy={busy} label={poster ? 'Answer for everyone to read' : 'Ask a question'} empty="No questions yet. Everyone who can see this can read them." onSay={w.signedIn && c.status !== 'cancelled' ? (body) => send('board-say', { body }) : undefined} onTake={(m) => void send('board-unsay', { messageId: m.id })} /></Part>

      {c.role && <Part title="Keep it in view"><div className={css.row}>
        {c.task ? <AppLink href="/lenses/projects">{c.task.ref} in Projects</AppLink> : <button type="button" className={css.btn} disabled={busy} onClick={() => void act(async () => { const r = await run<{ task: { ref: string } }>('board-send-to-projects', { id }); return `Added to Projects as ${r.task.ref}. It keeps up with this.`; })}>Add to Projects</button>}
        {c.inCalendar ? <button type="button" className={css.link} onClick={() => void send('board-to-calendar', { remove: true }, 'Taken off your Calendar.')}>On your Calendar, take it off</button> : c.due && on && !c.late && <button type="button" className={css.btn} disabled={busy} onClick={() => void send('board-to-calendar', {}, 'On your Calendar. It moves if the date moves.')}>Add to Calendar</button>}</div></Part>}
      {c.history.length > 1 && <details className={css.part}><summary>What happened</summary><ol className={css.events}>{[...c.history].reverse().map((h, i) => <li key={`${h.at}${i}`}><span>{h.name} {h.text}</span><time dateTime={h.at}>{moment(h.at)}</time></li>)}</ol></details>}

      {pane === 'dispute' && <form className={css.form} aria-label="Open a disagreement" onSubmit={(e) => { e.preventDefault(); void send('board-dispute-open', { reason: why }, 'Opened. The other person has been told.').then((good) => { if (good) { setWhy(''); setPane(''); } }); }}><Field label="What happened" hint="only the two of you can read this" wide><textarea rows={3} required minLength={10} maxLength={2000} value={why} onChange={(e) => setWhy(e.target.value)} /></Field><button type="submit" className={css.main} disabled={busy}>Open it</button></form>}
      {pane === 'report' && <form className={css.form} aria-label="Report this" onSubmit={(e) => { e.preventDefault(); void send('board-report', bad, 'Thank you. A moderator will look.').then((good) => good && setPane('')); }}><Field label="What is wrong"><Choose options={REPORTS} value={bad.category} onChange={(category) => setBad({ ...bad, category })} /></Field><Field label="Tell us more" wide><input required minLength={5} maxLength={1000} value={bad.reason} onChange={(e) => setBad({ ...bad, reason: e.target.value })} /></Field><button type="submit" className={css.main} disabled={busy}>Send the report</button></form>}
      <footer className={css.row}>
        {c.role && c.worker && on && !c.disputed && <button type="button" className={css.link} onClick={() => flip('dispute')}>We disagree about something</button>}
        {worker && on && !c.disputed && <Sure label="Give it back" yes="Yes, give it back" busy={busy} onYes={() => void send('board-release', {}, 'Given back. It is open again.')} />}
        {poster && c.status === 'claimed' && !c.disputed && <Sure label="Take it back" yes="Take it back" why="Why, in words they will read" busy={busy} onYes={(reason) => void send('board-release', { reason }, 'It is open again.')} />}
        {poster && on && !c.disputed && <Sure label="Take it down" yes="Yes, take it down" busy={busy} onYes={() => void send('board-cancel', {}, 'Taken down.')} />}
        {poster && !on && <button type="button" className={css.btn} onClick={() => post({ title: c.title, brief: c.brief, kind: c.kind, level: c.level, size: c.size, links: c.links, steps: c.steps.map((s) => s.title), advisory: c.advisory })}>Post it again</button>}
        {poster && c.status === 'cancelled' && !c.work.length && <Sure label="Delete it" yes="Yes, delete it" busy={busy} onYes={() => { void send('board-delete', {}, 'Deleted.').then((good) => good && close()); }} />}
        {!poster && w.signedIn && <button type="button" className={css.link} onClick={() => flip('report')}>Report this</button>}
      </footer>
    </article>
  );
}
