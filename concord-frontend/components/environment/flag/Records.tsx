'use client';
/** The rest of the field office: every record kept before the map arrived, in the same book. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLensData } from '@/lib/hooks/use-lens-data';
import { flaglineSkin } from '@/components/lens/skins/flagline';
import { CarbonWorkbenchPanel } from '../CarbonWorkbenchPanel';
import { ComplianceDiversionPanel } from '../ComplianceDiversionPanel';
import { FieldMonitoringPanel } from '../FieldMonitoringPanel';
import { FieldOpsPanel, type FieldOpsKind } from '../FieldOpsPanel';
import { WatchPanel } from '../WatchPanel';
import { ask } from './useEarth';
import css from './flag.module.css';

const OPS = (kind: FieldOpsKind) => function Ops() { return <FieldOpsPanel key={kind} kind={kind} />; };

/** Emissions are kept once, in Carbon. This shows that same total, and anything written in the old log here, which Carbon never counted. */
function Emissions() {
  const [log, setLog] = useState<{ count: number; tonnes: number } | 'failed' | null>(null);
  const old = useLensData('environment', 'CarbonEntry', { noSeed: true }).items.length;
  useEffect(() => {
    let live = true;
    ask<{ entries: { status: string }[]; grossTonnes: number }>('environment', 'emissions-log')
      .then((r) => { if (live) setLog({ count: r.entries.filter((e) => e.status === 'active').length, tonnes: r.grossTonnes }); }, () => { if (live) setLog('failed'); });
    return () => { live = false; };
  }, []);
  return (
    <div className={css.emissions}>
      <h2>Emissions are kept in Carbon</h2>
      <p role="status">{log === null ? 'Reading your log…' : log === 'failed' ? 'Your log could not be read just now. Open Carbon to try again.' : log.count ? `${log.tonnes.toLocaleString('en-US')} tonnes CO₂e across ${log.count} ${log.count === 1 ? 'entry' : 'entries'}, before any credits.` : 'Nothing logged yet.'}</p>
      <p>The greenhouse gas desk here and Carbon share one list, so they always agree.</p>
      <Link className={css.link} href="/lenses/carbon">Open Carbon</Link>
      {old > 0 && <details><summary>{old === 1 ? '1 older entry' : `${old} older entries`} from the log that used to be here, not counted in Carbon</summary><FieldOpsPanel kind="Carbon" /></details>}
    </div>
  );
}
const VIEWS = [
  ['species', 'Species', OPS('Species')], ['sampling', 'Samples', OPS('Sampling')], ['trails', 'Trails', OPS('Trails')], ['waste', 'Waste', OPS('Waste')],
  ['permits', 'Permits', OPS('Compliance')], ['diversion', 'Permit and waste checks', ComplianceDiversionPanel], ['trends', 'Trends', FieldMonitoringPanel], ['resources', 'Resources', OPS('Resources')], ['goals', 'Goals', OPS('Goals')],
  ['overview', 'Site details', () => <FieldOpsPanel kind="Sites" initialView="dashboard" />], ['emissions', 'Emissions log', Emissions], ['ghg', 'Greenhouse gas desk', CarbonWorkbenchPanel], ['feeds', 'Public feeds', WatchPanel],
] as const;
export function RecordsRoom() {
  const [view, setView] = useState<string>('species');
  const View = VIEWS.find(([id]) => id === view)![2];
  return (
    <div className={css.records}>
      <nav className={css.recordNav} aria-label="Records">{VIEWS.map(([id, label]) => <button key={id} type="button" aria-current={view === id || undefined} onClick={() => setView(id)}>{label}</button>)}</nav>
      <div className={`${css.recordBody} ${flaglineSkin}`}><View /></div>
    </div>
  );
}
