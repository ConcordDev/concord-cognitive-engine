'use client';

/** What an accountant will ask for, ticked off for one year, and the tax rates you charge. */
import { useState } from 'react';
import Link from 'next/link';
import { Ask, Field, run, Sheet, Sum, type PageProps } from './kit';
import css from './book.module.css';

export interface TaxPack { year: number; gathered: number; missing: number; recordedSalesTaxPayable: number; items: { key: string; label: string; detail: string; status: 'gathered' | 'missing'; note: string | null }[] }

export default function TaxPackPage({ ov, fmt, act, busy, pack, year, setYear, download }: PageProps & { pack: TaxPack; year: number; setYear: (y: number) => void; download: (year: number) => void }) {
  const [code, setCode] = useState({ name: '', rate: '' });
  const years = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);
  const mark = (key: string, label: string, status: string, note: string) => act(async () => { await run('tax-pack-mark', { year, key, status, note }); return `${label}: marked ${status === 'gathered' ? 'ready' : 'still to find'} for ${year}.`; });
  return (
    <div className={css.split}>
      <Sheet title="Tax pack" aside={<>
        <span className={css.note}>{pack.gathered} of {pack.gathered + pack.missing} ready</span>
        <select aria-label="Tax year" className={css.find} style={{ width: 'auto' }} value={year} onChange={(e) => setYear(Number(e.target.value))}>{years.map((n) => <option key={n}>{n}</option>)}</select>
        <button type="button" className={css.btn} onClick={() => download(year)}>Download {year} entries</button>
      </>}>
        <ul className={css.lines}>
          {pack.items.map((i) => (
            <li key={i.key} className={css.row}>
              <label className={css.row} style={{ flex: '1 1 16rem', minHeight: 36, cursor: 'pointer' }}>
                <input type="checkbox" checked={i.status === 'gathered'} disabled={busy} style={{ width: 18, height: 18, minWidth: 0, minHeight: 0, accentColor: '#1c2848' }} onChange={() => mark(i.key, i.label, i.status === 'gathered' ? 'missing' : 'gathered', i.note || '')} />
                <span style={{ flex: 1 }}><b>{i.label}</b><br /><span className={css.note}>{i.detail}{i.note ? `. Your note: ${i.note}` : ''}</span></span>
              </label>
              <Ask open={i.note ? 'Change note' : 'Add note'} label="Where is it kept?" confirm="Save note" required busy={busy} onDone={(note) => mark(i.key, i.label, i.status, note)} />
            </li>
          ))}
        </ul>
        <p className={`${css.pad} ${css.note}`}>This gathers your records. It does not file anything, work out what you owe, or replace advice.</p>
      </Sheet>
      <div className={css.stack}>
        <Sheet title={`${ov.settings.taxLabel || 'Tax'} you charge`}>
          <div className={css.pad}>
            <p>Collected and not yet paid over: <Sum><b>{fmt(pack.recordedSalesTaxPayable)}</b></Sum></p>
            {ov.taxCodes.length > 0 && <ul>{ov.taxCodes.map((t) => <li key={t.id} className={css.row}><span style={{ flex: 1 }}>{t.name}</span><Sum>{t.rate}%</Sum><button type="button" className={css.link} disabled={busy} aria-label={`Remove ${t.name}`} onClick={() => act(async () => { await run('tax-code-delete', { id: t.id }); return `${t.name} is removed. Invoices already made keep their tax.`; })}>Remove</button></li>)}</ul>}
            <form className={css.stack} style={{ gap: '0.7rem' }} onSubmit={(e) => { e.preventDefault(); void act(async () => { await run('tax-code-create', { name: code.name, rate: Number(code.rate) }); setCode({ name: '', rate: '' }); return `${code.name} at ${code.rate}% can go on invoices now.`; }); }}>
              <div className={css.two}>
                <Field label="Name"><input required maxLength={80} value={code.name} onChange={(e) => setCode({ ...code, name: e.target.value })} placeholder="City sales tax" /></Field>
                <Field label="Rate %"><input type="number" required min="0" max="100" step="0.001" value={code.rate} onChange={(e) => setCode({ ...code, rate: e.target.value })} /></Field>
              </div>
              <button type="submit" className={css.btn} disabled={busy}>Add rate</button>
            </form>
            <p className={css.note}>Use the rate your tax office gives you. Put its deadlines in your <Link style={{ textDecoration: 'underline' }} href="/lenses/calendar">Calendar</Link>.</p>
          </div>
        </Sheet>
      </div>
    </div>
  );
}
