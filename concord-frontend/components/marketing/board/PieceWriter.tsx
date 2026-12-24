'use client';

/** Writes one piece, with the proof beside it. */
import { useRef, useState, type FormEvent } from 'react';
import { keepFile } from '@/lib/keep-file';
import { Field, Proof, postText, room, run, today, zone, type Act, type BoardData, type Campaign, type Piece } from './kit';
import css from './board.module.css';

export default function PieceWriter({ w, campaign, piece, act, busy, onDone }: { w: BoardData; campaign: Campaign; piece?: Piece; act: Act; busy: boolean; onDone: () => void }) {
  const [f, setF] = useState({ channel: piece?.channel || 'instagram', title: piece?.title || '', body: piece?.body || '', link: piece?.link || '', date: piece?.date || '', time: piece?.time || '' });
  const [facts, setFacts] = useState('');
  const [asking, setAsking] = useState(false);
  const [drafted, setDrafted] = useState(piece?.drafted || false);
  const file = useRef<HTMLInputElement>(null);
  const [noPicture, setNoPicture] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { const { value } = e.target; setF((was) => ({ ...was, [k]: value })); };
  const channelName = w.channels.find((c) => c.id === f.channel)?.name || '';
  const shown = { ...f, channelName, trackedLink: f.link, picture: noPicture ? null : piece?.picture, approved: false };
  const space = room(shown);
  const changed = piece?.approved && (f.title !== piece.title || f.body !== piece.body || f.link !== piece.link || f.channel !== piece.channel);

  async function save(e: FormEvent) {
    e.preventDefault();
    const picture = file.current?.files?.[0];
    const fields = { campaignId: campaign.id, pieceId: piece?.id, ...f, origin: drafted ? 'generated_draft' : 'human', today: today(), tz: zone(), ...(noPicture ? { mediaId: null } : {}) };
    const ok = await act(async () => {
      let again = false;
      const keep = async (mediaId?: string) => { again = Boolean((await run<{ readAgain?: boolean }>('board-piece-save', { ...fields, ...(mediaId ? { mediaId } : {}) })).readAgain); };
      if (picture) await keepFile(picture, f.title || campaign.name, keep, 'marketing'); else await keep();
      return again ? 'Saved. The words changed, so this campaign is back in review.' : 'Saved.';
    });
    if (ok) onDone();
  }
  const draft = () => act(async () => { setF({ ...f, body: (await run<{ words: string }>('board-draft', { campaignId: campaign.id, channel: f.channel, facts })).words }); setDrafted(true); setAsking(false); });

  return (
    <form className={css.writer} onSubmit={save} aria-label={piece ? `Change the ${piece.channelName} piece` : `New piece for ${campaign.name}`}>
      <div className={css.two}>
        <Field label="Channel" wide><select value={f.channel} onChange={set('channel')}>{w.channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Date"><input type="date" min={piece?.date && piece.date < today() ? piece.date : today()} value={f.date} onChange={set('date')} /></Field>
        <Field label="Time"><input type="time" value={f.time} onChange={set('time')} /></Field>
      </div>
      <Field label={f.channel === 'email' ? 'Subject' : 'Heading'}><input value={f.title} maxLength={160} onChange={set('title')} /></Field>
      <Field label="Words"><textarea rows={6} value={f.body} onChange={set('body')} /></Field>
      <div className={css.split}>
        <button type="button" className={css.link} aria-expanded={asking} onClick={() => setAsking(!asking)}>Get a first draft from Concord&apos;s AI</button>
        {space && <span className={css.note} data-over={space.used > space.max || undefined}>{space.used.toLocaleString()} of {space.max.toLocaleString()} characters{space.used > space.max && (f.channel === 'sms' ? ', so it sends as more than one text' : `, too long for ${channelName}`)}</span>}
      </div>
      {asking && <div className={css.ask}><Field label="Facts it should use"><textarea rows={2} value={facts} placeholder="Saturday 14 March, 10 to 4, 12 Mill Lane, free entry" onChange={(e) => setFacts(e.target.value)} /></Field><button type="button" className={css.btn} disabled={busy} onClick={() => void draft()}>{busy ? 'Writing…' : f.body ? 'Write over my words' : 'Write it'}</button></div>}
      {drafted && <p className={css.note}>Drafted by AI. Check every fact before you approve it.</p>}
      <Field label="Link"><input type="url" value={f.link} placeholder="https://" onChange={set('link')} /></Field>
      <div className={css.row}><Field label={piece?.picture ? 'Replace the picture' : 'Picture'}><input ref={file} type="file" accept="image/jpeg,image/png,image/webp,image/gif" /></Field>{piece?.picture && !noPicture && <button type="button" className={css.link} onClick={() => setNoPicture(true)}>Take the picture off</button>}</div>
      {postText(shown) && <Proof p={shown} />}
      {changed && <p className={css.note}>These words were approved. Saving a change sends them back to be read again.</p>}
      <div className={css.row}><button className={css.main} disabled={busy}>Save piece</button><button type="button" className={css.link} onClick={onDone}>Cancel</button></div>
    </form>
  );
}
