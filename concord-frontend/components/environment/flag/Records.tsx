'use client';
/** The rest of the field office: every record kept before the map arrived, in the same book. */
import { useState } from 'react';
import { flaglineSkin } from '@/components/lens/skins/flagline';
import { CarbonWorkbenchPanel } from '../CarbonWorkbenchPanel';
import { ComplianceDiversionPanel } from '../ComplianceDiversionPanel';
import { FieldMonitoringPanel } from '../FieldMonitoringPanel';
import { FieldOpsPanel, type FieldOpsKind } from '../FieldOpsPanel';
import { WatchPanel } from '../WatchPanel';
import css from './flag.module.css';

const OPS = (kind: FieldOpsKind) => function Ops() { return <FieldOpsPanel key={kind} kind={kind} />; };
const VIEWS = [
  ['species', 'Species', OPS('Species')], ['sampling', 'Samples', OPS('Sampling')], ['trails', 'Trails', OPS('Trails')], ['waste', 'Waste', OPS('Waste')],
  ['permits', 'Permits', OPS('Compliance')], ['diversion', 'Permit and waste checks', ComplianceDiversionPanel], ['trends', 'Trends', FieldMonitoringPanel], ['resources', 'Resources', OPS('Resources')], ['goals', 'Goals', OPS('Goals')],
  ['overview', 'Site details', () => <FieldOpsPanel kind="Sites" initialView="dashboard" />], ['emissions', 'Emissions log', OPS('Carbon')], ['ghg', 'Greenhouse gas desk', CarbonWorkbenchPanel], ['feeds', 'Public feeds', WatchPanel],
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
