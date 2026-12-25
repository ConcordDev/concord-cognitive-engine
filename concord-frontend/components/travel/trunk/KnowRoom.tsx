'use client';

import { Card, day, Field, Remove, Slip, type RoomProps } from './kit';
import css from './trunk.module.css';

/** The site a note came from, when what was typed is a web address. */
const site = (s: string) => { try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.hostname : null; } catch { return null; } };
export default function KnowRoom({ b, act, busy }: RoomProps) {
  const { countries, ahead } = b.facts, t = { tripId: b.trip.id }, views = b.role === 'viewer';
  return (
    <div className={css.split}>
      <div className={css.col}>
        {!countries.length && <Card title={b.trip.destination}><p className={css.none}>Put {b.trip.destination} on the map, or add a flight, and its money, language and clock appear here.</p></Card>}
        {countries.map((c) => <Card key={c.code} title={c.name} className={css.country}>
          <dl className={css.facts}>
            <div><dt>Money</dt><dd>{c.money.map((m) => `${m.name}, ${m.symbol || m.code}`).join('; ') || 'Not known'}</dd></div><div><dt>Spoken</dt><dd>{c.languages.join(', ')}</dd></div>
            <div><dt>Drive on the</dt><dd>{c.drives}</dd></div>{c.calling && <div><dt>Call it with</dt><dd>{c.calling}</dd></div>}
            {b.trip.place?.country === c.code && ahead != null && <div><dt>Clock</dt><dd>{ahead === 0 ? 'Same as where you are now' : `${Math.abs(ahead)} h ${ahead > 0 ? 'ahead of' : 'behind'} where you are now`}</dd></div>}
          </dl>
        </Card>)}
        <Card title="Visas, health and safety"><p>Rules depend on your passport and change without notice, so check with the people who set them:</p>
          <ul className={css.links}><li><a href="https://travel.state.gov/content/travel/en/international-travel/International-Travel-Country-Information-Pages.html" target="_blank" rel="noreferrer">US State Department, by country</a></li><li><a href="https://www.gov.uk/foreign-travel-advice" target="_blank" rel="noreferrer">UK foreign travel advice</a></li><li><a href="https://wwwnc.cdc.gov/travel" target="_blank" rel="noreferrer">CDC travel health</a></li></ul>
          <p className={css.note}>Country facts: countries dataset by Mohammed Le Doze, ODbL. Airports: OurAirports.</p></Card>
      </div>
      <Card title="Your notes">
        {!b.notes.length && <p className={css.none}>Door codes, the good bakery, what you found out about visas.</p>}
        <ul className={css.notes}>{b.notes.map((n) => <li key={n.id}><h3>{n.title}</h3><p>{n.body}</p>{(n.source || n.sourceDate) && <p className={css.note}>{n.source && (site(n.source) ? <a href={n.source} target="_blank" rel="noreferrer">{site(n.source)}</a> : n.source)}{n.sourceDate && ` checked ${day(n.sourceDate, { year: 'numeric' })}`}</p>}{!views && <Remove what={n.title} busy={busy} onYes={() => void act('trunk-note-delete', { ...t, id: n.id })} />}</li>)}</ul>
        {!views && <Slip label="Add a note" onSave={(f) => act('trunk-note-save', { ...t, title: f.get('title'), body: f.get('body'), source: f.get('source'), sourceDate: f.get('checked') })}>
          <Field label="Title" wide><input name="title" required maxLength={120} /></Field><Field label="Note" wide><textarea name="body" rows={3} required maxLength={2000} /></Field>
          <Field label="Where you found it"><input name="source" maxLength={300} /></Field><Field label="Day you checked"><input name="checked" type="date" /></Field><button className={css.go} disabled={busy}>Save the note</button>
        </Slip>}
      </Card>
    </div>
  );
}
