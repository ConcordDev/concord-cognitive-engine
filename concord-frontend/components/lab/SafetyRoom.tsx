'use client';
/** Hazard data for a compound: PubChem's own GHS record with the time it was read, or nothing. */
import { useState } from 'react';
import css from './bench.module.css';
import { chipAmber, chipBad } from './bench-shared';
import { Pictogram } from './Pictogram';
import { when, type BenchState, type Hazards } from './useBench';

/** What each GHS sign warns of (UN Globally Harmonized System, Annex 1). A key to read, not a claim about any compound. */
const SIGNS = [
  ['GHS01', 'Explosive', 'Can explode from heat, shock or friction'], ['GHS02', 'Flammable', 'Catches fire easily, or in air'], ['GHS03', 'Oxidiser', 'Makes other things burn harder'],
  ['GHS04', 'Gas under pressure', 'Can burst when heated, or freeze skin'], ['GHS05', 'Corrosive', 'Burns skin and eyes, eats metal'], ['GHS06', 'Toxic', 'Can kill or poison in small amounts'],
  ['GHS07', 'Harmful or irritant', 'Irritates, causes allergy or drowsiness'], ['GHS08', 'Health hazard', 'Can cause cancer, organ damage or breathing allergy'], ['GHS09', 'Environment', 'Poisons water life'],
] as const;

export function HazardFacts({ h }: { h: Hazards }) {
  if (!h.found) return <><p className="mt-1">PubChem has no compound by that name, so no hazard is shown. Try its chemical name, or use the supplier&apos;s safety data sheet.</p><p className={`${css.small} mt-2`}>Checked {when(h.retrievedAt)}</p></>;
  return (
    <>
      {h.signalWord && <p className="mt-2"><span className={chipBad} style={{ fontSize: 14 }}>{h.signalWord}</span></p>}
      {h.classified === false && <p className="mt-2">PubChem lists no GHS hazard record for this compound. That does not mean it is safe.</p>}
      {!!h.pictograms.length && <div className="mt-3 flex flex-wrap gap-3">{h.pictograms.map((p) => <Pictogram key={p.code} {...p} />)}</div>}
      {!!h.hazardStatements.length && <ul className={`${css.lines} mt-2`}>{h.hazardStatements.map((s) => <li key={s}>{s}</li>)}</ul>}
      {!!h.precautions?.length && <details className="mt-2"><summary className={css.link}>Precaution codes</summary>{h.precautions.map((p) => <p key={p} className={`${css.num} ${css.small}`}>{p}</p>)}</details>}
      <p className={`${css.small} mt-3`}>PubChem GHS record{h.sources?.length ? `, filed by ${h.sources.join(', ')}` : ''}. Read {when(h.retrievedAt)}. {h.url && <a className="underline" href={h.url} target="_blank" rel="noreferrer">Open the record</a>}</p>
    </>
  );
}

export function SafetyRoom({ bench }: { bench: BenchState }) {
  const { items, act, busy } = bench;
  const [name, setName] = useState('');
  const [found, setFound] = useState<Hazards | null>(null);
  const known = items.filter((i) => i.safety?.found);
  const look = async (compound: string, itemId?: string) => { setFound(null); const r = await act('safety-lookup', { name: compound, itemId }); if (r) setFound(r as Hazards); };
  return (
    <div className={css.half}>
      <section className={css.card} aria-label="Look up a compound">
        <h2>Hazards</h2>
        <p className={`${css.muted} mt-1`}>From PubChem only. Nothing is guessed from a name. Not for safety decisions: check the supplier&apos;s safety data sheet and your lab&apos;s rules.</p>
        <form className="mt-3 grid gap-2.5" onSubmit={(e) => { e.preventDefault(); void look(name.trim()); }}>
          <label className={css.label}>Compound<input className={css.field} required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} placeholder="sodium hydroxide" /></label>
          <button className={css.act} disabled={busy || !name.trim()}>{busy ? 'Looking it up' : 'Look it up'}</button>
        </form>
        {!!items.length && <><h3 className="mt-5">Your stock</h3><ul className={`${css.list} mt-1`}>{items.slice(0, 30).map((i) => <li key={i.id}><button className={css.row} disabled={busy} onClick={() => { setName(i.name); void look(i.name, i.id); }}>{i.name}<small>{i.safety?.found ? [i.safety.signalWord || (i.safety.classified === false ? 'No hazard record' : ''), `read ${when(i.safety.retrievedAt)}`].filter(Boolean).join(', ') : 'Not looked up'}</small></button></li>)}</ul></>}
      </section>
      <div className={css.stack}>
        {busy && !found && <section className={css.card} role="status"><h2>Reading PubChem</h2><div className={`${css.bone} mt-3`} style={{ height: 90 }} /></section>}
        {found && <section className={css.card} role="status" aria-label={`Hazards of ${found.compound}`}><h2>{found.compound}</h2><HazardFacts h={found} /></section>}
        {!!known.length && <section className={css.card} aria-label="Hazards in your stock"><h2>In your stock</h2>
          <table className={`${css.sheet} mt-2`}><thead><tr><th>Name</th><th>Signal word</th><th>Signs</th><th className={css.hide}>Read</th></tr></thead><tbody>{known.map((i) => <tr key={i.id}><td><button className="text-left font-semibold underline" onClick={() => setFound(i.safety!)}>{i.name}</button></td><td>{i.safety!.signalWord || (i.safety!.classified === false ? 'No record' : '')}</td><td>{i.safety!.pictograms.map((p) => p.name).join(', ')}</td><td className={`${css.small} ${css.hide}`}>{when(i.safety!.retrievedAt)}</td></tr>)}</tbody></table></section>}
        <section className={css.card} aria-label="What the signs mean"><h2>What the signs mean</h2>
          <ul className="mt-4 grid gap-x-6 gap-y-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 250px), 1fr))' }}>{SIGNS.map(([code, name, what]) => <li key={code} className="flex items-center gap-3"><Pictogram code={code} name={name} size={58} bare /><span><b className="block text-[15px]">{name}</b><span className={css.small}>{what}</span></span></li>)}</ul></section>
        <section className={css.card} aria-label="Reading a label"><h2>Reading a label</h2>
          <div className="mt-3 grid gap-x-8 gap-y-4 md:grid-cols-2">
            <dl className={css.facts} style={{ margin: 0 }}><dt><span className={chipBad}>Danger</span></dt><dd>The more severe hazards</dd><dt><span className={chipAmber}>Warning</span></dt><dd>The less severe ones</dd><dt className={css.num}>P codes</dt><dd>How to prevent, respond, store and dispose</dd></dl>
            <dl className={css.facts} style={{ margin: 0 }}><dt className={css.num}>H200 to H290</dt><dd>Physical: explodes, burns, corrodes metal</dd><dt className={css.num}>H300 to H373</dt><dd>Health: toxic, burns skin, damages organs</dd><dt className={css.num}>H400 to H420</dt><dd>Environment: water life, ozone layer</dd></dl>
          </div></section>
      </div>
    </div>
  );
}
