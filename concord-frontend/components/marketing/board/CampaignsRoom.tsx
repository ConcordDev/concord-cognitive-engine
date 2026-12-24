'use client';

/** The wall: the next two weeks along the top, every campaign in its stage, one open beside them. */
import { useState } from 'react';
import CampaignSheet from './CampaignSheet';
import { Card, Field, clock, day, many, piecesOf, plusDays, run, today, type Act, type BoardData, type Campaign, type RoomProps } from './kit';
import css from './board.module.css';

export function NewCampaign({ w, act, busy, onDone }: { w: BoardData; act: Act; busy: boolean; onDone: (id: string | null) => void }) {
  const [f, setF] = useState({ name: '', goal: '', audienceGroupId: '' });
  return (
    <form className={css.pad} aria-label="New campaign" onSubmit={async (e) => { e.preventDefault(); let id = ''; if (await act(async () => { id = (await run<{ campaign: Campaign }>('board-campaign-create', f)).campaign.id; return 'Campaign started. Add its first piece.'; })) onDone(id); }}>
      <Field label="Name"><input required maxLength={120} value={f.name} placeholder="Spring open house" onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="What it is for"><textarea required rows={2} maxLength={300} value={f.goal} placeholder="Get the neighbours to come and see the workshop" onChange={(e) => setF({ ...f, goal: e.target.value })} /></Field>
      {w.audienceGroups.length > 0 && <Field label="Audience"><select value={f.audienceGroupId} onChange={(e) => setF({ ...f, audienceGroupId: e.target.value })}><option value="">Not set</option>{w.audienceGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
      <div className={css.row}><button className={css.main} disabled={busy}>Start campaign</button>{w.campaigns.length > 0 && <button type="button" className={css.link} onClick={() => onDone(null)}>Cancel</button>}</div>
    </form>
  );
}

function Fortnight({ w, go }: Pick<RoomProps, 'w' | 'go'>) {
  const now = today();
  const pieces = piecesOf(w).filter((p) => p.date);
  const late = pieces.filter((p) => !p.out && (p.date as string) < now);
  const days = Array.from({ length: 14 }, (_, i) => plusDays(now, i));
  return (
    <Card title="Next two weeks" aside={late.length > 0 && <button type="button" className={css.link} onClick={() => go('campaigns', late[0].campaignId)}>{many(late.length, 'piece')} past the date</button>}>
      <ol className={css.days}>{days.map((d) => { const mine = pieces.filter((p) => (p.out?.date || p.date) === d).sort((a, b) => String(a.time).localeCompare(String(b.time))); return (
        <li key={d} data-today={d === now || undefined} data-empty={!mine.length || undefined}><p><span>{day(d, { weekday: 'short' })}</span> <b>{day(d, { day: 'numeric' })}</b></p>
          {mine.map((p) => <button key={p.id} type="button" data-ok={p.approved || undefined} data-out={Boolean(p.out) || undefined} aria-label={`${p.campaignName}, ${p.channelName}${p.time ? `, ${clock(p.time)}` : ''}${p.out ? ', out' : p.approved ? '' : ', not approved yet'}`} onClick={() => go('campaigns', p.campaignId)}><b>{p.campaignName}</b><small>{p.channelName}</small></button>)}</li>
      ); })}</ol>
    </Card>
  );
}

export default function CampaignsRoom(props: RoomProps) {
  const { w, act, busy, go, open } = props;
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState('');
  if (!w.campaigns.length) return <div className={css.first}><Card title="Start your first campaign"><p className={css.lead}>A campaign is one thing you want people to know, and the posts, emails and posters that say it.</p><NewCampaign w={w} act={act} busy={busy} onDone={(id) => id && go('campaigns', id)} /></Card></div>;
  const words = find.trim().toLowerCase();
  const seen = w.campaigns.filter((c) => !words || [c.name, c.goal, c.audienceName, ...c.pieces.flatMap((p) => [p.channelName, p.title, p.body])].join(' ').toLowerCase().includes(words));
  const chosen = w.campaigns.find((c) => c.id === open);
  const shown = chosen || (w.nextStep && w.campaigns.find((c) => c.id === w.nextStep?.campaignId)) || w.campaigns[w.campaigns.length - 1];
  return (
    <div className={css.desk} data-open={Boolean(chosen) || undefined}>
      <div className={css.wall}>
        <Fortnight w={w} go={go} />
        <div className={css.tools}><input type="search" aria-label="Find a campaign" placeholder="Find a campaign or words in it" value={find} onChange={(e) => setFind(e.target.value)} /><button type="button" className={css.main} aria-expanded={adding} onClick={() => setAdding(!adding)}>New campaign</button></div>
        {adding && <Card title="New campaign"><NewCampaign w={w} act={act} busy={busy} onDone={(id) => { setAdding(false); if (id) go('campaigns', id); }} /></Card>}
        {words && !seen.length && <p className={css.said} role="status">Nothing matches “{find}”.</p>}
        <div className={css.lanes}>{w.stages.map((s) => { const mine = seen.filter((c) => c.stage === s.id); return (
          <section key={s.id} aria-label={s.label} data-stage={s.id} data-empty={!mine.length || undefined}><h2>{s.label} <span>{mine.length}</span></h2>
            <ul>{mine.map((c) => { const when = c.pieces.filter((p) => p.date && !p.out).sort((a, b) => String(a.date).localeCompare(String(b.date)))[0]; return (
              <li key={c.id}><button type="button" aria-pressed={shown.id === c.id} onClick={() => go('campaigns', c.id)}><strong>{c.name}</strong><span>{c.goal}</span>
                <small>{c.pieces.length ? [...new Set(c.pieces.map((p) => p.channelName))].join(', ') : 'Nothing written yet'}</small>{when && <small>{day(when.date)}{when.time && `, ${clock(when.time)}`}</small>}</button></li>
            ); })}</ul></section>
        ); })}</div>
      </div>
      <CampaignSheet key={shown.id} {...props} c={shown} />
    </div>
  );
}
