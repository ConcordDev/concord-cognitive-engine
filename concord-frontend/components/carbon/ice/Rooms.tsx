'use client';
/** Suppliers, factors, credits and the trail: the smaller rooms, all in the same two-pane frame. */
import { useMemo, useState } from 'react';
import { KINDS, SCOPES, ask, csv, day, download, num, readCsv, sum, thisYear, tonnes, words, yearOf, counted, type Activity, type Supplier } from './data';
import type { Act, useIce } from './useIce';
import s from './ice.module.css';

type Store = ReturnType<typeof useIce>;
function useBusy(act: Act) {
  const [busy, setBusy] = useState(false);
  return { busy, run: async (fn: () => Promise<string>) => { setBusy(true); const ok = await act(fn); setBusy(false); return ok; } };
}

/* Suppliers */
export function Suppliers({ ice }: { ice: Store }) {
  const { busy, run } = useBusy(ice.act);
  const [name, setName] = useState(''), [email, setEmail] = useState(''), [spend, setSpend] = useState(''), [open, setOpen] = useState<string | null>(null);
  const linked = (id: string) => sum(ice.activities.filter((a: Activity) => counted(a) && a.supplierId === id && yearOf(a) === thisYear()), (a) => a.co2eTonnes);
  const answered = ice.suppliers.filter((x) => x.reportedCo2eTonnes != null);
  const list = [...ice.suppliers].sort((a, b) => (b.spendUsd ?? 0) - (a.spendUsd ?? 0) || a.name.localeCompare(b.name));
  const importList = async (f: File) => run(async () => {
    const [head = [], ...rows] = readCsv(await f.text()), at = (re: RegExp) => head.findIndex((h) => re.test(h.toLowerCase()));
    const n = at(/name|supplier/), e = at(/mail/), sp = at(/spend/);
    if (n < 0 || e < 0) throw new Error('The first row needs “name” and “email” columns. “spend” is optional.');
    const have = new Set(ice.suppliers.map((x) => x.name.toLowerCase())); let added = 0, skipped = 0;
    for (const r of rows.slice(0, 200)) { if (!r[n] || !r[e] || have.has(r[n].toLowerCase())) { skipped++; continue; } await ask('suppliers-add', { name: r[n], email: r[e], spendUsd: Number((r[sp] ?? '').replace(/[$,]/g, '')) || 0 }); have.add(r[n].toLowerCase()); added++; }
    skipped += Math.max(0, rows.length - 200);
    return `${added} added.${skipped ? ` ${skipped} skipped: missing a name or email, already here, or past 200.` : ''}`;
  });
  return (
    <div className={s.split}>
      <div className={s.main}>
        <div className={s.bar}>
          <span><b>{answered.length} of {ice.suppliers.length}</b> have sent figures{answered.length ? `, ${tonnes(sum(answered, (x) => x.reportedCo2eTonnes ?? 0))} reported` : ''}</span>
          <label className={`${s.quiet} ${s.push} ${s.fileButton}`}>Import CSV<input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importList(f); }} /></label>
          <button type="button" className={s.quiet} disabled={!list.length} onClick={() => download('carbon-suppliers.csv', csv([['name', 'email', 'spend USD', 'status', 'reported tonnes CO2e', 'reporting year'], ...list.map((x) => [x.name, x.email, x.spendUsd, state(x), x.reportedCo2eTonnes ?? '', x.reportingYear ?? ''])]), 'text/csv')}>Save as CSV</button>
        </div>
        {list.length === 0 ? <p className={s.none}>Add the suppliers you spend the most with. Ask them for their emissions, then keep their answer here.</p> : (
          <ul className={s.cards}>{list.map((x) => (
            <li key={x.id}>
              <div className={s.cardHead}><div><h3>{x.name}</h3><a href={`mailto:${encodeURIComponent(x.email).replace(/%40/g, '@')}`} className={s.hint}>{x.email}</a></div><span className={s.state} data-on={x.reportedCo2eTonnes != null || undefined}>{state(x)}</span></div>
              <dl className={s.facts}>
                <div><dt>They reported</dt><dd className={s.mono}>{x.reportedCo2eTonnes != null ? `${tonnes(x.reportedCo2eTonnes)} (${x.reportingYear})` : 'No answer yet'}</dd></div>
                <div><dt>In your {thisYear()} records</dt><dd className={s.mono}>{tonnes(linked(x.id))}</dd></div>
                {(x.spendUsd ?? 0) > 0 && <div><dt>You spend</dt><dd className={s.mono}>${num(x.spendUsd ?? 0, 0)}</dd></div>}
              </dl>
              <div className={s.row}>
                {x.invitationStatus === 'not_invited' && <button type="button" className={s.quiet} disabled={busy} onClick={() => void run(async () => { await ask('suppliers-invite', { id: x.id }); return `${x.name} marked as contacted. Concord sent nothing; the email is yours to send.`; })}>Mark as contacted</button>}
                <button type="button" className={s.quiet} aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>{x.reportedCo2eTonnes != null ? 'Change their figure' : 'Add their figure'}</button>
              </div>
              {open === x.id && <Disclosure x={x} busy={busy} save={async (t, y) => { if (await run(async () => { await ask('suppliers-record-disclosure', { id: x.id, co2eTonnes: t, year: y }); return `${x.name}’s figure saved. It is theirs, kept beside your total and not added to it.`; })) setOpen(null); }} />}
            </li>
          ))}</ul>
        )}
      </div>
      <aside className={s.side}>
        <form onSubmit={async (e) => { e.preventDefault(); if (await run(async () => { await ask('suppliers-add', { name, email, spendUsd: Number(spend.replace(/[$,]/g, '')) || 0 }); return `${name} added.`; })) { setName(''); setEmail(''); setSpend(''); } }}>
          <h2>Add a supplier</h2>
          <label>Name<input required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Email<input required type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
          <label>What you spend a year, USD<input inputMode="decimal" className={s.mono} placeholder="Optional" value={spend} onChange={(e) => setSpend(e.target.value)} /></label>
          <button type="submit" className={s.go} disabled={busy}>Add supplier</button>
        </form>
        <p className={s.hint}>To count a supplier in Scope 3, log what you bought with a factor from them, and choose them on the record. Their company-wide total covers all their customers, so it is never added to yours.</p>
      </aside>
    </div>
  );
}
const state = (x: Supplier) => (x.reportedCo2eTonnes != null ? 'Answered' : x.invitationStatus === 'not_invited' ? 'Not asked yet' : 'Contacted');
function Disclosure({ x, busy, save }: { x: Supplier; busy: boolean; save: (t: number, year: string) => void }) {
  const [t, setT] = useState(x.reportedCo2eTonnes != null ? String(x.reportedCo2eTonnes) : ''), [y, setY] = useState(x.reportingYear ?? String(Number(thisYear()) - 1));
  return <form className={s.inset} onSubmit={(e) => { e.preventDefault(); save(Number(t), y); }}><label>Tonnes CO₂e<input required inputMode="decimal" className={s.mono} value={t} onChange={(e) => setT(e.target.value)} /></label><label>For the year<input required inputMode="numeric" className={s.mono} value={y} onChange={(e) => setY(e.target.value)} /></label><button type="submit" className={s.go} disabled={busy || t === '' || !(Number(t) >= 0)}>Save figure</button></form>;
}

/* Factors */
export function Factors({ ice }: { ice: Store }) {
  const { busy, run } = useBusy(ice.act);
  const [q, setQ] = useState(''), [kind, setKind] = useState('');
  const [f, setF] = useState({ label: '', unit: '', co2e: '', scope: '3', source: '', edition: '' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = useMemo(() => { const n = q.trim().toLowerCase(); return ice.factors.filter((x) => (!kind || (x.own ? 'own' : x.group) === kind) && (!n || `${x.label} ${x.key} ${x.unit} ${x.source} ${x.grid ?? ''}`.toLowerCase().includes(n))); }, [ice.factors, q, kind]);
  return (
    <div className={s.split}>
      <div className={s.main}>
        <div className={s.bar}>
          <input type="search" aria-label="Search factors" placeholder="Diesel, Texas, NYCW, R-410A" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Kind of factor" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Every kind</option>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
          <span className={s.push}>{rows.length} of {ice.factors.length}</span>
        </div>
        <div className={s.scroll}>
          <table className={s.table}>
            <thead><tr><th>Factor</th><th>kg CO₂e</th><th>Per</th><th>Scope</th><th>Where it comes from</th><th>Key for spreadsheets</th></tr></thead>
            <tbody>{rows.map((x) => <tr key={x.key}><th scope="row">{x.label}{x.own && <button type="button" className={s.link} disabled={busy} onClick={() => void run(async () => { await ask('custom-factors-remove', { key: x.key }); return `${x.label} removed. Records already made with it keep it.`; })}>Remove</button>}</th><td className={s.mono}><b>{num(x.co2e, 5)}</b></td><td>{x.unit}</td><td><span className={s.scopeTag}><i data-scope={x.scope} aria-hidden />{x.scope}</span></td><td className={s.hint}>{x.source}, {x.edition}</td><td className={`${s.mono} ${s.hint}`}>{x.key}</td></tr>)}</tbody>
          </table>
          {rows.length === 0 && <p className={s.none}>No factor matches. Add it as your own, with its source.</p>}
        </div>
      </div>
      <aside className={s.side}>
        <form onSubmit={async (e) => { e.preventDefault(); if (await run(async () => { await ask('custom-factors-add', { ...f, co2e: Number(f.co2e), scope: Number(f.scope) }); return `${f.label} added to your factors.`; })) setF({ label: '', unit: '', co2e: '', scope: '3', source: '', edition: '' }); }}>
          <h2>Add your own factor</h2>
          <label>What it measures<input required maxLength={120} placeholder="Printer paper, recycled" value={f.label} onChange={set('label')} /></label>
          <div className={s.pair}><label>kg CO₂e<input required inputMode="decimal" className={s.mono} value={f.co2e} onChange={set('co2e')} /></label><label>Per unit<input required maxLength={30} placeholder="ream" value={f.unit} onChange={set('unit')} /></label></div>
          <label>Scope<select value={f.scope} onChange={set('scope')}>{SCOPES.map((x) => <option key={x.n} value={x.n}>{x.name}: {x.what}</option>)}</select></label>
          <label>Where it comes from<input required maxLength={300} placeholder="Supplier’s product sheet, page 4" value={f.source} onChange={set('source')} /></label>
          <label>Edition or year<input maxLength={60} placeholder="Optional" value={f.edition} onChange={set('edition')} /></label>
          <button type="submit" className={s.go} disabled={busy || !(Number(f.co2e) > 0)}>Add factor</button>
        </form>
        <p className={s.hint}>{ice.provenance}</p>
        <p className={s.row}>{ice.links?.hub && <a className={s.link} href={ice.links.hub} target="_blank" rel="noreferrer">EPA’s factor tables</a>}{ice.links?.grid && <a className={s.link} href={ice.links.grid} target="_blank" rel="noreferrer">EPA’s power grid tables</a>}</p>
      </aside>
    </div>
  );
}

/* Credits and certificates */
const REGISTRIES = ['Verra_VCS', 'Gold_Standard', 'Climate_Action_Reserve', 'American_Carbon_Registry', 'Puro_earth'];
const last = () => String(Number(thisYear()) - 1);
export function Credits({ ice }: { ice: Store }) {
  const { busy, run } = useBusy(ice.act);
  const [what, setWhat] = useState<'credit' | 'cert'>('credit');
  const blank = { n: '', project: '', registry: '', serial: '', vintage: last(), tech: 'solar' }, [f, setF] = useState(blank);
  const set = (k: keyof typeof blank) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const rows = [
    ...ice.credits.map((c) => ({ kind: 'credit' as const, id: c.id, size: tonnes(c.tonnes), n: c.tonnes, name: c.project || 'Carbon credit', registry: words(c.registry), vintage: c.vintage, serial: c.serialNumber, status: c.status, at: c.retiredAt })),
    ...ice.recs.map((r) => ({ kind: 'cert' as const, id: r.id, size: `${num(r.mwh)} MWh`, n: r.mwh, name: `${r.tech.charAt(0).toUpperCase()}${r.tech.slice(1)} power certificate`, registry: r.registry, vintage: r.vintage, serial: r.certificateNumber, status: r.status, at: r.retiredAt })),
  ];
  const held = rows.filter((r) => r.status !== 'retired'), retired = rows.filter((r) => r.status === 'retired');
  const table = (title: string, list: typeof rows) => list.length > 0 && (
    <section><h2>{title}</h2><div className={s.scroll}><table className={s.table}><thead><tr><th>Record</th><th>Amount</th><th>Registry</th><th>Vintage</th><th>Serial you typed</th><th>{title === 'Retired' ? 'Retired on' : ''}</th></tr></thead>
      <tbody>{list.map((r) => <tr key={r.id}><th scope="row">{r.name}</th><td className={s.mono}><b>{r.size}</b></td><td>{r.registry}</td><td className={s.mono}>{r.vintage}</td><td className={s.mono}>{r.serial || 'None'}</td><td>{r.at ? day(r.at) : <Retire busy={busy} go={(date) => void run(async () => { await ask(r.kind === 'credit' ? 'offsets-retire' : 'recs-retire', { id: r.id, retireDate: date }); return r.kind === 'credit' ? 'Retirement recorded. Your gross total does not change.' : 'Retirement recorded. It lowers market-based Scope 2 for that year and leaves gross alone.'; })} />}</td></tr>)}</tbody></table></div></section>);
  return (
    <div className={s.split}>
      <div className={s.main}>
        <div className={s.bar}><span>Bought elsewhere and recorded by you. Nothing here is checked with a registry, bought or sold.</span><button type="button" className={`${s.quiet} ${s.push}`} disabled={!rows.length} onClick={() => download('carbon-credits.csv', csv([['kind', 'name', 'amount', 'unit', 'registry', 'vintage', 'serial', 'status', 'retired on'], ...rows.map((r) => [r.kind === 'credit' ? 'carbon credit' : 'power certificate', r.name, r.n, r.kind === 'credit' ? 'tonnes' : 'MWh', r.registry, r.vintage, r.serial, r.status, r.at ?? ''])]), 'text/csv')}>Save as CSV</button></div>
        {rows.length === 0 && <p className={s.none}>Record credits or clean-power certificates you already own. They sit beside your emissions and are never taken off the total.</p>}
        {table('Held', held)}{table('Retired', retired)}
      </div>
      <aside className={s.side}>
        <form onSubmit={async (e) => { e.preventDefault(); if (await run(async () => {
          if (what === 'credit') await ask('offsets-purchase', { tonnes: Number(f.n), project: f.project, registry: f.registry || REGISTRIES[0], serialNumber: f.serial, vintage: f.vintage });
          else await ask('recs-purchase', { mwh: Number(f.n), tech: f.tech, registry: f.registry || 'WREGIS', certificateNumber: f.serial, vintage: f.vintage });
          return what === 'credit' ? 'Credit recorded.' : 'Certificate recorded.';
        })) setF(blank); }}>
          <h2>Record one you own</h2>
          <div className={s.kinds} role="group" aria-label="What to record"><button type="button" aria-pressed={what === 'credit'} onClick={() => { setWhat('credit'); setF(blank); }}>Carbon credit</button><button type="button" aria-pressed={what === 'cert'} onClick={() => { setWhat('cert'); setF(blank); }}>Power certificate</button></div>
          <div className={s.pair}><label>{what === 'credit' ? 'Tonnes' : 'MWh'}<input required inputMode="decimal" className={s.mono} value={f.n} onChange={set('n')} /></label><label>Vintage year<input required inputMode="numeric" className={s.mono} value={f.vintage} onChange={set('vintage')} /></label></div>
          {what === 'credit' ? <label>Project<input maxLength={160} value={f.project} onChange={set('project')} placeholder="As named by the registry" /></label>
            : <label>Made from<select value={f.tech} onChange={set('tech')}>{['solar', 'wind', 'hydro', 'biomass', 'geothermal'].map((x) => <option key={x}>{x}</option>)}</select></label>}
          <label>Registry<select value={f.registry || (what === 'credit' ? REGISTRIES[0] : 'WREGIS')} onChange={set('registry')}>{(what === 'credit' ? REGISTRIES : ['WREGIS', 'M-RETS', 'PJM-GATS', 'NEPOOL-GIS', 'ERCOT', 'NAR']).map((x) => <option key={x} value={x}>{words(x)}</option>)}</select></label>
          <label>Serial from the registry<input maxLength={80} className={s.mono} value={f.serial} onChange={set('serial')} /></label>
          <button type="submit" className={s.go} disabled={busy || !(Number(f.n) > 0)}>Record it</button>
        </form>
      </aside>
    </div>
  );
}
function Retire({ busy, go }: { busy: boolean; go: (date: string) => void }) {
  const [open, setOpen] = useState(false), [d, setD] = useState(() => new Date().toISOString().slice(0, 10));
  return open ? <span className={s.row}><input type="date" aria-label="Retired on" max={new Date().toISOString().slice(0, 10)} value={d} onChange={(e) => setD(e.target.value)} /><button type="button" className={s.go} disabled={busy || !d} onClick={() => go(d)}>Save</button></span> : <button type="button" className={s.quiet} onClick={() => setOpen(true)}>Record retirement</button>;
}

/* Audit trail */
const DID: Record<string, string> = { logged: 'Added', correction_logged: 'Correction added', corrected: 'Corrected', voided: 'Voided', review_change: 'Review changed', credit_recorded: 'Credit recorded', credit_retired: 'Credit retired', rec_recorded: 'Certificate recorded', rec_retired: 'Certificate retired' };
export function Trail({ ice, onShow }: { ice: Store; onShow: (id: string) => void }) {
  const [kind, setKind] = useState(''), [q, setQ] = useState(''), [n, setN] = useState(80);
  const kinds = [...new Set(ice.audit.map((e) => e.action))], need = q.trim().toLowerCase();
  const rows = ice.audit.filter((e) => (!kind || e.action === kind) && (!need || `${e.detail ?? ''} ${e.note ?? ''}`.toLowerCase().includes(need)));
  const days = useMemo(() => { const by = new Map<string, typeof rows>(); for (const e of rows.slice(0, n)) { const d = String(e.at ?? '').slice(0, 10); by.set(d, [...(by.get(d) ?? []), e]); } return [...by]; }, [rows, n]);
  return (
    <div className={s.main}>
      <div className={s.bar}>
        <input type="search" aria-label="Search the trail" placeholder="Search what changed" value={q} onChange={(e) => setQ(e.target.value)} />
        <select aria-label="Kind of change" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Every change</option>{kinds.map((k) => <option key={k} value={k}>{DID[k] ?? words(k)}</option>)}</select>
        <span className={s.push}>{rows.length} {rows.length === 1 ? 'change' : 'changes'}</span>
        <button type="button" className={s.quiet} disabled={!rows.length} onClick={() => download('carbon-audit-trail.csv', csv([['when', 'what', 'detail', 'from', 'to', 'note', 'record'], ...rows.map((e) => [e.at, DID[e.action] ?? words(e.action), e.detail, e.from, e.to, e.note, e.activityId])]), 'text/csv')}>Save as CSV</button>
      </div>
      {rows.length === 0 ? <p className={s.none}>{ice.audit.length ? 'Nothing matches.' : 'Every record, correction and review will be listed here with its date. Nothing is ever removed.'}</p> : (
        <div className={s.trail}>{days.map(([d, list]) => (
          <section key={d}><h3>{day(d) || 'Undated'}</h3><ol>{list.map((e, i) => (
            <li key={`${e.at}${i}`} data-drill={/correct|void/.test(e.action) || undefined}>
              <time>{/T/.test(String(e.at)) ? new Date(String(e.at)).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : ''}</time>
              <div><b>{DID[e.action] ?? words(e.action)}</b> {e.activityId ? <button type="button" className={s.plainLink} onClick={() => onShow(e.activityId!)}>{e.detail}</button> : e.detail}
                {(e.note || (e.action === 'review_change' && e.to)) && <p className={s.hint}>{e.action === 'review_change' ? `${words(e.from ?? '')} to ${words(e.to ?? '')}` : ''}{e.note ? ` ${e.note}` : ''}</p>}</div>
            </li>))}</ol></section>))}
          {rows.length > n && <button type="button" className={s.quiet} onClick={() => setN(n + 80)}>Show more ({rows.length - n} left)</button>}
        </div>
      )}
    </div>
  );
}
