'use client';

import { useState } from 'react';
import { MenuCard } from './MenuCard';
import { Card, Field, Fold, Slip, num, type RoomProps } from './kit';
import css from './pass.module.css';

const COMMON = ['USD', 'EUR', 'GBP', 'CAD', 'AUD', 'NZD', 'INR', 'JPY', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'ZAR', 'NGN', 'KES', 'BRL', 'MXN', 'SGD', 'HKD', 'PHP', 'AED'];

export default function PageRoom({ b, act, busy, money, open }: RoomProps) {
  const s = b.settings; const [copied, setCopied] = useState(false); const [sure, setSure] = useState(false);
  const link = s.pageId && typeof window !== 'undefined' ? `${window.location.origin}/lenses/restaurant?at=${s.pageId}` : '';
  const publish = (on: boolean) => { setSure(false); void act('pass-settings-save', { published: on }, on ? 'Your page is open to everyone with the link.' : 'Your page is closed.'); };
  const download = async (format: string) => {
    const r = await act('pass-export', { format }, 'Downloaded.');
    if (typeof r?.content !== 'string') return;
    const url = URL.createObjectURL(new Blob([r.content], { type: format === 'csv' ? 'text/csv' : 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: String(r.filename || 'restaurant') }).click(); URL.revokeObjectURL(url);
  };
  const bringIn = async (f: FormData) => {
    let rows: unknown;
    const text = String(f.get('rows') || '').trim();
    try { rows = text.startsWith('[') ? JSON.parse(text) : csvRows(text); } catch { rows = null; }
    const r = await act('pass-import', { kind: f.get('kind'), rows });
    if (r) setIn(`${r.imported} added, ${r.deduped} already here, ${(r.rejected as unknown[]).length} not used${(r.rejected as { row: number; reason: string }[]).slice(0, 3).map((x) => `. Row ${x.row}: ${x.reason}`).join('')}`);
    return r;
  };
  const [came, setIn] = useState('');
  return (
    <div className={css.split}>
      <div className={css.col}>
        <Card title="What guests see" aside={<span className={css.note}>{s.published ? 'Open to guests' : 'Only you can see this'}</span>}>
          <MenuCard name={s.name || 'Your restaurant'} cuisine={s.cuisine} hours={s.hours} address={s.address} dishes={b.dishes} money={money} average={b.reviewsSummary.average} count={b.reviewsSummary.count} />
          <div className={css.row}>
            {!s.published && !sure && <button type="button" className={css.go} disabled={busy || !s.name} onClick={() => setSure(true)}>Publish page</button>}
            {sure && <><span>Anyone with the link will see this menu and can ask for a table.</span><button type="button" className={css.go} disabled={busy} onClick={() => publish(true)}>Yes, publish</button><button type="button" className={css.link} onClick={() => setSure(false)}>Not yet</button></>}
            {s.published && <><button type="button" className={css.go} onClick={() => { void navigator.clipboard?.writeText(link).then(() => setCopied(true)); }}>{copied ? 'Link copied' : 'Copy the link'}</button><a className={css.quiet} href={link} target="_blank" rel="noreferrer">Open it</a><button type="button" className={css.link} disabled={busy} onClick={() => publish(false)}>Close the page</button></>}
            {!s.name && <span className={css.note}>Name your restaurant first.</span>}
          </div>
        </Card>
        <Card title="Reviews" aside={<span className={css.note}>{b.reviewsSummary.average == null ? 'None from guests yet' : `${b.reviewsSummary.average} of 5 from ${b.reviewsSummary.count}`}</span>}>
          {!b.reviews.length && <p className={css.none}>Guests who booked on your page can leave one after their visit.</p>}
          <ul className={css.cards}>{b.reviews.map((r) => (
            <li key={r.id} data-lit={open === r.id || undefined}><p className={css.when}><b>{r.rating} of 5</b><span>{r.guest}</span></p><p>{r.text}</p>{!r.byGuest && <p className={css.note}>{r.verifiedVisitBasis}</p>}
              {r.reply ? <blockquote>{r.reply.text}</blockquote> : <Slip label={`Reply to ${r.guest}`} onSave={(f) => act('pass-review-reply', { reviewId: r.id, text: f.get('reply') }, 'Your reply is on the page.')}><Field label="Your reply" wide><textarea name="reply" rows={2} required /></Field><button className={css.go} disabled={busy}>Post reply</button></Slip>}</li>
          ))}</ul>
        </Card>
      </div>
      <div className={css.col}>
        <Card title="About the restaurant">
          <form key={`${s.name}${s.currency}`} className={css.slip} aria-label="About the restaurant" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void act('pass-settings-save', { name: f.get('name'), cuisine: f.get('cuisine'), hours: f.get('hours'), address: f.get('address'), currency: f.get('currency'), targetFoodCostPct: num(f.get('target')) ?? undefined, turnMinutes: num(f.get('turn')) ?? undefined }, 'Saved.'); }}>
            <Field label="Name" wide><input name="name" defaultValue={s.name} /></Field>
            <Field label="Cooking"><input name="cuisine" defaultValue={s.cuisine} placeholder="Seasonal American" /></Field>
            <Field label="Hours"><input name="hours" defaultValue={s.hours} placeholder="Tue to Sat, 5 to 10 pm" /></Field>
            <Field label="Address" wide><input name="address" defaultValue={s.address} /></Field>
            <Field label="Currency"><select name="currency" defaultValue={s.currency || ''}><option value="">Not set</option>{[...new Set([...(s.currency ? [s.currency] : []), ...COMMON])].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Food cost to aim for, %"><input name="target" type="number" min={1} max={99} defaultValue={s.targetFoodCostPct} /></Field>
            <Field label="Hold a table for, min"><input name="turn" type="number" min={15} max={480} step={5} defaultValue={s.turnMinutes ?? 120} /></Field>
            <button className={css.go} disabled={busy}>Save</button>
          </form>
        </Card>
        <Card title="Your records">
          <div className={css.row}><button type="button" className={css.quiet} disabled={busy} onClick={() => download('json')}>Download everything</button><button type="button" className={css.quiet} disabled={busy} onClick={() => download('csv')}>Download menu costs</button><button type="button" className={css.quiet} disabled={busy} onClick={() => act('pass-legacy-import')}>Bring in older Food records</button></div>
          <Fold title="Paste in a list"><Slip label="Paste in a list" onSave={bringIn}><Field label="It is a list of"><select name="kind"><option value="bookings">Bookings</option><option value="dishes">Dishes</option><option value="stock">Stock</option></select></Field><Field label="Rows, first line names the columns" wide><textarea name="rows" rows={5} required placeholder={'guest,partySize,date,time\nAna,2,2027-01-08,19:00'} /></Field><button className={css.go} disabled={busy}>Bring it in</button></Slip></Fold>
          {came && <p role="status">{came}</p>}
        </Card>
      </div>
    </div>
  );
}

/** Spreadsheet text, with commas allowed inside quoted cells. */
export function csvRows(text: string): Record<string, string>[] {
  const cells = (l: string) => [...l.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] != null ? m[1].replace(/""/g, '"') : m[2]).trim());
  const [head, ...rest] = text.split(/\r?\n/).filter((l) => l.trim()); const keys = cells(head || '');
  return rest.map((l) => Object.fromEntries(cells(l).map((v, i) => [keys[i], v])));
}
