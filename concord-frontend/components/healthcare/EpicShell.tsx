'use client';

/**
 * EpicShell — Epic Hyperspace-shape sidebar chrome with the canonical
 * top nav clinicians know: Patient Chart / Schedule / Encounters /
 * Inbox / Refills / Coding / Reports.
 */

import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard, Users, Calendar, ClipboardList, Mail, Pill,
  Activity, FileSearch, Stethoscope, Sparkles, Database, FlaskConical, HeartPulse,
  Video, Watch, ShieldCheck, ShieldAlert, Share2, BookOpen, Archive, Syringe, Zap, Menu, X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export type EpicNav =
  | 'dashboard'
  | 'patients'
  | 'chart'
  | 'orders'
  | 'cds'
  | 'protocols'
  | 'care'
  | 'encounters'
  | 'schedule'
  | 'telehealth'
  | 'results'
  | 'devices'
  | 'insurance'
  | 'sharing'
  | 'inbox'
  | 'refills'
  | 'scribe'
  | 'smartphrases'
  | 'codes'
  | 'reports'
  | 'artifacts'
  | 'immunizations'
  | 'actions';

interface NavItem {
  id: EpicNav;
  label: string;
  icon: typeof LayoutDashboard;
  group: 'home' | 'clinical' | 'patient' | 'communications' | 'tools' | 'ops';
}

const NAV: NavItem[] = [
  { id: 'dashboard',    label: 'Dashboard',    icon: LayoutDashboard, group: 'home' },
  { id: 'patients',     label: 'Patients',     icon: Users,           group: 'clinical' },
  { id: 'chart',        label: 'Chart',        icon: Stethoscope,     group: 'clinical' },
  { id: 'orders',       label: 'Orders',       icon: FlaskConical,    group: 'clinical' },
  { id: 'cds',          label: 'Order Check',  icon: ShieldAlert,     group: 'clinical' },
  { id: 'protocols',    label: 'Protocols',    icon: BookOpen,        group: 'clinical' },
  { id: 'care',         label: 'Care',         icon: HeartPulse,      group: 'clinical' },
  { id: 'encounters',   label: 'Encounters',   icon: ClipboardList,   group: 'clinical' },
  { id: 'schedule',     label: 'Schedule',     icon: Calendar,        group: 'clinical' },
  { id: 'telehealth',   label: 'Telehealth',   icon: Video,           group: 'patient' },
  { id: 'results',      label: 'Results',      icon: FlaskConical,    group: 'patient' },
  { id: 'devices',      label: 'Device Data',  icon: Watch,           group: 'patient' },
  { id: 'insurance',    label: 'Insurance',    icon: ShieldCheck,     group: 'patient' },
  { id: 'sharing',      label: 'Record Share', icon: Share2,          group: 'patient' },
  { id: 'inbox',        label: 'Inbox',        icon: Mail,            group: 'communications' },
  { id: 'refills',      label: 'Refills',      icon: Pill,            group: 'communications' },
  { id: 'scribe',       label: 'AI Scribe',    icon: Sparkles,        group: 'tools' },
  { id: 'smartphrases', label: 'SmartPhrases', icon: FileSearch,      group: 'tools' },
  { id: 'codes',        label: 'ICD-10', icon: Database,        group: 'tools' },
  { id: 'reports',      label: 'Reports',      icon: Activity,        group: 'tools' },
  { id: 'artifacts',    label: 'Records desk', icon: Archive,         group: 'ops' },
  { id: 'immunizations',label: 'Immunizations',icon: Syringe,         group: 'ops' },
  { id: 'actions',      label: 'Lookups',      icon: Zap,             group: 'ops' },
];

const GROUP_LABELS = { home: '', clinical: 'Clinical', patient: 'Patient Portal', communications: 'Inbox', tools: 'Tools', ops: 'Ops desk' } as const;

export interface EpicShellProps {
  activeNav: EpicNav;
  onNavChange: (n: EpicNav) => void;
  badges?: Partial<Record<EpicNav, number | string>>;
  children: React.ReactNode;
  askBar?: React.ReactNode;
}

export function EpicShell({ activeNav, onNavChange, badges = {}, children, askBar }: EpicShellProps) {
  const groups: NavItem['group'][] = ['home', 'clinical', 'patient', 'communications', 'tools', 'ops'];
  // Under 768px the section list is a drawer, so the work area gets the full width.
  const [drawer, setDrawer] = useState(false);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawer(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);
  const go = (n: EpicNav) => { onNavChange(n); setDrawer(false); };
  return (
    <div className="relative flex min-h-[640px] bg-lattice-deep border border-cyan-500/15 rounded-lg overflow-hidden md:h-[calc(100vh-180px)]">
      {drawer && <button type="button" aria-label="Close menu" onClick={() => setDrawer(false)} className="absolute inset-0 z-20 bg-black/60 md:hidden" />}
      <aside
        id="clinic-sections"
        className={cn(
          'w-44 bg-lattice-void border-r border-white/5 flex flex-col flex-shrink-0',
          'max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30 max-md:w-56 max-md:transition-transform max-md:duration-150 motion-reduce:transition-none',
          drawer ? 'max-md:translate-x-0' : 'max-md:-translate-x-full',
        )}
      >
        <header className="px-3 py-3 border-b border-white/5 flex items-center gap-2">
          <Stethoscope className="w-4 h-4 text-cyan-400" />
          <span className="text-xs font-semibold text-gray-200 tracking-wide">Clinical</span>
        </header>
        <nav className="flex-1 overflow-y-auto py-2">
          {groups.map(g => (
            <div key={g} className="mb-3">
              {GROUP_LABELS[g] && (
                <div className="px-3 mb-1 text-[9px] uppercase tracking-wider text-gray-400 font-semibold">{GROUP_LABELS[g]}</div>
              )}
              <ul>
                {NAV.filter(n => n.group === g).map(n => {
                  const Icon = n.icon;
                  const active = activeNav === n.id;
                  const badge = badges[n.id];
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => go(n.id)}
                        className={cn(
                          'w-full flex items-center gap-2 px-3 py-1.5 text-xs transition-colors',
                          active ? 'bg-cyan-500/10 text-cyan-200 border-l-2 border-cyan-400' : 'text-gray-400 hover:text-white hover:bg-white/[0.04] border-l-2 border-transparent',
                        )}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span className="truncate flex-1 text-left">{n.label}</span>
                        {badge !== undefined && badge !== 0 && (
                          <span className={cn('px-1.5 py-0.5 rounded text-[9px] font-mono', badge === '!' || (typeof badge === 'number' && badge > 0 && (n.id === 'inbox' || n.id === 'refills')) ? 'bg-rose-500/30 text-rose-200' : 'bg-cyan-500/20 text-cyan-300')}>
                            {badge}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <div className="flex items-center gap-2 border-b border-white/5 px-3 py-2 md:hidden">
          <button type="button" onClick={() => setDrawer(true)} aria-expanded={drawer} aria-controls="clinic-sections" className="inline-flex items-center gap-1.5 rounded border border-white/15 px-2.5 py-1 text-xs text-gray-200">
            {drawer ? <X className="h-3.5 w-3.5" /> : <Menu className="h-3.5 w-3.5" />}Sections
          </button>
          <span className="truncate text-xs text-gray-400">{NAV.find((n) => n.id === activeNav)?.label}</span>
        </div>
        {askBar && (
          <header className="px-4 py-2 border-b border-white/5 bg-lattice-void/60">
            {askBar}
          </header>
        )}
        <div className="flex-1 overflow-y-auto p-4">{children}</div>
      </main>
    </div>
  );
}

export default EpicShell;
