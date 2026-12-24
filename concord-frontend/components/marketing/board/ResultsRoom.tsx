'use client';

/** What came back, as typed in from each channel, and tests of one version against another. */
import { useState, type FormEvent } from 'react';
import { Card, Field, Remove, day, many, run, today, type Campaign, type Result, type RoomProps, type Test } from './kit';
import css from './board.module.css';

const COUNTS = [['views', 'Views'], ['saves', 'Saves'], ['clicks', 'Clicks'], ['conversions', 'Sign-ups or sales']] as const;
const n = (v: number | null) => (v == null ? '' : v.toLocaleString());
const isOut = (c: Campaign) => ['scheduled', 'run_recorded'].includes(c.stage) || c.pieces.some((p) => p.out);

export function byChannel(rows: Result[], name: (id: string | null) => string) {
  const seen = new Map<string, { name: string; views: number; clicks: number }>();
  for (const r of rows) if (r.views && r.clicks != null) { const k = name(r.channel); const s = seen.get(k) || { name: k, views: 0, clicks: 0 }; s.views += r.views; s.clicks += r.clicks; seen.set(k, s); }
  return [...seen.values()].map((s) => ({ ...s, rate: (s.clicks / s.views) * 100 })).sort((a, b) => b.rate - a.rate);
}

function Record({ w, act, busy, open }: RoomProps) {
  const start = w.campaigns.find((c) => c.id === open) || w.campaigns.find(isOut) || w.campaigns[0];
  const [f, setF] = useState<{ [k: string]: string }>({ campaignId: start?.id || '', pieceId: '', date: today(), source: 'manual_import', sourceLabel: '', priorCampaignName: '' });
  const set = (k: string) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value, ...(k === 'campaignId' ? { pieceId: '' } : {}) });
  const c = w.campaigns.find((x) => x.id === f.campaignId) || start;
  if (!c) return <p className={css.lead}>Start a campaign first.</p>;
  async function save(e: FormEvent) { e.preventDefault(); if (await act(async () => { await run('board-results-record', { ...f, campaignId: c?.id, today: today() }); return 'Results recorded.'; })) setF({ ...f, views: '', saves: '', clicks: '', conversions: '' }); }
  return (
    <form className={css.pad} onSubmit={save}>
      <Field label="Campaign"><select value={c.id} onChange={set('campaignId')}>{w.campaigns.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      {!isOut(c) && <Field label="It is not out yet. Which earlier campaign are these from?"><input required maxLength={120} value={f.priorCampaignName} onChange={set('priorCampaignName')} /></Field>}
      {c.pieces.length > 0 && <Field label="Piece"><select value={f.pieceId} onChange={set('pieceId')}><option value="">All of it together</option>{c.pieces.map((p) => <option key={p.id} value={p.id}>{p.channelName}{p.title && `: ${p.title}`}</option>)}</select></Field>}
      <div className={css.two}>{COUNTS.map(([k, label]) => <Field key={k} label={label}><input type="number" min="0" step="1" value={f[k] || ''} onChange={set(k)} /></Field>)}</div>
      <div className={css.two}><Field label="As of"><input type="date" required max={today()} value={f.date} onChange={set('date')} /></Field>
        <Field label="Numbers from"><select value={f.source} onChange={set('source')}><option value="manual_import">The channel itself</option><option value="analytics">My analytics</option><option value="recorded_run">I counted</option><option value="other">Somewhere else</option></select></Field></div>
      {f.source === 'other' && <Field label="Where"><input required maxLength={80} value={f.sourceLabel} onChange={set('sourceLabel')} /></Field>}
      <button className={css.main} disabled={busy}>Record results</button>
    </form>
  );
}

function TestCard({ t, act, busy }: { t: Test } & Pick<RoomProps, 'act' | 'busy'>) {
  const [f, setF] = useState({ variant: 'a', visitors: '', conversions: '' });
  const sides = [['a', t.variantA], ['b', t.variantB]] as const;
  const top = Math.max(t.variantA.conversionRate, t.variantB.conversionRate, 0.01);
  const won = t.winner && (t.winner === 'a' ? t.variantA : t.variantB).label;
  return (
    <li className={css.test}>
      <div className={css.split}><h3>{t.name}</h3><Remove what={t.name} busy={busy} onYes={() => void act(async () => { await run('abtest-delete', { id: t.id }); return 'Test removed.'; })} /></div>
      {sides.map(([k, v]) => <div key={k} className={css.bar}><span>{v.label}</span><i style={{ '--w': `${(v.conversionRate / top) * 100}%` } as React.CSSProperties} data-best={(t.verdict === 'significant' && t.winner === k) || undefined} /><b>{v.visitors ? `${v.conversionRate}%` : 'No numbers'}</b><small>{v.conversions.toLocaleString()} of {v.visitors.toLocaleString()}</small></div>)}
      <p className={css.note}>{t.verdict === 'significant' ? `${won} did better. A gap this size would rarely happen by chance.` : t.variantA.visitors && t.variantB.visitors ? 'Too close to call. More people need to see both.' : 'Add numbers for both versions to compare them.'}</p>
      <form className={css.outForm} onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await run('abtest-record', { id: t.id, variant: f.variant, visitors: Number(f.visitors), conversions: Number(f.conversions) }); return 'Added.'; })) setF({ ...f, visitors: '', conversions: '' }); }}>
        <Field label="Version"><select value={f.variant} onChange={(e) => setF({ ...f, variant: e.target.value })}>{sides.map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="Saw it"><input type="number" required min="1" value={f.visitors} onChange={(e) => setF({ ...f, visitors: e.target.value })} /></Field>
        <Field label="Acted on it"><input type="number" required min="0" value={f.conversions} onChange={(e) => setF({ ...f, conversions: e.target.value })} /></Field>
        <button className={css.btn} disabled={busy}>Add numbers</button>
      </form>
    </li>
  );
}

export default function ResultsRoom(props: RoomProps) {
  const { w, act, busy } = props;
  const [t, setT] = useState({ name: '', variantA: '', variantB: '' });
  const rows = w.campaigns.flatMap((c) => c.results.map((r) => ({ ...r, c }))).sort((a, b) => b.date.localeCompare(a.date));
  const channels = byChannel(rows, (id) => w.channels.find((c) => c.id === id)?.name || 'Whole campaign');
  const top = channels[0]?.rate || 1;
  return (
    <div className={css.cols} data-form-first={props.open || undefined}>
      <div className={css.stack}>
        {channels.length > 0 && <Card title="People who clicked, by channel"><div className={css.pad}>{channels.map((c) => <div key={c.name} className={css.bar}><span>{c.name}</span><i style={{ '--w': `${(c.rate / top) * 100}%` } as React.CSSProperties} /><b>{c.rate.toFixed(1)}%</b><small>{c.clicks.toLocaleString()} of {c.views.toLocaleString()} views</small></div>)}</div></Card>}
        <Card title="Results" aside={rows.length > 0 && <span className={css.note}>{many(rows.length, 'record')}</span>}>
          {rows.length ? <div className={css.scroll}><table><thead><tr><th>Campaign</th><th>As of</th>{COUNTS.map(([k, l]) => <th key={k} data-n>{l}</th>)}<th data-n>Clicked</th><th>From</th><th><span className={css.sr}>Remove</span></th></tr></thead>
            <tbody>{rows.map((r) => <tr key={r.id}><td><b>{r.priorCampaignName || r.c.name}</b><small>{r.priorCampaignName ? `Earlier campaign, kept with ${r.c.name}` : r.channel ? w.channels.find((c) => c.id === r.channel)?.name : 'Whole campaign'}</small></td><td>{day(r.date)}</td>{COUNTS.map(([k]) => <td key={k} data-n>{n(r[k])}</td>)}<td data-n>{r.rates.clickRatePct == null ? '' : `${r.rates.clickRatePct}%`}</td><td>{r.sourceLabel}</td><td><Remove what={`results from ${day(r.date)}`} busy={busy} onYes={() => void act(async () => { await run('board-results-delete', { campaignId: r.c.id, entryId: r.id }); return 'Results removed.'; })} /></td></tr>)}</tbody></table></div>
            : <p className={css.lead}>Nothing recorded yet. When a campaign is out, copy its numbers from the channel and they are compared here.</p>}
        </Card>
        <Card title="Try two versions"><div className={css.pad}>
          {w.abtests.length > 0 && <ul className={css.tests}>{w.abtests.map((x) => <TestCard key={x.id} t={x} act={act} busy={busy} />)}</ul>}
          <form className={css.outForm} onSubmit={async (e) => { e.preventDefault(); if (await act(async () => { await run('abtest-create', t); return 'Test started.'; })) setT({ name: '', variantA: '', variantB: '' }); }}>
            <Field label="What you are testing"><input required maxLength={120} value={t.name} placeholder="Email subject" onChange={(e) => setT({ ...t, name: e.target.value })} /></Field>
            <Field label="First version"><input required maxLength={80} value={t.variantA} onChange={(e) => setT({ ...t, variantA: e.target.value })} /></Field>
            <Field label="Second version"><input required maxLength={80} value={t.variantB} onChange={(e) => setT({ ...t, variantB: e.target.value })} /></Field>
            <button className={css.btn} disabled={busy}>Start a test</button>
          </form></div></Card>
      </div>
      <Card title="Record results"><Record {...props} /></Card>
    </div>
  );
}
