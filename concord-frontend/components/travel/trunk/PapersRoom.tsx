'use client';

import { useState } from 'react';
import { Card, day, daysTo, download, Field, Fold, Remove, run, Slip, words, type Paper, type RoomProps } from './kit';
import css from './trunk.module.css';

const KINDS = ['passport', 'visa', 'insurance', 'licence', 'vaccination', 'ticket', 'reservation', 'other'];
const LIMIT = 5 * 1024 * 1024;

/** Hidden until asked for, then shown for as long as this room is open. */
function Number_({ id, masked, act, sample }: { id: string; masked: string; act: RoomProps['act']; sample: boolean }) {
  const [full, setFull] = useState(''); const show = async () => { const r = sample ? await act('trunk-number', { id }, ' ') : await run('trunk-number', { id }).catch(() => null); if (typeof r?.number === 'string') setFull(r.number); };
  return <span className={css.number}>{full || masked} <button type="button" className={css.link} onClick={() => (full ? setFull('') : void show())}>{full ? 'Hide' : 'Show'}</button></span>;
}
const base64 = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => no(new Error('That file could not be read.')); r.readAsDataURL(f); });

export default function PapersRoom({ b, act, busy, sample, open, say }: RoomProps) {
  const t = { tripId: b.trip.id };
  const add = async (p: Paper, files: FileList | null) => { const f = files?.[0]; if (!f) return; if (f.size > LIMIT) { say('Files can be up to 5 MB.', true); return; } try { await act('travel-doc-attachment-upload', { docId: p.id, fileName: f.name, mimeType: f.type, data: await base64(f) }, `${f.name} is with ${p.title}.`); } catch (e) { say((e as Error).message, true); } };
  const get = async (id: string) => { try { const r = await run<{ fileName: string; mimeType: string; data: string }>('travel-doc-attachment-download', { id }); download(r.fileName, Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0)), r.mimeType); } catch (e) { say((e as Error).message, true); } };
  const good = (p: Paper) => { if (!p.expiryDate) return null; const late = p.expiryDate <= b.trip.endDate, n = daysTo(p.expiryDate, b.trip.endDate); return <span data-bad={late || (p.kind === 'passport' && n < 183) || undefined}>{late ? 'Runs out' : 'Good until'} {day(p.expiryDate, { year: 'numeric' })}</span>; };
  return (
    <div className={css.split}>
      <Card title="Papers" aside={<span className={css.note}>Only you see these, on a shared trip too</span>}>
        {!b.papers.length && <p className={css.none}>Note your passport, insurance and tickets. You’ll be told if one runs out before you’re home.</p>}
        <ul className={css.papers}>{b.papers.map((p) => (
          <li key={p.id} data-kind={p.kind} data-lit={open === p.id || undefined}>
            <h3>{p.title}</h3><p>{words(p.kind)}{p.everyTrip ? ', for every trip' : ''}</p>{p.number && <Number_ id={p.id} masked={p.number} act={act} sample={sample} />}{good(p)}
            {p.files.map((f) => <span key={f.id} className={css.row}><button type="button" className={css.link} onClick={() => void get(f.id)}>{f.name}</button><Remove what={f.name} busy={busy} onYes={() => void act('travel-doc-attachment-delete', { id: f.id }, `${f.name} is gone.`)} /></span>)}
            <div className={css.row}>{!sample && <label className={css.link}>Add a file<input type="file" className="sr-only" onChange={(e) => { void add(p, e.target.files); e.target.value = ''; }} /></label>}
              <Remove what={p.title} busy={busy} onYes={() => void act('trunk-paper-delete', { ...t, id: p.id })} /></div>
            <Fold title="Change it">{(close) => <PaperForm paper={p} busy={busy} onSave={async (f) => { const r = await act('trunk-paper-save', { ...t, id: p.id, ...f }); if (r) close(); return r; }} />}</Fold>
          </li>
        ))}</ul>
      </Card>
      <div className={css.col}>
        <Card title="Add a paper"><PaperForm busy={busy} onSave={(f) => act('trunk-paper-save', { ...t, ...f })} /></Card>
        <Card title="Memberships">
          <p className={css.note}>Frequent flyer, hotel and rail numbers, for when a desk asks.</p>
          <ul className={css.rows}>{b.memberships.map((m) => <li key={m.id}><b>{m.program}</b>{m.tier && <span>{words(m.tier)}</span>}{m.number && <Number_ id={m.id} masked={m.number} act={act} sample={sample} />}<Remove what={m.program} busy={busy} onYes={() => void act('trunk-membership-delete', { id: m.id })} /></li>)}</ul>
          <Slip label="Add a membership" onSave={(f) => act('trunk-membership-save', { program: f.get('program'), number: f.get('number'), tier: f.get('tier') })}>
            <Field label="Who it’s with"><input name="program" required maxLength={120} /></Field><Field label="Number"><input name="number" maxLength={60} /></Field>
            <Field label="Level"><select name="tier"><option value="">None</option>{['basic', 'silver', 'gold', 'platinum', 'diamond'].map((x) => <option key={x} value={x}>{words(x)}</option>)}</select></Field><button className={css.quiet} disabled={busy}>Add it</button>
          </Slip>
        </Card>
      </div>
    </div>
  );
}
function PaperForm({ paper, busy, onSave }: { paper?: Paper; busy: boolean; onSave: (input: Record<string, unknown>) => Promise<unknown> }) {
  return <Slip label={paper ? `Change ${paper.title}` : 'Add a paper'} keep={!!paper} onSave={(f) => onSave({ title: f.get('title'), kind: f.get('kind'), expiryDate: f.get('expiry'), everyTrip: f.get('every') === 'on', ...(f.get('number') || !paper ? { number: f.get('number') } : {}) })}>
    <Field label="What it is"><input name="title" required maxLength={120} defaultValue={paper?.title} placeholder="Passport" /></Field>
    <Field label="Kind"><select name="kind" defaultValue={paper?.kind || 'passport'}>{KINDS.map((k) => <option key={k} value={k}>{words(k)}</option>)}</select></Field>
    <Field label={paper?.number ? 'New number' : 'Number'}><input name="number" maxLength={60} autoComplete="off" placeholder={paper?.number || ''} /></Field>
    <Field label="Runs out"><input name="expiry" type="date" defaultValue={paper?.expiryDate || ''} /></Field>
    <label className={css.tick} data-wide><input name="every" type="checkbox" defaultChecked={paper ? paper.everyTrip : false} />Keep it for every trip</label><button className={css.go} disabled={busy}>{paper ? 'Save' : 'Add it'}</button>
  </Slip>;
}
