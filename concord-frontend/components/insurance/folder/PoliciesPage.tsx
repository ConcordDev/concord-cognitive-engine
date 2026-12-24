'use client';

/** Policies: every policy you hold, and the one you have open. */
import { useEffect, useState } from 'react';
import { WorkThread } from '@/components/threads/WorkThread';
import { ChevronLeft } from 'lucide-react';
import { AddDoc, day, DocList, EVERY, Field, KindIcon, KINDS, kindName, Remove, renews, run, saveFile, Sheet, Stamp, tel, type CoverLine, type PageProps, type Policy } from './kit';
import { ToCalendar } from './CoverPage';
import css from './folder.module.css';

type Draft = Record<string, string>;
const TEXT = ['carrier', 'policyNumber', 'kind', 'insuredName', 'effectiveDate', 'renewalDate', 'annualPremium', 'premiumEvery', 'deductible', 'liabilityLimit', 'claimsPhone', 'website', 'agentName', 'agentPhone', 'agentEmail', 'notes'] as const;

export function PolicyForm({ policy, act, busy, done, close }: { policy?: Policy; act: PageProps['act']; busy: boolean; done: (id: string) => void; close: () => void }) {
  const [d, setD] = useState<Draft>(() => Object.fromEntries(TEXT.map((k) => [k, policy?.[k] == null ? '' : String(policy[k])])));
  const [state, setState] = useState(policy?.userStatus || '');
  const [covers, setCovers] = useState<Record<keyof CoverLine, string>[]>(() => (policy?.covers || []).map((c) => ({ label: c.label, limit: c.limit == null ? '' : String(c.limit), deductible: c.deductible == null ? '' : String(c.deductible) })));
  const set = (k: string) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }));
  const text = (k: string, label: string, more: Record<string, unknown> = {}) => <Field label={label}><input value={d[k]} onChange={set(k)} {...more} /></Field>;
  const sum = (k: string, label: string) => text(k, label, { type: 'number', min: 0, step: 'any', inputMode: 'decimal' });
  const line = (i: number, k: keyof CoverLine) => (e: { target: { value: string } }) => setCovers((all) => all.map((c, n) => (n === i ? { ...c, [k]: e.target.value } : c)));
  return (
    <form className={css.pad} onSubmit={(e) => {
      e.preventDefault();
      void act(async () => {
        const input = { ...d, covers: covers.filter((c) => c.label.trim()), ...(policy ? { id: policy.id, status: state } : {}) };
        const r = await run<{ policy: Policy }>(policy ? 'policy-update' : 'policy-add', input);
        if (!policy) SAVED.add(r.policy.id);
        done(r.policy.id);
        return policy ? 'Policy saved.' : `${r.policy.carrier} added.`;
      });
    }}>
      <div className={css.grid}>
        {text('carrier', 'Insurer', { required: true, maxLength: 120, autoFocus: true })}
        {text('policyNumber', 'Policy number', { required: true, maxLength: 64 })}
        <Field label="Kind"><select value={d.kind} onChange={set('kind')}><option value="">Choose</option>{Object.entries(KINDS).map(([k, [n]]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        {text('insuredName', 'Who or what is insured', { maxLength: 120 })}
        {text('effectiveDate', 'Starts', { type: 'date' })}
        {text('renewalDate', 'Renews or ends', { type: 'date', min: d.effectiveDate || undefined })}
        {sum('annualPremium', 'Premium for a year')}
        <Field label="You pay"><select value={d.premiumEvery} onChange={set('premiumEvery')}><option value="">Not set</option><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="semiannual">Every six months</option><option value="annual">Once a year</option></select></Field>
        {sum('deductible', 'Deductible or excess')}
        {sum('liabilityLimit', 'Liability limit')}
        {text('claimsPhone', 'Claims phone', { type: 'tel', maxLength: 40 })}
        {text('website', 'Claims website', { type: 'url', placeholder: 'https://' })}
        {text('agentName', 'Agent', { maxLength: 120 })}
        {text('agentPhone', 'Agent phone', { type: 'tel', maxLength: 40 })}
        {policy && <Field label="If it stopped early"><select value={state} onChange={(e) => setState(e.target.value)}><option value="">It did not, use the dates</option><option value="lapsed">Lapsed</option><option value="cancelled">Cancelled</option><option value="pending">Waiting to start</option></select></Field>}
        {text('agentEmail', 'Agent email', { type: 'email', maxLength: 120 })}
      </div>
      <fieldset className={css.covers}><legend>What it covers, from your policy papers</legend>
        {covers.map((c, i) => (
          <div key={i} className={css.coverLine}>
            <input aria-label={`Cover ${i + 1}`} placeholder="Such as fire, theft, dental" maxLength={120} value={c.label} onChange={line(i, 'label')} />
            <input aria-label={`Limit for cover ${i + 1}`} placeholder="Limit" type="number" min={0} step="any" value={c.limit} onChange={line(i, 'limit')} />
            <input aria-label={`Deductible for cover ${i + 1}`} placeholder="Deductible" type="number" min={0} step="any" value={c.deductible} onChange={line(i, 'deductible')} />
            <button type="button" className={css.link} aria-label={`Take out cover ${i + 1}`} onClick={() => setCovers((all) => all.filter((_, n) => n !== i))}>Remove</button>
          </div>))}
        <button type="button" className={css.link} onClick={() => setCovers((all) => [...all, { label: '', limit: '', deductible: '' }])}>Add a cover</button>
      </fieldset>
      <Field label="Notes"><textarea rows={2} maxLength={2000} value={d.notes} onChange={set('notes')} /></Field>
      <div className={css.row}><button type="submit" className={css.main} disabled={busy}>{policy ? 'Save policy' : 'Add policy'}</button><button type="button" className={css.link} onClick={close}>Cancel</button></div>
    </form>
  );
}

function Payments({ p, f, fmt, act, busy }: PageProps & { p: Policy }) {
  const mine = f.payments.filter((x) => x.policyId === p.id);
  const every = p.premiumEvery ? EVERY[p.premiumEvery] : null;
  const part = every && p.annualPremium != null ? Math.round((p.annualPremium / every[1]) * 100) / 100 : null;
  const [amount, setAmount] = useState(part == null ? '' : String(part));
  const [date, setDate] = useState(f.today);
  return (
    <Sheet title="Premium payments" aside={p.nextPayment ? <span className={css.note}>Next one about {day(p.nextPayment, f.today)}</span> : undefined}>
      {mine.length > 0 && <ul className={css.lines}>{mine.slice(0, 6).map((x) => <li key={x.id} className={css.split2}><span>{day(x.date)} <b className={css.typed}>{fmt(x.amount)}</b></span><Remove what={`payment of ${fmt(x.amount)}`} busy={busy} onYes={() => void act(async () => { await run('payment-delete', { policyId: p.id, id: x.id }); return 'Payment removed.'; })} /></li>)}</ul>}
      <form className={`${css.pad} ${css.row}`} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('payment-log', { policyId: p.id, amount, date }); return `${fmt(Number(amount))} written down.`; }); }}>
        <input aria-label="Amount paid" type="number" min={0.01} step="any" required placeholder="Amount paid" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <input aria-label="Date paid" type="date" required max={f.today} value={date} onChange={(e) => setDate(e.target.value)} />
        <button type="submit" className={css.btn} disabled={busy}>Write down payment</button>
      </form>
      <p className={css.foot}>A record of what you paid the insurer. Concord does not pay it for you.</p>
    </Sheet>
  );
}

function People({ p, f, act, busy }: PageProps & { p: Policy }) {
  const mine = f.beneficiaries.filter((b) => b.policyId === p.id);
  const total = mine.reduce((n, b) => n + (b.sharePct || 0), 0);
  const [name, setName] = useState(''); const [rel, setRel] = useState(''); const [share, setShare] = useState('');
  return (
    <Sheet title="Beneficiaries" aside={mine.some((b) => b.sharePct != null) ? <span className={css.stamp} data-tone={Math.abs(total - 100) < 0.05 ? 'good' : 'bad'}>{Math.round(total * 100) / 100}% shared out</span> : undefined}>
      {mine.length > 0 && <ul className={css.lines}>{mine.map((b) => <li key={b.id} className={css.split2}><span><b>{b.name}</b>{b.relationship ? `, ${b.relationship}` : ''}{b.sharePct != null && <span className={css.typed}> {b.sharePct}%</span>}</span><Remove what={b.name} busy={busy} onYes={() => void act(async () => { await run('beneficiary-delete', { policyId: p.id, id: b.id }); return `${b.name} removed.`; })} /></li>)}</ul>}
      <form className={`${css.pad} ${css.row}`} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('beneficiary-add', { policyId: p.id, name, relationship: rel, sharePct: share }); setName(''); setRel(''); setShare(''); return `${name} added.`; }); }}>
        <input aria-label="Beneficiary name" placeholder="Name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        <input aria-label="Relationship" placeholder="Relationship" maxLength={60} value={rel} onChange={(e) => setRel(e.target.value)} />
        <input aria-label="Share in percent" placeholder="Share %" type="number" min={0} max={100} step="any" value={share} onChange={(e) => setShare(e.target.value)} />
        <button type="submit" className={css.btn} disabled={busy}>Add person</button>
      </form>
      <p className={css.foot}>For your own reference. Only the insurer can change who is named on the policy.</p>
    </Sheet>
  );
}

/** Policies saved while the page is open. Each is laminated once. */
const SAVED = new Set<string>();
export function IdCard({ p, act }: { p: Policy; act: PageProps['act'] }) {
  const [fresh] = useState(() => SAVED.has(p.id));
  useEffect(() => { const t = setTimeout(() => SAVED.delete(p.id), 1500); return () => clearTimeout(t); }, [p.id]);
  const copy = () => act(async () => {
    await navigator.clipboard.writeText([p.carrier, `Policy ${p.policyNumber}`, p.insuredName, p.effectiveDate && p.renewalDate && `${day(p.effectiveDate)} to ${day(p.renewalDate)}`, p.claimsPhone && `Claims ${p.claimsPhone}`].filter(Boolean).join('\n'));
    return 'Policy details copied.';
  });
  return (
    <div className={css.card} data-fresh={fresh || undefined} data-off={['cancelled', 'lapsed', 'expired'].includes(p.status) || undefined}>
      <div><span><KindIcon kind={p.kind} /> {kindName(p.kind)}</span><Stamp status={p.status} /></div>
      <h2>{p.carrier}</h2>
      <p className={css.typed}>{p.policyNumber}</p>
      <dl>
        {p.insuredName && <div><dt>Insured</dt><dd>{p.insuredName}</dd></div>}
        <div><dt>Runs</dt><dd>{p.effectiveDate || p.renewalDate ? `${day(p.effectiveDate) || 'No start date'} to ${day(p.renewalDate) || 'no end date'}` : 'No dates yet'}</dd></div>
        {p.claimsPhone && <div><dt>Claims</dt><dd><a href={tel(p.claimsPhone)}>{p.claimsPhone}</a></dd></div>}
      </dl>
      <button type="button" onClick={() => void copy()}>Copy details</button>
    </div>
  );
}

function OpenPolicy(props: PageProps & { p: Policy }) {
  const { p, f, fmt, act, busy, go, about } = props;
  const [edit, setEdit] = useState(about === 'edit');
  const every = p.premiumEvery ? EVERY[p.premiumEvery] : null;
  const claims = f.claims.filter((c) => c.policyId === p.id);
  const things = f.assets.filter((a) => a.policyId === p.id);
  if (edit) return <Sheet title={`Edit ${p.carrier}`}><PolicyForm policy={p} act={act} busy={busy} done={() => setEdit(false)} close={() => setEdit(false)} /></Sheet>;
  const facts: [string, string | null][] = [
    ['Premium', p.annualPremium == null ? null : `${fmt(p.annualPremium)} a year${every && every[1] > 1 ? `, ${fmt(p.annualPremium / every[1])} ${every[0]}` : ''}`],
    ['Deductible', p.deductible == null ? null : fmt(p.deductible)], ['Liability limit', p.liabilityLimit == null ? null : fmt(p.liabilityLimit)],
    ['Agent', [p.agentName, p.agentPhone, p.agentEmail].filter(Boolean).join(', ') || null],
  ];
  return (
    <>
      <div className={css.top}>
        <IdCard p={p} act={act} />
        <div className={css.facts}>
          <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || <button type="button" className={css.link} onClick={() => setEdit(true)}>Add</button>}</dd></div>)}</dl>
          {p.notes && <p className={css.note}>{p.notes}</p>}
          <div className={css.row}>
            <button type="button" className={css.btn} onClick={() => setEdit(true)}>Edit</button>
            <button type="button" className={css.btn} onClick={() => go('renewals', p.id)}>Renew</button>
            <ToCalendar policy={p} act={act} busy={busy} />
            {p.website && <a className={css.btn} href={p.website} target="_blank" rel="noopener noreferrer">Claims website</a>}
            <Remove label="Delete" what={`the ${p.carrier} policy`} busy={busy} onYes={() => void act(async () => { await run('policy-delete', { id: p.id }); go('policies'); return `${p.carrier} deleted with its files, payments and reminders. Claims and belongings were kept.`; })} />
          </div>
        </div>
      </div>
      <div className={css.halves}>
        <Sheet title="What it covers" aside={<button type="button" className={css.link} onClick={() => setEdit(true)}>Change</button>}>
          {p.covers?.length ? <table className={css.table}><thead><tr><th>Cover</th><th className={css.num}>Limit</th><th className={css.num}>Deductible</th></tr></thead><tbody>{p.covers.map((c, i) => <tr key={i}><td>{c.label}</td><td className={css.num}>{c.limit == null ? '' : fmt(c.limit)}</td><td className={css.num}>{c.deductible == null ? '' : fmt(c.deductible)}</td></tr>)}</tbody></table>
            : <p className={css.pad}>List the covers and limits from your papers so you can check them quickly.</p>}
          <p className={css.foot}>Copied from your papers by you. The policy itself decides what is covered.</p>
        </Sheet>
        <Sheet title="Papers"><DocList docs={f.documents.filter((d) => d.policyId === p.id)} owner="policy" id={p.id} act={act} busy={busy} /><div className={css.pad}><AddDoc owner="policy" id={p.id} act={act} busy={busy} /></div></Sheet>
        <Payments key={`${p.id}${p.annualPremium}${p.premiumEvery}`} {...props} />
        {(p.kind === 'life' || f.beneficiaries.some((b) => b.policyId === p.id)) && <People key={`people${p.id}`} {...props} />}
        {!!p.terms?.length && <Sheet title="Earlier terms"><table className={css.table}><tbody>{[...p.terms].reverse().map((t, i) => <tr key={i}><td>{day(t.effectiveDate) || 'No date'} to {day(t.renewalDate) || 'no date'}</td><td className={css.num}>{t.annualPremium == null ? 'No premium' : fmt(t.annualPremium)}</td></tr>)}</tbody></table></Sheet>}
        {(claims.length > 0 || things.length > 0) && <Sheet title="Linked to this policy"><ul className={css.lines}>{claims.map((c) => <li key={c.id}><button type="button" className={css.name} onClick={() => go('claims', c.id)}>Claim: {c.description}</button></li>)}{things.map((a) => <li key={a.id} className={css.split2}><button type="button" className={css.name} onClick={() => go('belongings')}>{a.name}</button><span className={css.typed}>{a.value == null ? '' : fmt(a.value)}</span></li>)}</ul></Sheet>}
      </div>
    </>
  );
}

export default function PoliciesPage(props: PageProps) {
  const { f, fmt, act, busy, go, open, about } = props;
  const [find, setFind] = useState('');
  const [kind, setKind] = useState('');
  const q = find.trim().toLowerCase();
  const shown = f.policies.filter((p) => (!kind || (p.kind || 'other') === kind) && (!q || [p.carrier, p.policyNumber, p.insuredName, kindName(p.kind), ...(p.covers || []).map((c) => c.label)].some((v) => v?.toLowerCase().includes(q))));
  const p = open === 'new' ? undefined : f.policies.find((x) => x.id === open) || f.policies[0];
  const list = (
    <Sheet title={`${f.policies.length} ${f.policies.length === 1 ? 'policy' : 'policies'}`} aside={<button type="button" className={css.link} onClick={() => saveFile('insurance-policies.csv', [['Insurer', 'Policy number', 'Kind', 'Insured', 'Starts', 'Renews', 'Premium a year', 'Deductible', 'Liability limit', 'Claims phone'], ...f.policies.map((x) => [x.carrier, x.policyNumber, kindName(x.kind), x.insuredName, x.effectiveDate, x.renewalDate, x.annualPremium, x.deductible, x.liabilityLimit, x.claimsPhone])])}>Download list</button>}>
      <div className={`${css.bar} ${css.row}`}>
        <WorkThread on={p ? `insurance.policy:${p.id}` : null} within="insurance" stamp={p?.renewalDate || ''} onChange={() => void act(async () => '')} />
        <input type="search" aria-label="Find a policy" placeholder="Find an insurer, number or cover" value={find} onChange={(e) => setFind(e.target.value)} />
        <select aria-label="Kind of policy" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{[...new Set(f.policies.map((x) => x.kind || 'other'))].map((k) => <option key={k} value={k}>{kindName(k)}</option>)}</select>
      </div>
      <ul className={css.picks}>
        {shown.map((x) => (
          <li key={x.id}><button type="button" aria-current={p?.id === x.id ? 'true' : undefined} onClick={() => go('policies', x.id)}>
            <i><KindIcon kind={x.kind} /></i>
            <span><b>{x.carrier}</b><small>{kindName(x.kind)}, <span className={css.typed}>{x.policyNumber}</span></small></span>
            <span><b className={css.typed}>{x.annualPremium == null ? 'No premium' : fmt(x.annualPremium)}</b><small>{x.status === 'active' ? renews(x.daysUntilRenewal) : <Stamp status={x.status} />}</small></span>
          </button></li>))}
        {!shown.length && <li className={css.empty}>{f.policies.length ? 'No policy matches that.' : 'No policies yet.'}</li>}
      </ul>
      <div className={css.pad}><button type="button" className={css.main} onClick={() => go('policies', 'new')}>Add a policy</button></div>
    </Sheet>
  );
  return (
    <div className={css.desk} data-open={open ? '' : undefined}>
      <div>{list}</div>
      <div className={css.stack}>
        {open && <button type="button" className={css.back} onClick={() => go('policies')}><ChevronLeft size={18} aria-hidden />All policies</button>}
        {open === 'new' ? <Sheet title="Add a policy"><PolicyForm act={act} busy={busy} done={(id) => go('policies', id)} close={() => go('policies')} /></Sheet>
          : p && <OpenPolicy key={`${p.id}${about || ''}`} {...props} p={p} />}
      </div>
    </div>
  );
}
