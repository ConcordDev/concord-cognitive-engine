'use client';
/** The inventory as a sheet to hand over: read it, print it, take it as a file, or keep it as it stood. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { GROSS_LINE, ask, csv, day, download, num, tonnes, words, type Report, type SavedReport } from './data';
import type { useIce } from './useIce';
import s from './ice.module.css';

const FRAMES = [['GHG_Protocol', 'GHG Protocol'], ['CDP', 'CDP'], ['GRI', 'GRI 305'], ['CSRD', 'CSRD, ESRS E1']];
const ORG = 'carbon-organization';
const slug = (r: Report) => `carbon-${r.reportingYear}-${r.framework.toLowerCase()}`;
/** Prints only the sheet: a copy goes in a frame of its own, with this page's styles. */
export function printSheet(sheet: HTMLElement, title: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true'); frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument, win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); return; }
  doc.open(); doc.write('<!doctype html><html><head></head><body></body></html>'); doc.close();
  doc.title = title; doc.documentElement.className = document.documentElement.className;
  document.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => doc.head.append(doc.importNode(n, true)));
  const root = doc.createElement('div'); root.className = `${sheet.closest('[data-ice]')?.className ?? ''}`; root.dataset.print = '';
  root.append(doc.importNode(sheet, true)); doc.body.append(root); doc.body.style.background = '#fff';
  win.addEventListener('afterprint', () => setTimeout(() => frame.remove(), 100), { once: true });
  setTimeout(() => { win.focus(); win.print(); }, 500);
}

export function ReportRoom({ ice, year }: { ice: ReturnType<typeof useIce>; year: string }) {
  const [org, setOrg] = useState(''), [frame, setFrame] = useState('GHG_Protocol'), [note, setNote] = useState('');
  const [report, setReport] = useState<Report | null>(null), [kept, setKept] = useState<{ id: string; at: string } | null>(null), [saved, setSaved] = useState<SavedReport[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const sheet = useRef<HTMLElement>(null), turn = useRef(0);
  useEffect(() => { try { setOrg(localStorage.getItem(ORG) ?? ''); } catch { /* private window */ } }, []);
  const list = useCallback(async () => { try { setSaved((await ask<{ reports: SavedReport[] }>('inventory-saved')).reports); } catch { /* the list can wait; the report itself says what went wrong */ } }, []);
  useEffect(() => { void list(); }, [list]);
  // The sheet follows the year, the headings and every change to the records.
  useEffect(() => {
    if (kept) return;
    const mine = ++turn.current;
    ask<{ report: Report }>('inventory-report', { year, framework: frame }).then((r) => { if (mine === turn.current) { setReport(r.report); setError(''); } }, (e: Error) => { if (mine === turn.current) setError(e.message); });
  }, [year, frame, kept, ice.activities, ice.credits, ice.recs]);
  const who = kept ? report?.organization : org.trim() || 'Your organization';
  const out = report && { ...report, organization: who ?? '' };
  const items = report ? (['scope1', 'scope2', 'scope3'] as const).flatMap((k, i) => report.scopes[k].lineItems.map((l) => ({ ...l, scope: i + 1 }))) : [];

  const toCsv = () => { if (!report) return; const m = report.summary; download(`${slug(report)}.csv`, csv([
    ['date', 'name', 'scope', 'factor', 'amount', 'unit', 'tonnes CO2e', 'site', 'evidence', 'factor source', 'factor edition', 'review'],
    ...items.map((l) => [l.date, l.label, l.scope, l.factorKey, l.amount, l.unit, l.co2eTonnes, l.facility, l.evidenceSource, l.factorSource, l.factorEdition, words(l.reviewStatus ?? '')]),
    [], ['Total', 'tonnes CO2e'], ['Gross emissions', m.grossEmissionsTonnes], ['Scope 1', m.scope1Tonnes], ['Scope 2, location-based', m.scope2Tonnes], ['Scope 2, market-based', m.scope2?.marketTonnes ?? ''], ['Scope 3', m.scope3Tonnes],
    ['Credits retired, not subtracted', m.retiredOffsetsTonnes], ['Certificates retired, MWh', m.recsRetiredMwh],
  ]), 'text/csv'); };
  const keep = async () => { setBusy(true); await ice.act(async () => { await ask('inventory-save', { year, framework: frame, organization: org.trim() || undefined, note }); await list(); setNote(''); return 'Kept as it stands today. Later changes will not touch it.'; }); setBusy(false); };
  const open = async (r: SavedReport) => { try { const x = await ask<{ saved: { id: string; savedAt: string; report: Report } }>('inventory-saved', { id: r.id }); turn.current++; setKept({ id: x.saved.id, at: x.saved.savedAt }); setReport(x.saved.report); setError(''); } catch (e) { setError((e as Error).message); } };
  const drop = async (r: SavedReport) => { if (!window.confirm(`Delete the saved ${r.year} report from ${day(r.savedAt)}? Your records stay.`)) return; await ice.act(async () => { await ask('inventory-saved-delete', { id: r.id }); if (kept?.id === r.id) setKept(null); await list(); return 'Saved report deleted.'; }); };

  return (
    <div className={s.split}>
      <div className={`${s.main} ${s.desk}`}>
        {kept && <p className={s.notice}><span>This is the report as you kept it on {day(kept.at)}.</span><button type="button" className={s.quiet} onClick={() => setKept(null)}>Back to today’s</button></p>}
        {error && <p role="alert" className={s.bad}>{error}</p>}
        {report && (
          <article ref={sheet} className={s.sheet} aria-label={`${report.reportingYear} inventory`}>
            <header><h2>Greenhouse gas inventory, {report.reportingYear}</h2><p>{who}</p><p className={s.hint}>Under {FRAMES.find(([k]) => k === report.framework)?.[1] ?? report.framework} headings. Made {day(kept?.at ?? report.generatedAt)}. Self-reported, not assured.</p></header>
            <table className={s.totals}><tbody>
              <tr><th scope="row">Scope 1, burned or leaked on site</th><td>{num(report.summary.scope1Tonnes)}</td></tr>
              <tr><th scope="row">Scope 2, bought power and heat, location-based</th><td>{num(report.summary.scope2Tonnes)}</td></tr>
              <tr><th scope="row">Scope 3, travel, freight, waste and suppliers</th><td>{num(report.summary.scope3Tonnes)}</td></tr>
              <tr className={s.grossRow}><th scope="row">Gross emissions, tonnes CO₂e</th><td>{num(report.summary.grossEmissionsTonnes)}</td></tr>
            </tbody></table>
            <p>{GROSS_LINE}</p>
            <table className={s.totals}><tbody>
              {report.summary.scope2 && <tr><th scope="row">Scope 2, market-based</th><td>{num(report.summary.scope2.marketTonnes)}</td></tr>}
              <tr><th scope="row">Credits retired in {report.reportingYear}, tonnes</th><td>{num(report.summary.retiredOffsetsTonnes)}</td></tr>
              <tr><th scope="row">Power certificates retired in {report.reportingYear}, MWh</th><td>{num(report.summary.recsRetiredMwh)}</td></tr>
            </tbody></table>
            <h3>How it was worked out</h3>
            <p>{report.methodology} {report.summary.scope2?.note}</p>
            <p>Boundary: {report.boundary}. {report.summary.selfReviewedLineItems} of {report.summary.totalLineItems} lines were checked by the person who keeps this inventory; no outside reviewer has checked it.{report.ownFactorLines ? ` ${report.ownFactorLines} use factors entered by hand.` : ''}{report.corrections.length ? ` ${report.corrections.length} corrected or void ${report.corrections.length === 1 ? 'record is' : 'records are'} kept and not counted.` : ''}</p>
            <h3>Every line</h3>
            {items.length === 0 ? <p>Nothing is logged for {report.reportingYear}.</p> : (
              <div className={s.scroll}><table className={s.lines}><thead><tr><th>Date</th><th>Record</th><th>Scope</th><th>Amount</th><th>t CO₂e</th><th>Factor and evidence</th></tr></thead>
                <tbody>{items.map((l) => <tr key={l.id}><td className={s.nowrap}>{l.date}</td><td>{l.label || l.factorKey}{l.facility ? `, ${l.facility}` : ''}</td><td>{l.scope}</td><td>{num(l.amount)} {l.unit}</td><td>{tonnes(l.co2eTonnes).replace(/ t$/, '')}</td><td>{l.factorSource}{l.factorEdition ? `, ${l.factorEdition}` : ''}. {l.evidenceSource}.</td></tr>)}</tbody></table></div>
            )}
          </article>
        )}
      </div>
      <aside className={s.side}>
        <section>
          <h2>The {kept ? report?.reportingYear : year} report</h2>
          {!kept && <><label>Organization<input maxLength={160} value={org} placeholder="As it should print" onChange={(e) => { setOrg(e.target.value); try { localStorage.setItem(ORG, e.target.value); } catch { /* private window */ } }} /></label>
            <label>Headings for<select value={frame} onChange={(e) => setFrame(e.target.value)}>{FRAMES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label></>}
          <button type="button" className={s.go} disabled={!items.length} onClick={() => sheet.current && printSheet(sheet.current, `Greenhouse gas inventory ${report?.reportingYear}`)}>Print or save as PDF</button>
          <div className={s.pair}><button type="button" className={s.quiet} disabled={!items.length} onClick={toCsv}>CSV</button><button type="button" className={s.quiet} disabled={!items.length} onClick={() => out && download(`${slug(out)}.json`, JSON.stringify(out, null, 2), 'application/json')}>JSON</button></div>
        </section>
        {!kept && <section><h3>Keep a copy</h3><p className={s.hint}>Before you send it, keep it as it stands so later fixes can’t change what you sent.</p><label>Note<input maxLength={300} value={note} placeholder="Sent to Acme’s questionnaire" onChange={(e) => setNote(e.target.value)} /></label><button type="button" className={s.quiet} disabled={busy || !items.length} onClick={() => void keep()}>{busy ? 'Keeping…' : 'Keep this copy'}</button></section>}
        {saved.length > 0 && <section><h3>Kept copies</h3><ul className={s.keptList}>{saved.map((r) => <li key={r.id}><button type="button" aria-pressed={kept?.id === r.id} onClick={() => void open(r)}><b>{r.year}, {tonnes(r.grossTonnes)}</b><span className={s.hint}>{day(r.savedAt)}{r.note ? `, ${r.note}` : ''}</span></button><button type="button" className={s.close} aria-label={`Delete the ${r.year} copy from ${day(r.savedAt)}`} onClick={() => void drop(r)}>×</button></li>)}</ul></section>}
      </aside>
    </div>
  );
}
