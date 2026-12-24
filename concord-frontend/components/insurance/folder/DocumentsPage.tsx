'use client';

/** Documents: every paper in the folder, and the policies that have none. */
import { useState } from 'react';
import { AddDoc, day, DocName, KindIcon, PolicyPick, Remove, run, Sheet, type Doc, type PageProps } from './kit';
import css from './folder.module.css';

interface Row extends Doc { of: string; owner: 'policy' | 'claim' | 'asset'; ownerId: string }

export default function DocumentsPage({ f, act, busy, go, open }: PageProps) {
  const [find, setFind] = useState('');
  const [to, setTo] = useState(open || f.missingDocuments[0]?.policyId || f.policies[0]?.id || '');
  const all: Row[] = [
    ...f.documents.map((d) => ({ ...d, of: f.policies.find((p) => p.id === d.policyId)?.carrier || 'Policy', owner: 'policy' as const, ownerId: d.policyId || '' })),
    ...f.claims.flatMap((c) => (c.files || []).map((d) => ({ ...d, of: `Claim: ${c.description}`, owner: 'claim' as const, ownerId: c.id }))),
    ...f.assets.flatMap((a) => (a.files || []).map((d) => ({ ...d, of: a.name, owner: 'asset' as const, ownerId: a.id }))),
  ].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const q = find.trim().toLowerCase();
  const shown = all.filter((d) => !q || `${d.title} ${d.of}`.toLowerCase().includes(q));
  const missing = f.missingDocuments.map((m) => f.policies.find((p) => p.id === m.policyId)).filter((p) => !!p);
  const target = f.policies.find((p) => p.id === to) || f.policies[0];
  return (
    <div className={css.cols}>
      <Sheet title={`${all.length} ${all.length === 1 ? 'document' : 'documents'}`} aside={<input type="search" className={css.find} aria-label="Find a document" placeholder="Find a document" value={find} onChange={(e) => setFind(e.target.value)} />}>
        <table className={css.table}>
          <thead><tr><th>Document</th><th>Belongs to</th><th className={css.wide}>Added</th><th><span className="sr-only">Remove</span></th></tr></thead>
          <tbody>{shown.map((d) => <tr key={d.id}><td><DocName d={d} /></td><td><button type="button" className={css.name} onClick={() => (d.owner === 'policy' ? go('policies', d.ownerId) : d.owner === 'claim' ? go('claims', d.ownerId) : go('belongings'))}>{d.of}</button></td><td className={css.wide}>{d.createdAt ? day(d.createdAt.slice(0, 10), f.today) : ''}</td><td className={css.end}><Remove what={d.title} busy={busy} onYes={() => void act(async () => { await run(`${d.owner}-document-delete`, { [`${d.owner}Id`]: d.ownerId, id: d.id }); return `${d.title} removed.`; })} /></td></tr>)}
            {!q && missing.map((p) => <tr key={p.id} data-none=""><td><span className={css.doc}><i aria-hidden><KindIcon kind={p.kind} /></i><span>No papers yet</span></span></td><td><button type="button" className={css.name} onClick={() => go('policies', p.id)}>{p.carrier}</button></td><td className={`${css.wide} ${css.typed}`}>{p.policyNumber}</td><td className={css.end}><button type="button" className={css.link} aria-label={`Add papers for ${p.carrier}`} onClick={() => setTo(p.id)}>Add</button></td></tr>)}</tbody>
        </table>
        {!shown.length && !(missing.length && !q) && <p className={css.empty}>{all.length ? 'No document matches that.' : 'No papers yet. Add your policy papers so they are here when you need them.'}</p>}
      </Sheet>
      <Sheet title="Add to a policy">{target ? <div className={css.pad}><PolicyPick policies={f.policies} value={target.id} onChange={setTo} /><AddDoc key={target.id} owner="policy" id={target.id} act={act} busy={busy} /><p className={css.note}>Files are private to your account.</p></div> : <p className={css.pad}><button type="button" className={css.main} onClick={() => go('policies', 'new')}>Add a policy first</button></p>}</Sheet>
    </div>
  );
}
