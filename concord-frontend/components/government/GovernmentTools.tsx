'use client';

/** Extra tools for this app, shown in its own room (see components/tool-bench). */
import { useState } from 'react';
import dynamic from 'next/dynamic';
import { ToolBench, ToolLoading, type BenchTool } from '@/components/tool-bench/ToolBench';
import { PipingProvider } from '@/components/panel-polish';
import type { CaseArtifactType } from './CaseOpsPanel';

const CaseOpsPanel = dynamic(() => import('./CaseOpsPanel').then((m) => m.CaseOpsPanel), { ssr: false, loading: ToolLoading });
const BillsDesk = dynamic(() => import('./BillsDesk').then((m) => m.BillsDesk), { ssr: false, loading: ToolLoading });
const BudgetVisualizer = dynamic(() => import('./BudgetVisualizer').then((m) => m.BudgetVisualizer), { ssr: false, loading: ToolLoading });
const FOIATracker = dynamic(() => import('./FOIATracker').then((m) => m.FOIATracker), { ssr: false, loading: ToolLoading });
const CivicAlerts = dynamic(() => import('./CivicAlerts').then((m) => m.CivicAlerts), { ssr: false, loading: ToolLoading });
const OpenDataExplorer = dynamic(() => import('./OpenDataExplorer').then((m) => m.OpenDataExplorer), { ssr: false, loading: ToolLoading });
const RepresentativeFinder = dynamic(() => import('./RepresentativeFinder').then((m) => m.RepresentativeFinder), { ssr: false, loading: ToolLoading });
const AdvocacyPanel = dynamic(() => import('./AdvocacyPanel').then((m) => m.AdvocacyPanel), { ssr: false, loading: ToolLoading });
const ElectionsPanel = dynamic(() => import('./ElectionsPanel').then((m) => m.ElectionsPanel), { ssr: false, loading: ToolLoading });
const MeetingsPanel = dynamic(() => import('./MeetingsPanel').then((m) => m.MeetingsPanel), { ssr: false, loading: ToolLoading });
const ServiceRequestsPanel = dynamic(() => import('./ServiceRequestsPanel').then((m) => m.ServiceRequestsPanel), { ssr: false, loading: ToolLoading });
const ServiceRequestReporter = dynamic(() => import('./ServiceRequestReporter').then((m) => m.ServiceRequestReporter), { ssr: false, loading: ToolLoading });
const PermitsPanel = dynamic(() => import('./PermitsPanel').then((m) => m.PermitsPanel), { ssr: false, loading: ToolLoading });
const InspectionsPanel = dynamic(() => import('./InspectionsPanel').then((m) => m.InspectionsPanel), { ssr: false, loading: ToolLoading });
const AssetsPanel = dynamic(() => import('./AssetsPanel').then((m) => m.AssetsPanel), { ssr: false, loading: ToolLoading });
const DepartmentsPanel = dynamic(() => import('./DepartmentsPanel').then((m) => m.DepartmentsPanel), { ssr: false, loading: ToolLoading });
const RoutingRulesPanel = dynamic(() => import('./RoutingRulesPanel').then((m) => m.RoutingRulesPanel), { ssr: false, loading: ToolLoading });
const DocumentLibraryPanel = dynamic(() => import('./DocumentLibraryPanel').then((m) => m.DocumentLibraryPanel), { ssr: false, loading: ToolLoading });
const NotificationsPanel = dynamic(() => import('./NotificationsPanel').then((m) => m.NotificationsPanel), { ssr: false, loading: ToolLoading });
const GovernmentActionPanel = dynamic(() => import('./GovernmentActionPanel').then((m) => m.GovernmentActionPanel), { ssr: false, loading: ToolLoading });

const CASE_TYPES: { id: CaseArtifactType; label: string }[] = [
  { id: 'Permit', label: 'Permits' }, { id: 'Project', label: 'Public works' }, { id: 'Violation', label: 'Code' },
  { id: 'EmergencyPlan', label: 'Emergency' }, { id: 'Record', label: 'Records' }, { id: 'CourtCase', label: 'Court' },
];

/** Caseload first; each kind of case opens its own files. */
function CaseDesk() {
  const [type, setType] = useState<CaseArtifactType | null>(null);
  return (
    <>
      <nav aria-label="Kinds of case" className="mb-3 flex flex-wrap gap-2">
        <button type="button" className="tool-bench-back" aria-current={type === null ? 'true' : undefined}
          style={type === null ? { borderColor: 'var(--tb-accent)', fontWeight: 800 } : undefined} onClick={() => setType(null)}>Caseload</button>
        {CASE_TYPES.map((c) => (
          <button key={c.id} type="button" className="tool-bench-back" aria-current={type === c.id ? 'true' : undefined}
            style={type === c.id ? { borderColor: 'var(--tb-accent)', fontWeight: 800 } : undefined} onClick={() => setType(c.id)}>{c.label}</button>
        ))}
      </nav>
      <CaseOpsPanel artifactType={type ?? 'Permit'} surface={type ? 'files' : 'dashboard'} onNavigateType={setType} />
    </>
  );
}

const TOOLS: BenchTool[] = [
  {
    id: 'cases', name: "Case files", about: "Permits, public works, code, emergency plans, records and court cases, with a caseload view.",
    render: () => <CaseDesk />,
  },
  {
    id: 'bills', name: "Bills", about: "Follow bills and read what is moving.",
    render: () => <BillsDesk />,
  },
  {
    id: 'budget', name: "Spending", about: "See a budget by category.",
    render: () => <BudgetVisualizer />,
  },
  {
    id: 'foia', name: "Records requests", about: "Track requests, due dates and replies.",
    render: () => <FOIATracker />,
  },
  {
    id: 'alerts', name: "Alerts", about: "Weather and safety alerts for a place you choose.",
    render: () => <CivicAlerts />,
  },
  {
    id: 'opendata', name: "Open data", about: "Search public datasets.",
    render: () => <OpenDataExplorer />,
  },
  {
    id: 'reps', name: "My representatives", about: "Find who represents an address.",
    render: () => <RepresentativeFinder />,
  },
  {
    id: 'advocacy', name: "Advocacy", about: "Log calls, letters and comments.",
    render: () => <AdvocacyPanel />,
  },
  {
    id: 'elections', name: "Elections", about: "Keep election dates and what is on the ballot.",
    render: () => <ElectionsPanel />,
  },
  {
    id: 'meetings', name: "Meetings", about: "Agendas, minutes and votes.",
    render: () => <MeetingsPanel />,
  },
  {
    id: 'sr', name: "311 requests", about: "Log a request and follow it to done.",
    render: () => <ServiceRequestsPanel />,
  },
  {
    id: 'reporter', name: "Report with a pin", about: "Drop a pin on the map to report a problem.",
    render: () => <ServiceRequestReporter />,
  },
  {
    id: 'permits', name: "Permit desk", about: "Apply, review and issue practice permits.",
    render: () => <PermitsPanel />,
  },
  {
    id: 'inspections', name: "Inspections", about: "Schedule visits and record results.",
    render: () => <InspectionsPanel />,
  },
  {
    id: 'assets', name: "Assets", about: "List roads, buildings and equipment and their condition.",
    render: () => <AssetsPanel />,
  },
  {
    id: 'departments', name: "Departments", about: "Set up departments and who runs them.",
    render: () => <DepartmentsPanel />,
  },
  {
    id: 'routing', name: "Routing rules", about: "Send each kind of request to the right department.",
    render: () => <RoutingRulesPanel />,
  },
  {
    id: 'documents', name: "Document library", about: "Publish forms and collect practice signatures.",
    render: () => <DocumentLibraryPanel />,
  },
  {
    id: 'notices', name: "Notices", about: "Choose which updates you want to hear about.",
    render: () => <NotificationsPanel />,
  },
  {
    id: 'calc', name: "Quick checks", about: "Permit timelines, fees, fines, budgets, redaction and hearing dates.",
    render: () => <PipingProvider><GovernmentActionPanel /></PipingProvider>,
  },
];

export function GovernmentTools() {
  return <ToolBench title="Back Office" intro="Every desk behind the counter: cases, permits, 311, bills, budgets and more. All of it is practice." tools={TOOLS} />;
}
