/**
 * Chambers rooms — six rooms (Ramaj's ruling, 2026-12-11 ~00:14 ET):
 * the dossier's five (Matters, Time & Trust, Contracts, Research, Docket)
 * plus a sixth holding Intake and Conflicts. Intake stays out of Matters;
 * conflicts gets its first home there.
 */
import { Briefcase, Timer, FileText, BookOpen, Gavel, ClipboardList } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type ChambersRoomId = 'matters' | 'time' | 'contracts' | 'research' | 'docket' | 'intake';

export interface ChambersRoomMeta {
  id: ChambersRoomId;
  label: string;
  hint: string;
  icon: LucideIcon;
}

export const CHAMBERS_ROOMS: ChambersRoomMeta[] = [
  { id: 'matters', label: 'Matters', icon: Briefcase, hint: 'Today in chambers, matters and contacts' },
  { id: 'time', label: 'Time & Trust', icon: Timer, hint: 'Timers, bills, payments, trust' },
  { id: 'contracts', label: 'Contracts', icon: FileText, hint: 'Contract lifecycle, playbooks, obligations, e-sign' },
  { id: 'research', label: 'Research', icon: BookOpen, hint: 'Case law, dockets, patents, Q&A, Court Wire' },
  { id: 'docket', label: 'Docket', icon: Gavel, hint: 'Calendar, case files and deadlines' },
  { id: 'intake', label: 'Intake & Conflicts', icon: ClipboardList, hint: 'Intake forms and conflict screening' },
];

export function isChambersRoomId(value: string | null): value is ChambersRoomId {
  return CHAMBERS_ROOMS.some((r) => r.id === value);
}
