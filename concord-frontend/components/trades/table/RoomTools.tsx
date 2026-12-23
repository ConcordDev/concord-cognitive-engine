'use client';

import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import { isCommunityRedditEnabled } from '@/lib/community/reddit-flag';
import css from './table.module.css';
import type { Room } from './work';

const load = (get: () => Promise<{ default: ComponentType }>) => dynamic(get, { ssr: false, loading: () => <p role="status">Opening…</p> });
const TOOLS = {
  desk: { room: 'jobs', name: 'Project desk', panel: load(() => import('../ProjectDeskPanel')) },
  workbench: { room: 'jobs', name: 'Customers and contracts', panel: load(() => import('../WorkbenchPanel')) },
  reports: { room: 'jobs', name: 'Reports', panel: load(() => import('../ReportingPanel')) },
  reviews: { room: 'jobs', name: 'Reviews', panel: load(() => import('../ReviewsPanel')) },
  pricebook: { room: 'quote', name: 'Price book', panel: load(() => import('../PricebookPanel')) },
  bookings: { room: 'quote', name: 'Booking requests', panel: load(() => import('../BookingsPanel')) },
  portal: { room: 'quote', name: 'What the customer sees', panel: load(() => import('../CustomerPortalPanel')) },
  calendar: { room: 'schedule', name: 'Week calendar', panel: load(() => import('../SchedulingCalendarPanel')) },
  dispatch: { room: 'schedule', name: 'Dispatch board', panel: load(() => import('../DispatchBoardPanel')) },
  people: { room: 'schedule', name: 'Technicians', panel: load(() => import('../TechniciansPanel')) },
  route: { room: 'schedule', name: 'Route order', panel: load(() => import('../RouteOptimizerPanel')) },
  plans: { room: 'schedule', name: 'Service plans', panel: load(() => import('../RecurringPlansPanel')) },
  reminders: { room: 'schedule', name: 'Reminders', panel: load(() => import('../NotificationsPanel')) },
  hours: { room: 'onsite', name: 'Timesheets', panel: load(() => import('../TimesheetsPanel')) },
  field: { room: 'onsite', name: 'Field locations', panel: load(() => import('../FieldTrackingPanel')) },
  invoices: { room: 'invoice', name: 'Write an invoice', panel: load(() => import('../InvoicesPanel')) },
  payments: { room: 'invoice', name: 'Payment requests', panel: load(() => import('../PaymentsPanel')) },
  feed: { room: 'kits', name: 'Trade talk', panel: load(() => import('../TradesFeed').then((m) => ({ default: m.TradesFeed }))) },
} satisfies Record<string, { room: Room; name: string; panel: ComponentType }>;
export type ToolId = keyof typeof TOOLS;
export const isTool = (id: string | null, room: Room): id is ToolId => !!id && Object.hasOwn(TOOLS, id) && TOOLS[id as ToolId].room === room;
export const toolList = (Object.entries(TOOLS) as [ToolId, (typeof TOOLS)[ToolId]][]).map(([id, t]) => ({ id, room: t.room as Room, name: t.name })).filter((t) => t.id !== 'feed' || isCommunityRedditEnabled());

/** Each room's deeper tools. One opens at a time, under the table. */
export function RoomTools({ room, tool, onTool }: { room: Room; tool: ToolId | null; onTool: (t: ToolId | null) => void }) {
  const here = toolList.filter((t) => t.room === room);
  if (!here.length) return null;
  const Panel = tool ? TOOLS[tool].panel : null;
  return (
    <section aria-label="More tools">
      <div className={css.tools}>
        {here.map((t) => <button key={t.id} type="button" className={`${css.button} ${css.tool}`} aria-expanded={tool === t.id} onClick={() => onTool(tool === t.id ? null : t.id)}>{t.name}</button>)}
      </div>
      {Panel && tool ? <div className={`shell-dark ${css.drawer}`} role="region" aria-label={TOOLS[tool].name}><Panel key={tool} /></div> : null}
    </section>
  );
}
