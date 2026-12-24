'use client';

import { useState } from 'react';
import { Field, many, Panel, run, Sure, type Person, type RoomProps } from './kit';
import css from './envelope.module.css';

const GROUPS = ['Family', 'Friends', 'Work', 'Charity', 'Legal'];

function PersonForm({ p, act, busy, done }: { p?: Person; done?: () => void } & Pick<RoomProps, 'act' | 'busy'>) {
  const start = { name: p?.name || '', group: p?.group || 'Family', contact: p?.contact || '', username: p?.username || '' };
  const [f, setF] = useState(start);
  const put = (k: keyof typeof f) => (ev: { target: { value: string } }) => setF({ ...f, [k]: ev.target.value });
  return (
    <form className={css.form} aria-label={p ? `Change ${p.name}` : 'Add a person'} onSubmit={async (ev) => { ev.preventDefault(); if (await act(() => run(p ? 'person-update' : 'person-add', { ...(p ? { id: p.id } : {}), ...f }), p ? `${f.name} is up to date.` : `${f.name} is on your list.`)) { if (p) done?.(); else setF({ ...start, group: f.group }); } }}>
      <div className={css.two}><Field label="Name"><input value={f.name} maxLength={120} required onChange={put('name')} /></Field><Field label="Group"><input value={f.group} maxLength={60} list="envelope-groups" onChange={put('group')} /></Field></div>
      <Field label="How to reach them" hint="phone, email or address" wide><input value={f.contact} maxLength={200} onChange={put('contact')} /></Field>
      <Field label="Concord username" hint="if they have one, so letters reach them directly" wide><input value={f.username} maxLength={80} autoCapitalize="none" onChange={put('username')} /></Field>
      <datalist id="envelope-groups">{GROUPS.map((g) => <option key={g} value={g} />)}</datalist>
      <span className={css.row}><button type="submit" className={css.main} disabled={busy || !f.name.trim()}>{p ? 'Save' : 'Add to the list'}</button>{p && <button type="button" className={css.link} onClick={done}>Never mind</button>}</span>
    </form>
  );
}

export default function PeopleRoom({ w, act, busy }: RoomProps) {
  const e = w.envelope, [at, setAt] = useState<string | null>(null);
  const groups = [...new Set(e.people.map((p) => p.group))];
  return (
    <div className={css.split}>
      <Panel title="Beneficiaries" aside={e.people.length ? <span>{many(e.people.length, 'person', 'people')}</span> : undefined} note="Only you can see this list. Your keepers see it once the envelope opens. Naming someone here gives them nothing by itself: a will, or the insurer’s own form, does that.">
        {!e.people.length && <p className={css.none}>Start with the person you would want called first.</p>}
        {groups.map((g) => <div key={g} className={css.group}><h3>{g}</h3><ul className={css.lines}>{e.people.filter((p) => p.group === g).map((p) => <li key={p.id}>{at === p.id ? <PersonForm p={p} act={act} busy={busy} done={() => setAt(null)} /> : <>
          <div className={css.about}><strong>{p.name}</strong><span>{p.contact || 'No way to reach them yet'}</span>{p.username && <span>@{p.username} on Concord</span>}</div>
          <label className={css.tick}><input type="checkbox" checked={p.checked} disabled={busy} onChange={(ev) => act(() => run('person-update', { id: p.id, checked: ev.target.checked }))} />Details checked</label>
          <span className={css.row}><button type="button" className={css.link} aria-label={`Change ${p.name}`} onClick={() => setAt(p.id)}>Change</button><Sure label="Remove" yes={`Remove ${p.name}`} busy={busy} onYes={() => act(() => run('person-remove', { id: p.id }), `${p.name} is off your list.`)} /></span>
        </>}</li>)}</ul></div>)}
      </Panel>
      <Panel title="Add a person"><PersonForm act={act} busy={busy} /></Panel>
    </div>
  );
}
