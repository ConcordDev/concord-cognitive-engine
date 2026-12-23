'use client';

/**
 * ServicesDeskPanel — Square/Booksy desk (Dashboard…Inventory).
 * Owns useLensData CRUD, report macros via lensRun, BookingActionDock,
 * EndOfDayClose. Page shell owns the single active view union
 * (desk | suite | feed | retention).
 */

import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { DraftedTextarea } from '@/components/lens/DraftedTextarea';
import { useLensCommand } from '@/hooks/useLensCommand';
import { motion, AnimatePresence } from 'framer-motion';
import { useLensData, LensItem } from '@/lib/hooks/use-lens-data';
import { lensRun } from '@/lib/api/client';
import { calendarDateKey, shiftDateKey } from '@/lib/calendar-date';
import { ds } from '@/lib/design-system';
import { cn } from '@/lib/utils';
import {
  Scissors,
  Users,
  CalendarCheck,
  Sparkles,
  UserCheck,
  Plus,
  Search,
  Filter,
  X,
  Edit3,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  Clock,
  Phone,
  Mail,
  DollarSign,
  Activity,
  TrendingUp,
  Star,
  Bell,
  Heart,
  ShoppingBag,
  CreditCard,
  Package,
  Repeat,
  Gift,
  Percent,
  Receipt,
  Tag,
  UserPlus,
  Zap,
} from 'lucide-react';
import { ErrorState } from '@/components/common/EmptyState';
import { useRealtimeLens } from '@/hooks/useRealtimeLens';
import { DTUExportButton } from '@/components/lens/DTUExportButton';
import { RealtimeDataPanel } from '@/components/lens/RealtimeDataPanel';
import { BookingActionDock, EndOfDayClose } from '@/components/services/BookingActionDock';
import {
  MODE_TABS,
  APPOINTMENT_STATUSES,
  PAYMENT_METHODS,
  SERVICE_CATEGORIES,
  STAFF_ROLES,
  PRODUCT_CATEGORIES,
  STATUS_COLORS,
  getStatusesForTab,
  type ModeTab,
  type ArtifactType,
  type AppointmentStatus,
  type PaymentMethod,
  type AppointmentData,
  type ClientData,
  type ServiceItemData,
  type StaffMemberData,
  type TransactionData,
  type ProductData,
  type ArtifactDataUnion,
  isLowStock,
  DEFAULT_REORDER_LEVEL,
  normalizeClientKey,
  type SuiteBooking,
  type SuiteClientProfile,
} from '@/components/services/services-model';
import { activateOnEnterOrSpace } from '@/lib/a11y/editable-target';

export function ServicesDeskPanel({ embedded = false }: { embedded?: boolean } = {}) {
  const searchInputRef = useRef<HTMLInputElement>(null);
  useLensCommand(
    [
      { id: "focus-search", keys: "/", description: "Focus search", category: "navigation", action: () => searchInputRef.current?.focus() },
    ],
    { lensId: "services" }
  );
  const { latestData: realtimeData, alerts: realtimeAlerts, insights: realtimeInsights, isLive, lastUpdated } = useRealtimeLens('services');

  const [mode, setMode] = useState<ModeTab>('Dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [showEditor, setShowEditor] = useState(false);

  // FIX-services-003: Escape dismisses the service editor while it is open.
  useEffect(() => {
    if (!showEditor) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowEditor(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showEditor]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [actionResult, setActionResult] = useState<Record<string, unknown> | null>(null);
  const [dockAppointmentId, setDockAppointmentId] = useState<string | null>(null);
  const [showCloseDayModal, setShowCloseDayModal] = useState(false);

  const [formTitle, setFormTitle] = useState('');
  const [formStatus, setFormStatus] = useState<string>('booked');
  const [formData, setFormData] = useState<Record<string, unknown>>({});

  const currentType: ArtifactType = MODE_TABS.find(t => t.id === mode)?.artifactType || 'Appointment';

  const { items, isLoading, isError, error, refetch, create, update, remove } = useLensData<ArtifactDataUnion>('services', currentType, {
    seed: [],
  });

  /* secondary data for dashboard */
  const { items: appointments } = useLensData<AppointmentData>('services', 'Appointment', { seed: [] });
  const { items: clients, create: createClient } = useLensData<ClientData>('services', 'Client', { seed: [] });
  const { items: serviceItems } = useLensData<ServiceItemData>('services', 'ServiceItem', { seed: [] });
  const { items: staff } = useLensData<StaffMemberData>('services', 'StaffMember', { seed: [] });
  const { items: transactions } = useLensData<TransactionData>('services', 'Transaction', { seed: [] });
  const { items: products } = useLensData<ProductData>('services', 'Product', { seed: [] });

  /* ---- booking-suite plane: the union --------------------------------
   * The Booking Grid / Self-Booking keep their own store server-side.
   * The Desk reads that store through the same lensRun calls the suite
   * itself uses, and both panels project through services-model, so the
   * Desk, the suite, and the Dashboard all read one book. */
  const [suiteBookings, setSuiteBookings] = useState<SuiteBooking[]>([]);
  const [suiteProfiles, setSuiteProfiles] = useState<SuiteClientProfile[]>([]);
  const loadSuite = useCallback(async () => {
    const [b, p] = await Promise.all([
      lensRun<{ bookings: SuiteBooking[] }>('services', 'bookingGridList', {}),
      lensRun<{ profiles: SuiteClientProfile[] }>('services', 'clientProfileList', {}),
    ]);
    if (b.data.ok && b.data.result) setSuiteBookings(b.data.result.bookings || []);
    if (p.data.ok && p.data.result) setSuiteProfiles(p.data.result.profiles || []);
  }, []);
  useEffect(() => { loadSuite(); }, [loadSuite]);

  const visibleSuiteBookings = useMemo(() => {
    if (currentType !== 'Appointment') return [];
    let list = suiteBookings;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(b => b.client.toLowerCase().includes(q) || b.service.toLowerCase().includes(q));
    }
    if (statusFilter !== 'all') list = list.filter(b => b.status === statusFilter);
    return list;
  }, [suiteBookings, currentType, searchQuery, statusFilter]);

  const orphanProfiles = useMemo(() => {
    if (currentType !== 'Client') return [];
    const deskKeys = new Set(clients.map(c => normalizeClientKey(c.title)));
    return suiteProfiles.filter(p => !deskKeys.has(p.clientKey));
  }, [suiteProfiles, currentType, clients]);

  // FIX-services-002: a Booking-suite client never becomes a Desk client
  // on its own — clientProfileUpsert writes only the suite profile store,
  // and the Desk clients list reads a different store. The orphan card
  // gains a one-click link: create the Desk client from the suite profile
  // (same normalized name, so it links at once and the orphan card goes
  // away when the clients list refetches). The suite profile keeps the
  // fields the Desk client has no room for (allergies, preferred
  // provider); the Desk client carries the contact + preference fields.
  const linkProfile = useCallback(async (p: SuiteClientProfile) => {
    await createClient({
      title: p.name,
      data: {
        phone: p.phone || '',
        email: p.email || '',
        visitHistory: 0,
        preferences: p.preferences || '',
        notes: p.notes || '',
      },
      meta: { status: 'active' },
    });
  }, [createClient]);

  /* ---- filtering ---- */
  const filtered = useMemo(() => {
    let list = items;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      list = list.filter(i => i.title.toLowerCase().includes(q));
    }
    if (statusFilter !== 'all') {
      list = list.filter(i => i.meta.status === statusFilter);
    }
    return list;
  }, [items, searchQuery, statusFilter]);

  /* ---- editor helpers ---- */
  const openNew = () => {
    setEditingId(null);
    setFormTitle('');
    setFormStatus(getStatusesForTab(mode)[0] || 'booked');
    setFormData({});
    setShowEditor(true);
  };

  const openEdit = (item: LensItem<ArtifactDataUnion>) => {
    setEditingId(item.id);
    setFormTitle(item.title);
    setFormStatus((item.meta.status as string) || 'active');
    setFormData(item.data as unknown as Record<string, unknown>);
    setShowEditor(true);
  };

  const handleSave = async () => {
    const payload = { title: formTitle, data: formData, meta: { status: formStatus } };
    if (editingId) {
      await update(editingId, payload);
    } else {
      await create(payload);
    }
    setShowEditor(false);
  };

  const handleDelete = async (id: string) => {
    await remove(id);
  };

  const [reportBusy, setReportBusy] = useState<string | null>(null);

  /**
   * The 7 report/analysis macros (scheduleOptimize, reminderGenerate,
   * revenueByProvider, clientRetentionReport, commissionCalc,
   * dailyCloseReport, supplyCheck) all read a PLURAL collection off
   * `artifact.data` (e.g. `artifact.data.appointments`) — they are business
   * reports over the whole book, not a per-record action. Running them
   * through `/api/lens/services/:id/run` against a single Appointment/
   * Transaction/Client/Product artifact leaves `artifact.data.appointments`
   * (etc.) undefined, so the macro silently computes over an empty array —
   * an honestly-shaped but hollow "0 results" response that looks like a
   * successful run. Build the real collection from the already-loaded lens
   * data and dispatch straight through `/api/lens/run` with the
   * `{ artifact: { data: {...} } }` envelope the dispatch peels into both
   * `artifact.data` and `params` (see server/lib/lens-input-normalize.js) —
   * the same pattern RevenueRetentionPanel already uses correctly.
   */
  const runReport = async (action: string) => {
    setReportBusy(action);
    try {
      let payload: Record<string, unknown> = {};
      if (action === 'dailyCloseReport') {
        payload = {
          appointments: appointments.map(a => {
            const d = a.data as unknown as AppointmentData;
            return { date: d.date, completedAt: d.date, status: a.meta.status, price: d.price ?? 0, provider: d.provider || 'Unknown' };
          }),
          productsSold: [],
          date: calendarDateKey(),
        };
      } else if (action === 'commissionCalc') {
        payload = {
          sales: transactions.map(t => {
            const d = t.data as unknown as TransactionData;
            return { amount: d.total ?? 0, salesperson: d.staffMember || 'Unassigned', description: (d.services || []).join(', ') || d.paymentMethod };
          }),
        };
      } else if (action === 'clientRetentionReport') {
        payload = {
          clients: clients.map(c => {
            const d = c.data as unknown as ClientData;
            return { name: c.title, clientId: c.id, visits: d.visitHistory ?? 0, totalRevenue: d.totalSpend ?? 0, lastVisit: d.lastVisit };
          }),
        };
      } else if (action === 'supplyCheck') {
        payload = {
          materials: products.map(p => {
            const d = p.data as unknown as ProductData;
            return { name: p.title, currentStock: d.stockLevel ?? 0, reorderPoint: d.reorderLevel ?? DEFAULT_REORDER_LEVEL, supplier: d.supplier || '' };
          }),
        };
      } else if (action === 'scheduleOptimize') {
        payload = {
          appointments: appointments.filter(a => a.meta.status !== 'cancelled').map(a => {
            const d = a.data as unknown as AppointmentData;
            const start = d.date && d.time ? new Date(`${d.date}T${d.time}`) : null;
            const end = start ? new Date(start.getTime() + (d.duration || 30) * 60000) : null;
            return { client: d.clientName, serviceType: d.serviceType, time: start ? start.toISOString() : d.date, endTime: end ? end.toISOString() : undefined };
          }),
        };
      } else if (action === 'reminderGenerate') {
        payload = {
          appointments: [
            ...appointments.filter(a => a.meta.status === 'booked' || a.meta.status === 'confirmed').map(a => {
              const d = a.data as unknown as AppointmentData;
              // services-007 caveat: generation now persists a scheduled
              // record per appointment, so the payload carries the
              // appointment id (the record's dedupe key) and the linked
              // client record's contact (the record's destination).
              const linked = d.clientId ? clients.find(c => c.id === d.clientId) : undefined;
              const cd = linked?.data as unknown as ClientData | undefined;
              return {
                id: a.id,
                date: d.date && d.time ? `${d.date}T${d.time}` : d.date,
                serviceType: d.serviceType, provider: d.provider, client: d.clientName,
                email: cd?.email || '', phone: cd?.phone || '',
              };
            }),
            // services-007: the generator previously read the Desk book
            // only — a suite booking (Booking Grid / self-booking) inside
            // the window was invisible to it, so it returned 0 and the
            // panel blamed the window ("none are due in that window")
            // while the booking sat inside it. The dashboard stats
            // already union both books; the reminder report does too.
            ...suiteBookings
              .filter(b => b.status === 'booked' || b.status === 'confirmed')
              .map(b => ({
                id: b.id,
                date: b.date && b.time ? `${b.date}T${b.time}` : b.date,
                serviceType: b.service, provider: b.staff, client: b.client,
                email: b.contact?.email || '', phone: b.contact?.phone || '',
              })),
          ],
          hoursAhead: 24,
        };
      }
      const r = await lensRun<Record<string, unknown>>('services', action, { artifact: { data: payload } });
      if (!r.data.ok) { setActionResult({ message: `Action failed: ${r.data.error || 'Unknown error'}` }); }
      else { setActionResult(r.data.result); }
    } catch (e) {
      setActionResult({ message: `Action failed: ${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setReportBusy(null);
    }
  };

  const renderStatusBadge = (status: string) => {
    const color = STATUS_COLORS[status] || 'gray-400';
    return <span className={ds.badge(color)}>{status.replace(/_/g, ' ')}</span>;
  };

  /* ---- dashboard stats ---- */
  const dashboardStats = useMemo(() => {
    // Today's appointments across BOTH books: Desk records dated today in an
    // upcoming lifecycle state, plus today's suite bookings. (Before the
    // union this counted every Desk appointment ever booked/confirmed —
    // no date filter — and never saw the suite's book at all.)
    const todayKey = calendarDateKey();
    const deskToday = appointments.filter(i => {
      const d = i.data as unknown as AppointmentData;
      return d.date === todayKey && ['booked', 'confirmed', 'in_progress'].includes(i.meta.status as string);
    }).length;
    const suiteToday = suiteBookings.filter(b => b.date === todayKey && b.status === 'booked').length;
    const todaysAppts = deskToday + suiteToday;

    const revenueToday = transactions.reduce((sum, i) => {
      const d = i.data as unknown as TransactionData;
      return d.date === todayKey ? sum + (d.total || 0) : sum;
    }, 0);

    const noShowRate = (() => {
      if (appointments.length === 0) return null;
      const noShows = appointments.filter(i => i.meta.status === 'no_show').length;
      return Math.round((noShows / appointments.length) * 100);
    })();

    const topServices = (() => {
      const counts: Record<string, number> = {};
      appointments.forEach(i => {
        const d = i.data as unknown as AppointmentData;
        if (d.serviceType) counts[d.serviceType] = (counts[d.serviceType] || 0) + 1;
      });
      return Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 5);
    })();

    const staffUtilization = staff.map(s => {
      const d = s.data as unknown as StaffMemberData;
      return { name: s.title, bookings: d.bookingsThisMonth || 0, revenue: d.revenueThisMonth || 0, retention: d.retentionRate || 0 };
    }).sort((a, b) => b.revenue - a.revenue);

    const productSales = products.reduce((sum, i) => {
      const d = i.data as unknown as ProductData;
      return sum + (d.salesVelocity || 0) * (d.retailPrice || 0);
    }, 0);

    const lowStock = products.filter(i => isLowStock(i.data as unknown as ProductData)).length;

    const deskClientKeys = new Set(clients.map(c => normalizeClientKey(c.title)));
    const totalClients = clients.length + suiteProfiles.filter(p => !deskClientKeys.has(p.clientKey)).length;
    const totalServices = serviceItems.length;

    return { todaysAppts, revenueToday, noShowRate, topServices, staffUtilization, productSales, lowStock, totalClients, totalServices };
  }, [appointments, transactions, staff, products, clients, serviceItems, suiteBookings, suiteProfiles]);

  /* ================================================================ */
  /*  Form fields                                                      */
  /* ================================================================ */

  const renderFormFields = () => {
    switch (currentType) {
      case 'Appointment':
        return (
          <>
            <div>
              <label className={ds.label}>Client Record (links this appointment for reminders)</label>
              <select className={ds.select} value={(formData.clientId as string) || ''} onChange={e => {
                const c = clients.find(x => x.id === e.target.value);
                if (c) {
                  const cd = c.data as unknown as ClientData;
                  setFormData({ ...formData, clientId: c.id, clientName: c.title, clientUserId: cd.userId || '' });
                } else {
                  setFormData({ ...formData, clientId: '', clientUserId: '' });
                }
              }}>
                <option value="">No linked client (walk-in)</option>
                {clients.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select>
              {(formData.clientId as string) && (
                <p className={ds.textMuted}>{(formData.clientUserId as string)
                  ? 'Reminders can DM this client — their Concord user ID is on the client record.'
                  : 'This client has no Concord user ID yet — add it on the Clients tab to enable DM reminders for this appointment.'}</p>
              )}
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Client Name</label><input className={ds.input} value={(formData.clientName as string) || ''} onChange={e => setFormData({ ...formData, clientName: e.target.value })} /></div>
              <div><label className={ds.label}>Service Type</label><input className={ds.input} value={(formData.serviceType as string) || ''} onChange={e => setFormData({ ...formData, serviceType: e.target.value })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Provider</label><input className={ds.input} value={(formData.provider as string) || ''} onChange={e => setFormData({ ...formData, provider: e.target.value })} /></div>
              <div><label className={ds.label}>Duration (min)</label><input type="number" className={ds.input} value={(formData.duration as number) || ''} onChange={e => setFormData({ ...formData, duration: parseInt(e.target.value) || 0 })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Date</label><input type="date" className={ds.input} value={(formData.date as string) || ''} onChange={e => setFormData({ ...formData, date: e.target.value })} /></div>
              <div><label className={ds.label}>Time</label><input type="time" className={ds.input} value={(formData.time as string) || ''} onChange={e => setFormData({ ...formData, time: e.target.value })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Price ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.price as number) || ''} onChange={e => setFormData({ ...formData, price: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>No-Show Count</label><input type="number" className={ds.input} value={(formData.noShowCount as number) || ''} onChange={e => setFormData({ ...formData, noShowCount: parseInt(e.target.value) || 0 })} /></div>
            </div>
            <div className="flex items-center gap-4">
              <label className="flex items-center gap-2 text-sm text-gray-300">
                <input type="checkbox" checked={(formData.recurring as boolean) || false} onChange={e => setFormData({ ...formData, recurring: e.target.checked })} />
                Recurring Appointment
              </label>
              <label className="flex items-center gap-2 text-sm text-gray-300">
                <input type="checkbox" checked={(formData.reminderSent as boolean) || false} onChange={e => setFormData({ ...formData, reminderSent: e.target.checked })} />
                Reminder Sent
              </label>
            </div>
            {(formData.recurring as boolean) && (
              <div><label className={ds.label}>Frequency</label><select className={ds.select} value={(formData.recurringFrequency as string) || 'weekly'} onChange={e => setFormData({ ...formData, recurringFrequency: e.target.value })}><option value="weekly">Weekly</option><option value="biweekly">Biweekly</option><option value="monthly">Monthly</option></select></div>
            )}
            <div><label className={ds.label}>Notes</label><DraftedTextarea lensId="services" draftKey="appt_notes" initial={(formData.notes as string) || ''} onValueChange={(v) => setFormData({ ...formData, notes: v })} className={ds.textarea} rows={2} /></div>
          </>
        );
      case 'Client':
        return (
          <>
            <div>
              <label className={ds.label}>Concord User ID (optional — enables DM reminders for this client&apos;s appointments)</label>
              <input className={ds.input} value={(formData.userId as string) || ''} onChange={e => setFormData({ ...formData, userId: e.target.value })} placeholder="The client's Concord account ID" />
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Phone</label><input className={ds.input} value={(formData.phone as string) || ''} onChange={e => setFormData({ ...formData, phone: e.target.value })} placeholder="555-0100" /></div>
              <div><label className={ds.label}>Email</label><input type="email" className={ds.input} value={(formData.email as string) || ''} onChange={e => setFormData({ ...formData, email: e.target.value })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Birthday</label><input type="date" className={ds.input} value={(formData.birthday as string) || ''} onChange={e => setFormData({ ...formData, birthday: e.target.value })} /></div>
              <div><label className={ds.label}>Last Visit</label><input type="date" className={ds.input} value={(formData.lastVisit as string) || ''} onChange={e => setFormData({ ...formData, lastVisit: e.target.value })} /></div>
            </div>
            <div className={ds.grid3}>
              <div><label className={ds.label}>Total Visits</label><input type="number" className={ds.input} value={(formData.visitHistory as number) || ''} onChange={e => setFormData({ ...formData, visitHistory: parseInt(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Total Spend ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.totalSpend as number) || ''} onChange={e => setFormData({ ...formData, totalSpend: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Loyalty Points</label><input type="number" className={ds.input} value={(formData.loyaltyPoints as number) || ''} onChange={e => setFormData({ ...formData, loyaltyPoints: parseInt(e.target.value) || 0 })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Preferred Provider</label><input className={ds.input} value={(formData.preferredProvider as string) || ''} onChange={e => setFormData({ ...formData, preferredProvider: e.target.value })} /></div>
              <div><label className={ds.label}>Referral Source</label><input className={ds.input} value={(formData.referralSource as string) || ''} onChange={e => setFormData({ ...formData, referralSource: e.target.value })} placeholder="Walk-in, Google, Referral..." /></div>
            </div>
            <div><label className={ds.label}>Preferences</label><DraftedTextarea lensId="services" draftKey="client_preferences" initial={(formData.preferences as string) || ''} onValueChange={(v) => setFormData({ ...formData, preferences: v })} className={ds.textarea} rows={2} placeholder="Color preferences, style notes..." /></div>
            <div><label className={ds.label}>Allergies / Sensitivities</label><input className={ds.input} value={(formData.allergies as string) || ''} onChange={e => setFormData({ ...formData, allergies: e.target.value })} /></div>
            <div><label className={ds.label}>Notes</label><DraftedTextarea lensId="services" draftKey="client_notes" initial={(formData.notes as string) || ''} onValueChange={(v) => setFormData({ ...formData, notes: v })} className={ds.textarea} rows={2} /></div>
          </>
        );
      case 'ServiceItem':
        return (
          <>
            <div className={ds.grid3}>
              <div><label className={ds.label}>Category</label><select className={ds.select} value={(formData.category as string) || 'Hair'} onChange={e => setFormData({ ...formData, category: e.target.value })}>{SERVICE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
              <div><label className={ds.label}>Duration (min)</label><input type="number" className={ds.input} value={(formData.duration as number) || ''} onChange={e => setFormData({ ...formData, duration: parseInt(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Price ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.price as number) || ''} onChange={e => setFormData({ ...formData, price: parseFloat(e.target.value) || 0 })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Required Staff</label><input className={ds.input} value={(formData.requiredStaff as string) || ''} onChange={e => setFormData({ ...formData, requiredStaff: e.target.value })} placeholder="Stylist, Colorist..." /></div>
              <div><label className={ds.label}>Required Equipment</label><input className={ds.input} value={(formData.requiredEquipment as string) || ''} onChange={e => setFormData({ ...formData, requiredEquipment: e.target.value })} /></div>
            </div>
            <div><label className={ds.label}>Add-on Services (comma-separated)</label><input className={ds.input} value={((formData.addOns as string[]) || []).join(', ')} onChange={e => setFormData({ ...formData, addOns: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} placeholder="Deep Conditioning, Blow Dry..." /></div>
            <div><label className={ds.label}>Package Deals (comma-separated)</label><input className={ds.input} value={((formData.packageDeals as string[]) || []).join(', ')} onChange={e => setFormData({ ...formData, packageDeals: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} placeholder="Bridal Package, Color + Cut..." /></div>
            <div><label className={ds.label}>Description</label><DraftedTextarea lensId="services" draftKey="service_item_description" initial={(formData.description as string) || ''} onValueChange={(v) => setFormData({ ...formData, description: v })} className={ds.textarea} rows={2} /></div>
            <label className="flex items-center gap-2 text-sm text-gray-300">
              <input type="checkbox" checked={(formData.isActive as boolean) !== false} onChange={e => setFormData({ ...formData, isActive: e.target.checked })} />
              Active Service
            </label>
          </>
        );
      case 'StaffMember':
        return (
          <>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Role</label><select className={ds.select} value={(formData.role as string) || 'Stylist'} onChange={e => setFormData({ ...formData, role: e.target.value })}>{STAFF_ROLES.map(r => <option key={r} value={r}>{r}</option>)}</select></div>
              <div><label className={ds.label}>Hire Date</label><input type="date" className={ds.input} value={(formData.hireDate as string) || ''} onChange={e => setFormData({ ...formData, hireDate: e.target.value })} /></div>
            </div>
            <div><label className={ds.label}>Skills (comma-separated)</label><input className={ds.input} value={((formData.skills as string[]) || []).join(', ')} onChange={e => setFormData({ ...formData, skills: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} placeholder="Color, Cut, Highlights..." /></div>
            <div><label className={ds.label}>Schedule / Availability</label><input className={ds.input} value={(formData.schedule as string) || ''} onChange={e => setFormData({ ...formData, schedule: e.target.value })} placeholder="Mon-Fri 9am-5pm" /></div>
            <div className={ds.grid3}>
              <div><label className={ds.label}>Commission (%)</label><input type="number" className={ds.input} value={(formData.commissionRate as number) || ''} onChange={e => setFormData({ ...formData, commissionRate: parseInt(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Bookings This Month</label><input type="number" className={ds.input} value={(formData.bookingsThisMonth as number) || ''} onChange={e => setFormData({ ...formData, bookingsThisMonth: parseInt(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Revenue This Month ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.revenueThisMonth as number) || ''} onChange={e => setFormData({ ...formData, revenueThisMonth: parseFloat(e.target.value) || 0 })} /></div>
            </div>
            <div><label className={ds.label}>Retention Rate (%)</label><input type="number" className={ds.input} value={(formData.retentionRate as number) || ''} onChange={e => setFormData({ ...formData, retentionRate: parseInt(e.target.value) || 0 })} /></div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Phone</label><input className={ds.input} value={(formData.phone as string) || ''} onChange={e => setFormData({ ...formData, phone: e.target.value })} /></div>
              <div><label className={ds.label}>Email</label><input type="email" className={ds.input} value={(formData.email as string) || ''} onChange={e => setFormData({ ...formData, email: e.target.value })} /></div>
            </div>
            <div><label className={ds.label}>Bio</label><DraftedTextarea lensId="services" draftKey="staff_bio" initial={(formData.bio as string) || ''} onValueChange={(v) => setFormData({ ...formData, bio: v })} className={ds.textarea} rows={2} /></div>
          </>
        );
      case 'Transaction':
        return (
          <>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Client Name</label><input className={ds.input} value={(formData.clientName as string) || ''} onChange={e => setFormData({ ...formData, clientName: e.target.value })} /></div>
              <div><label className={ds.label}>Staff Member</label><input className={ds.input} value={(formData.staffMember as string) || ''} onChange={e => setFormData({ ...formData, staffMember: e.target.value })} /></div>
            </div>
            <div><label className={ds.label}>Services (comma-separated)</label><input className={ds.input} value={((formData.services as string[]) || []).join(', ')} onChange={e => setFormData({ ...formData, services: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} /></div>
            <div><label className={ds.label}>Products (comma-separated)</label><input className={ds.input} value={((formData.products as string[]) || []).join(', ')} onChange={e => setFormData({ ...formData, products: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })} /></div>
            <div className={ds.grid4}>
              <div><label className={ds.label}>Subtotal ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.subtotal as number) || ''} onChange={e => setFormData({ ...formData, subtotal: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Tax ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.tax as number) || ''} onChange={e => setFormData({ ...formData, tax: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Tip ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.tip as number) || ''} onChange={e => setFormData({ ...formData, tip: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Discount ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.discount as number) || ''} onChange={e => setFormData({ ...formData, discount: parseFloat(e.target.value) || 0 })} /></div>
            </div>
            <div className={ds.grid3}>
              <div><label className={ds.label}>Total ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.total as number) || ''} onChange={e => setFormData({ ...formData, total: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Payment Method</label><select className={ds.select} value={(formData.paymentMethod as string) || 'credit'} onChange={e => setFormData({ ...formData, paymentMethod: e.target.value })}>{PAYMENT_METHODS.map(m => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}</select></div>
              <div><label className={ds.label}>Discount Code</label><input className={ds.input} value={(formData.discountCode as string) || ''} onChange={e => setFormData({ ...formData, discountCode: e.target.value })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Date</label><input type="date" className={ds.input} value={(formData.date as string) || ''} onChange={e => setFormData({ ...formData, date: e.target.value })} /></div>
              <div><label className={ds.label}>Receipt #</label><input className={ds.input} value={(formData.receiptNumber as string) || ''} onChange={e => setFormData({ ...formData, receiptNumber: e.target.value })} placeholder="RCP-0001" /></div>
            </div>
          </>
        );
      case 'Product':
        return (
          <>
            <div className={ds.grid2}>
              <div><label className={ds.label}>SKU</label><input className={ds.input} value={(formData.sku as string) || ''} onChange={e => setFormData({ ...formData, sku: e.target.value })} placeholder="SKU-0001" /></div>
              <div><label className={ds.label}>Category</label><select className={ds.select} value={(formData.category as string) || 'Hair Care'} onChange={e => setFormData({ ...formData, category: e.target.value })}>{PRODUCT_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Cost Price ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.costPrice as number) || ''} onChange={e => setFormData({ ...formData, costPrice: parseFloat(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Retail Price ($)</label><input type="number" step="0.01" className={ds.input} value={(formData.retailPrice as number) || ''} onChange={e => setFormData({ ...formData, retailPrice: parseFloat(e.target.value) || 0 })} /></div>
            </div>
            <div className={ds.grid3}>
              <div><label className={ds.label}>Stock Level</label><input type="number" className={ds.input} value={(formData.stockLevel as number) || ''} onChange={e => setFormData({ ...formData, stockLevel: parseInt(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Reorder Level</label><input type="number" className={ds.input} value={(formData.reorderLevel as number) || ''} onChange={e => setFormData({ ...formData, reorderLevel: parseInt(e.target.value) || 0 })} /></div>
              <div><label className={ds.label}>Sales Velocity (units/mo)</label><input type="number" step="0.1" className={ds.input} value={(formData.salesVelocity as number) || ''} onChange={e => setFormData({ ...formData, salesVelocity: parseFloat(e.target.value) || 0 })} /></div>
            </div>
            <div className={ds.grid2}>
              <div><label className={ds.label}>Supplier</label><input className={ds.input} value={(formData.supplier as string) || ''} onChange={e => setFormData({ ...formData, supplier: e.target.value })} /></div>
              <div><label className={ds.label}>Last Restocked</label><input type="date" className={ds.input} value={(formData.lastRestocked as string) || ''} onChange={e => setFormData({ ...formData, lastRestocked: e.target.value })} /></div>
            </div>
            <div><label className={ds.label}>Description</label><DraftedTextarea lensId="services" draftKey="inventory_description" initial={(formData.description as string) || ''} onValueChange={(v) => setFormData({ ...formData, description: v })} className={ds.textarea} rows={2} /></div>
          </>
        );
      default:
        return null;
    }
  };

  /* ================================================================ */
  /*  Card renderer                                                    */
  /* ================================================================ */

  const renderCard = (item: LensItem<ArtifactDataUnion>) => {
    const d = item.data as unknown as Record<string, unknown>;
    return (
      <div key={item.id} className={ds.panelHover} onClick={() => openEdit(item)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
        <div className={ds.sectionHeader}>
          <h3 className={cn(ds.heading3, 'line-clamp-1')}>{item.title}</h3>
          {renderStatusBadge(item.meta.status)}
        </div>

        <div className="mt-2 space-y-1">
          {currentType === 'Appointment' && (
            <>
              <p className={ds.textMuted}><Users className="w-3 h-3 inline mr-1" />{d.clientName as string} with {d.provider as string}</p>
              <p className={ds.textMuted}><Sparkles className="w-3 h-3 inline mr-1" />{d.serviceType as string}</p>
              <p className={ds.textMuted}><Calendar className="w-3 h-3 inline mr-1" />{d.date as string} at {d.time as string}</p>
              <div className="flex items-center gap-3 text-xs">
                <span className={ds.textMuted}><Clock className="w-3 h-3 inline mr-1" />{d.duration as number}min</span>
                {(d.price as number) > 0 && <span className="text-green-400 font-bold">${d.price as number}</span>}
              </div>
              {Boolean(d.recurring) && <span className={ds.badge('neon-cyan')}><Repeat className="w-3 h-3" /> {d.recurringFrequency as string}</span>}
              {Boolean(d.reminderSent) && <span className={ds.badge('blue-400')}><Bell className="w-3 h-3" /> Sent</span>}
              {(d.noShowCount as number) > 0 && <span className={ds.badge('red-400')}>No-shows: {d.noShowCount as number}</span>}
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setDockAppointmentId(item.id); }}
                className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-pink-500/15 text-pink-300 hover:bg-pink-500/25 transition-colors"
              >
                <Zap className="w-3 h-3" /> Actions
              </button>
            </>
          )}

          {currentType === 'Client' && (
            <>
              {Boolean(d.phone) && <p className={ds.textMuted}><Phone className="w-3 h-3 inline mr-1" />{d.phone as string}</p>}
              {Boolean(d.email) && <p className={ds.textMuted}><Mail className="w-3 h-3 inline mr-1" />{d.email as string}</p>}
              <div className="flex items-center gap-3 text-xs">
                <span className={ds.badge('blue-400')}>{d.visitHistory as number} visits</span>
                <span className="text-green-400 font-bold">${(d.totalSpend as number)?.toLocaleString()}</span>
                {(d.loyaltyPoints as number) > 0 && <span className={ds.badge('yellow-400')}><Star className="w-3 h-3" /> {d.loyaltyPoints as number}pts</span>}
              </div>
              {Boolean(d.preferredProvider) && <p className={cn(ds.textMuted, 'text-xs')}><Heart className="w-3 h-3 inline mr-1" />Prefers: {d.preferredProvider as string}</p>}
              {Boolean(d.birthday) && <p className={cn(ds.textMuted, 'text-xs')}><Gift className="w-3 h-3 inline mr-1" />{d.birthday as string}</p>}
              {Boolean(d.allergies) && <p className="text-orange-400 text-xs"><AlertTriangle className="w-3 h-3 inline mr-1" />{d.allergies as string}</p>}
            </>
          )}

          {currentType === 'ServiceItem' && (
            <>
              {Boolean(d.category) && <span className={ds.badge('purple-400')}>{d.category as string}</span>}
              <div className="flex items-center gap-3 text-xs mt-1">
                {(d.price as number) > 0 && <span className="text-green-400 font-bold">${d.price as number}</span>}
                <span className={ds.textMuted}><Clock className="w-3 h-3 inline mr-1" />{d.duration as number}min</span>
              </div>
              {Boolean(d.requiredStaff) && <p className={cn(ds.textMuted, 'text-xs')}>Staff: {d.requiredStaff as string}</p>}
              {(d.addOns as string[])?.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">{(d.addOns as string[]).map(a => <span key={a} className={ds.badge('cyan-400')}>{a}</span>)}</div>
              )}
              {(d.packageDeals as string[])?.length > 0 && (
                <div className="flex flex-wrap gap-1 mt-1">{(d.packageDeals as string[]).map(p => <span key={p} className={ds.badge('yellow-400')}><Tag className="w-2.5 h-2.5" />{p}</span>)}</div>
              )}
            </>
          )}

          {currentType === 'StaffMember' && (
            <>
              <p className="text-purple-400 font-medium">{d.role as string}</p>
              {(d.skills as string[])?.length > 0 && (
                <div className="flex flex-wrap gap-1">{(d.skills as string[]).map(s => <span key={s} className={ds.badge('cyan-400')}>{s}</span>)}</div>
              )}
              {Boolean(d.schedule) && <p className={cn(ds.textMuted, 'text-xs')}><Clock className="w-3 h-3 inline mr-1" />{d.schedule as string}</p>}
              <div className="flex items-center gap-3 text-xs mt-1">
                <span className={ds.textMuted}>{d.bookingsThisMonth as number} bookings</span>
                <span className="text-green-400 font-bold">${(d.revenueThisMonth as number)?.toLocaleString()}</span>
                <span className={cn(ds.textMono, 'text-xs')}>{d.commissionRate as number}% comm</span>
              </div>
              {(d.retentionRate as number) > 0 && <p className={cn(ds.textMuted, 'text-xs')}>Retention: {d.retentionRate as number}%</p>}
            </>
          )}

          {currentType === 'Transaction' && (
            <>
              <p className={ds.textMuted}>{d.clientName as string} | {d.staffMember as string}</p>
              {(d.services as string[])?.length > 0 && (
                <div className="flex flex-wrap gap-1">{(d.services as string[]).map(s => <span key={s} className={ds.badge('blue-400')}>{s}</span>)}</div>
              )}
              {(d.products as string[])?.length > 0 && (
                <div className="flex flex-wrap gap-1">{(d.products as string[]).map(p => <span key={p} className={ds.badge('green-400')}>{p}</span>)}</div>
              )}
              <div className="flex items-center gap-3 text-xs mt-1">
                <span className="text-green-400 font-bold text-sm">${d.total as number}</span>
                {Boolean(d.paymentMethod) && <span className={ds.badge('gray-400')}>{(d.paymentMethod as string).replace(/_/g, ' ')}</span>}
                {(d.tip as number) > 0 && <span className={ds.textMuted}>Tip: ${d.tip as number}</span>}
                {(d.discount as number) > 0 && <span className="text-red-400">-${d.discount as number}</span>}
              </div>
              {Boolean(d.receiptNumber) && <p className={cn(ds.textMono, 'text-xs text-gray-400')}>{d.receiptNumber as string}</p>}
            </>
          )}

          {currentType === 'Product' && (
            <>
              <p className={cn(ds.textMono, 'text-xs text-gray-400')}>{d.sku as string}</p>
              {Boolean(d.category) && <span className={ds.badge('purple-400')}>{d.category as string}</span>}
              <div className="flex items-center gap-3 text-xs mt-1">
                <span className={ds.textMuted}>Cost: ${d.costPrice as number}</span>
                <span className="text-green-400 font-bold">Retail: ${d.retailPrice as number}</span>
              </div>
              <div className="flex items-center gap-3 text-xs">
                <span className={cn((d.stockLevel as number) <= (d.reorderLevel as number) ? 'text-red-400' : 'text-white')}>
                  Stock: {d.stockLevel as number}
                </span>
                <span className={ds.textMuted}>Reorder at: {d.reorderLevel as number}</span>
                <span className={ds.textMuted}>{d.salesVelocity as number}/mo</span>
              </div>
              {(d.stockLevel as number) <= (d.reorderLevel as number) && (
                <span className={ds.badge('red-400')}><AlertTriangle className="w-3 h-3" /> Low Stock</span>
              )}
            </>
          )}
        </div>

        <div className="mt-3 flex items-center gap-2 pt-2 border-t border-lattice-border">
          <button className={cn(ds.btnGhost, ds.btnSmall)} onClick={e => { e.stopPropagation(); openEdit(item); }}><Edit3 className="w-3.5 h-3.5" /> Edit</button>
          <button className={cn(ds.btnDanger, ds.btnSmall)} onClick={e => { e.stopPropagation(); handleDelete(item.id); }}><Trash2 className="w-3.5 h-3.5" /> Delete</button>
        </div>
      </div>
    );
  };

  /* ================================================================ */
  /*  Dashboard                                                        */
  /* ================================================================ */

  const renderDashboard = () => (
    <div className="space-y-6">
      <div className={ds.grid4}>
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-2"><CalendarCheck className="w-5 h-5 text-blue-400" /><span className={ds.textMuted}>Today&apos;s Appointments</span></div>
          <p className="text-3xl font-bold text-white">{dashboardStats.todaysAppts}</p>
          <p className={ds.textMuted}>Booked &amp; confirmed</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-2"><DollarSign className="w-5 h-5 text-green-400" /><span className={ds.textMuted}>Revenue Today</span></div>
          <p className="text-3xl font-bold text-green-400">${dashboardStats.revenueToday.toLocaleString()}</p>
          <p className={ds.textMuted}>From transactions</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-2"><AlertTriangle className="w-5 h-5 text-red-400" /><span className={ds.textMuted}>No-Show Rate</span></div>
          <p className={cn(dashboardStats.noShowRate === null ? 'text-base font-medium text-gray-400' : 'text-3xl font-bold', dashboardStats.noShowRate !== null && dashboardStats.noShowRate > 10 ? 'text-red-400' : 'text-white')}>{dashboardStats.noShowRate === null ? 'No bookings yet' : `${dashboardStats.noShowRate}%`}</p>
          <p className={ds.textMuted}>All-time average</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-2"><ShoppingBag className="w-5 h-5 text-purple-400" /><span className={ds.textMuted}>Product Sales</span></div>
          <p className="text-3xl font-bold text-purple-400">${dashboardStats.productSales.toLocaleString()}</p>
          <p className={cn(ds.textMuted, dashboardStats.lowStock > 0 ? 'text-red-400' : '')}>{dashboardStats.lowStock} low stock alerts</p>
        </div>
      </div>

      {/* Client & Service counts */}
      <div className={ds.grid2}>
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-2"><Users className="w-5 h-5 text-neon-cyan" /><span className={ds.textMuted}>Total Clients</span></div>
          <p className="text-3xl font-bold text-neon-cyan">{dashboardStats.totalClients}</p>
          <p className={ds.textMuted}>Registered clients</p>
        </div>
        <div className={ds.panel}>
          <div className="flex items-center gap-2 mb-2"><Sparkles className="w-5 h-5 text-pink-400" /><span className={ds.textMuted}>Service Menu</span></div>
          <p className="text-3xl font-bold text-pink-400">{dashboardStats.totalServices}</p>
          <p className={ds.textMuted}>Available services</p>
        </div>
      </div>

      {/* Top services */}
      <div className={ds.panel}>
        <h3 className={cn(ds.heading3, 'mb-3')}>Top Services</h3>
        {dashboardStats.topServices.length === 0 ? (
          <p className={ds.textMuted}>No service data yet.</p>
        ) : (
          <div className="space-y-2">
            {dashboardStats.topServices.map(([name, count]) => (
              <div key={name} className="flex items-center gap-3">
                <span className="w-40 text-sm text-gray-300 truncate">{name}</span>
                <div className="flex-1 h-2 bg-lattice-elevated rounded-full overflow-hidden">
                  <div
                    className="h-full bg-pink-400 rounded-full transition-all"
                    style={{ width: `${dashboardStats.topServices.length > 0 ? (count / dashboardStats.topServices[0][1]) * 100 : 0}%` }}
                  />
                </div>
                <span className={cn(ds.textMono, 'w-8 text-right')}>{count}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Staff utilization */}
      <div className={ds.panel}>
        <h3 className={cn(ds.heading3, 'mb-3')}>Staff Performance</h3>
        {dashboardStats.staffUtilization.length === 0 ? (
          <p className={ds.textMuted}>No staff data yet.</p>
        ) : (
          <div className="space-y-3">
            {dashboardStats.staffUtilization.slice(0, 5).map(s => (
              <div key={s.name} className="flex items-center gap-4 p-3 rounded-lg bg-lattice-elevated/30">
                <div className="w-10 h-10 rounded-full bg-purple-500/20 flex items-center justify-center text-purple-400 font-bold">
                  {s.name[0]}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{s.name}</p>
                  <p className={ds.textMuted}>{s.bookings} bookings | {s.retention}% retention</p>
                </div>
                <p className="text-green-400 font-bold">${s.revenue.toLocaleString()}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Recent appointments */}
      <div className={ds.panel}>
        <h3 className={cn(ds.heading3, 'mb-3')}>Recent Appointments</h3>
        <div className="space-y-2">
          {appointments.slice(0, 5).map(item => {
            const d = item.data as unknown as AppointmentData;
            return (
              <div key={item.id} className="flex items-center justify-between p-3 rounded-lg bg-lattice-elevated/30 hover:bg-lattice-elevated/50 transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-white truncate">{item.title}</p>
                  <p className={cn(ds.textMuted, 'text-xs')}>{d.clientName} | {d.date} {d.time}</p>
                </div>
                {renderStatusBadge(item.meta.status)}
              </div>
            );
          })}
          {appointments.length === 0 && <p className={ds.textMuted}>No appointments yet.</p>}
        </div>
      </div>
    </div>
  );

  /* ================================================================ */
  /*  Main render                                                      */
  /* ================================================================ */

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <div className="text-center space-y-3">
          <div className="w-8 h-8 border-2 border-neon-cyan border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm text-gray-400">Loading...</p>
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex items-center justify-center h-full p-8">
        <ErrorState error={error?.message} onRetry={refetch} />
      </div>
    );
  }

  return (
    <div data-lens-theme="services" className={ds.pageContainer}>
      {/* Header */}
      <header className={ds.sectionHeader}>
        <div className="flex items-center gap-3">
          {embedded ? (
            <h2 className="rl-display text-2xl font-semibold text-white">Bookings desk</h2>
          ) : (
            <>
              <Scissors className="w-8 h-8 text-pink-400" />
              <div>
                <h1 className={ds.heading1}>Service Business</h1>
                <p className={ds.textMuted}>Appointments, clients, service menu, staff, point-of-sale &amp; inventory</p>
              </div>
            </>
          )}

      {/* Real-time Enhancement Toolbar */}
      <div className="flex items-center gap-2 flex-wrap">
        {!embedded && <DTUExportButton domain="services" data={realtimeData || {}} compact />}
        {realtimeAlerts.length > 0 && (
          <span className="text-xs px-2 py-0.5 rounded bg-yellow-500/10 text-yellow-400">
            {realtimeAlerts.length} alert{realtimeAlerts.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCloseDayModal(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 transition-colors text-sm font-semibold"
            title="End of day close — Square-style register close"
          >
            <Receipt className="w-4 h-4" /> Close day
          </button>
          {mode !== 'Dashboard' && (
            <button onClick={openNew} className={ds.btnPrimary}>
              <Plus className="w-4 h-4" /> New {currentType}
            </button>
          )}
        </div>
      </header>


      {/* AI Actions */}

      {/* Quick Stats Row — FIX-services-007: business labels for business numbers (was Healthy / Avg Uptime / Endpoints). */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0 * 0.05 }} className={ds.panel + ' flex items-center gap-3'}>
          <Scissors className="w-5 h-5 text-pink-400" />
          <div>
            <p className="text-lg font-bold text-white">{serviceItems.length}</p>
            <p className="text-xs text-gray-400">Services</p>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 1 * 0.05 }} className={ds.panel + ' flex items-center gap-3'}>
          <Activity className="w-5 h-5 text-green-400" />
          <div>
            <p className="text-lg font-bold text-white">{appointments.filter(a => a.meta.status !== 'cancelled' && a.meta.status !== 'no_show').length + suiteBookings.filter(b => b.status === 'booked').length}</p>
            <p className="text-xs text-gray-400">Active bookings</p>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 2 * 0.05 }} className={ds.panel + ' flex items-center gap-3'}>
          <TrendingUp className="w-5 h-5 text-blue-400" />
          <div>
            <p className="text-lg font-bold text-white">{dashboardStats.noShowRate === null ? 'No bookings yet' : `${(100 - dashboardStats.noShowRate).toFixed(0)}%`}</p>
            <p className="text-xs text-gray-400">Show-up rate</p>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 3 * 0.05 }} className={ds.panel + ' flex items-center gap-3'}>
          <UserCheck className="w-5 h-5 text-purple-400" />
          <div>
            <p className="text-lg font-bold text-white">{staff.length}</p>
            <p className="text-xs text-gray-400">Staff</p>
          </div>
        </motion.div>
      </div>

      {/* Tabs */}
      <nav aria-label="Desk sections" className="flex items-center gap-2 border-b border-lattice-border pb-4 flex-wrap">
        {MODE_TABS.map(tab => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              onClick={() => { setMode(tab.id); setStatusFilter('all'); setSearchQuery(''); }}
              aria-current={mode === tab.id ? 'page' : undefined}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-lg transition-colors whitespace-nowrap',
                mode === tab.id
                  ? 'bg-pink-400/20 text-pink-400'
                  : 'text-gray-400 hover:text-white hover:bg-lattice-elevated'
              )}
            >
              <Icon className="w-4 h-4" /> {tab.id}
            </button>
          );
        })}
      </nav>

      {/* Search / Filter */}
      {mode !== 'Dashboard' && (
        <div className="flex items-center gap-3 flex-wrap">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input ref={searchInputRef} className={cn(ds.input, 'pl-10')} aria-label={`Search ${mode.toLowerCase()}`} placeholder={`Search ${mode.toLowerCase()}...`} value={searchQuery} onChange={e => setSearchQuery(e.target.value)} />
          </div>
          <div className="flex items-center gap-1">
            <Filter className="w-4 h-4 text-gray-400" />
            <select className={cn(ds.select, 'w-auto')} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
              <option value="all">All Statuses</option>
              {getStatusesForTab(mode).map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
            </select>
          </div>
        </div>
      )}

      {/* Domain Actions — reports computed over the real book (all appointments /
          clients / transactions / products currently loaded), not a single record */}
      {mode !== 'Dashboard' && (
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => runReport('scheduleOptimize')} className={ds.btnSecondary} disabled={!!reportBusy}>
            <CalendarCheck className="w-4 h-4" /> Optimize Schedule
          </button>
          <button onClick={() => runReport('reminderGenerate')} className={ds.btnSecondary} disabled={!!reportBusy} title="Reminders for booked and confirmed appointments in the next 24 hours">
            <Bell className="w-4 h-4" /> Generate Reminders (24h)
          </button>
          <button onClick={() => runReport('dailyCloseReport')} className={ds.btnSecondary} disabled={!!reportBusy}>
            <Receipt className="w-4 h-4" /> Daily Close Report
          </button>
          <button onClick={() => runReport('commissionCalc')} className={ds.btnSecondary} disabled={!!reportBusy}>
            <Percent className="w-4 h-4" /> Commission Calc
          </button>
          <button onClick={() => runReport('clientRetentionReport')} className={ds.btnSecondary} disabled={!!reportBusy}>
            <UserPlus className="w-4 h-4" /> Client Retention Report
          </button>
          <button onClick={() => runReport('supplyCheck')} className={ds.btnSecondary} disabled={!!reportBusy}>
            <Package className="w-4 h-4" /> Inventory Check
          </button>
          {reportBusy && <span className="text-xs text-neon-blue animate-pulse">Running {reportBusy}…</span>}
        </div>
      )}

      {/* Content */}
      {mode === 'Dashboard' ? renderDashboard() : (
        <>
          {isLoading ? (
            <div className="flex items-center justify-center py-20">
              <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-pink-400" />
            </div>
          ) : filtered.length === 0 && visibleSuiteBookings.length === 0 && orphanProfiles.length === 0 ? (
            <div className="text-center py-20">
              <Scissors className="w-12 h-12 text-gray-600 mx-auto mb-3" />
              <p className={ds.heading3}>No {currentType}s found</p>
              <p className={ds.textMuted}>Create one to get started.</p>
              <button className={cn(ds.btnPrimary, 'mt-4')} onClick={openNew}>
                <Plus className="w-4 h-4" /> Add {currentType}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {filtered.length > 0 && <div className={ds.grid3}>{filtered.map(renderCard)}</div>}
              {visibleSuiteBookings.length > 0 && (
                <div className="space-y-2">
                  <p className={ds.textMuted}>From the booking suite — the same book, kept by the Booking Grid and Self-Booking. Open the Booking Suite view to confirm, move, or cancel these.</p>
                  <div className={ds.grid3}>{visibleSuiteBookings.map(b => (
                    <div key={b.id} className={ds.panel}>
                      <div className={ds.sectionHeader}>
                        <h3 className={cn(ds.heading3, 'line-clamp-1')}>{b.client}</h3>
                        {renderStatusBadge(b.status)}
                      </div>
                      <div className="mt-2 space-y-1 text-sm text-gray-300">
                        <p>{b.service} · {b.staff}</p>
                        <p>{b.date} at {b.time} · {b.duration} min · ${b.price}</p>
                        {b.contact?.phone && <p>{b.contact.phone}</p>}
                        {b.contact?.email && <p className="break-all">{b.contact.email}</p>}
                        <p><span className={ds.badge('purple-400')}>{b.source === 'booking-link' ? 'Booking link' : b.source === 'self-booking' ? 'Self-booking' : b.source === 'waitlist' ? 'Waitlist' : 'Booking grid'}</span></p>
                      </div>
                    </div>
                  ))}</div>
                </div>
              )}
              {orphanProfiles.length > 0 && (
                <div className="space-y-2">
                  <p className={ds.textMuted}>Booking-suite client profiles with no Desk client record yet — the same clients, kept by the Booking Suite. Add a Desk client with the same name to link the two records.</p>
                  <div className={ds.grid3}>{orphanProfiles.map(p => (
                    <div key={p.clientKey} className={ds.panel}>
                      <div className={ds.sectionHeader}>
                        <h3 className={cn(ds.heading3, 'line-clamp-1')}>{p.name}</h3>
                        <span className={ds.badge('purple-400')}>Suite profile</span>
                      </div>
                      <div className="mt-2 space-y-1 text-sm text-gray-300">
                        {p.email && <p>{p.email}</p>}
                        {p.phone && <p>{p.phone}</p>}
                        {p.preferredProvider && <p>Prefers {p.preferredProvider}</p>}
                        {p.preferences && <p className="text-gray-400">{p.preferences}</p>}
                      </div>
                      <button type="button" onClick={() => linkProfile(p)} aria-label={`Create Desk client for ${p.name}`} className={cn(ds.btnPrimary, 'mt-3 w-full justify-center')}>
                        Create Desk client
                      </button>
                    </div>
                  ))}</div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Action result */}
      {actionResult && (
        <div className={ds.panel}>
          <div className="flex items-center justify-between mb-2">
            <h3 className={ds.heading3}>Action Result</h3>
            <button onClick={() => setActionResult(null)} className={ds.btnGhost} aria-label="Close"><X className="w-4 h-4" /></button>
          </div>
          <div className="space-y-3">
            {/* scheduleOptimize */}
            {actionResult.optimizedOrder !== undefined && Array.isArray(actionResult.optimizedOrder) && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{(actionResult.optimizedOrder as unknown[]).length}</p>
                    <p className="text-[10px] text-gray-400">Appointments</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className={`text-sm font-bold ${Number(actionResult.totalGapMinutes) > 60 ? 'text-amber-400' : 'text-green-400'}`}>{String(actionResult.totalGapMinutes)} min</p>
                    <p className="text-[10px] text-gray-400">Total Gap</p>
                  </div>
                </div>
                {(actionResult.optimizedOrder as {client:string;time:string;service:string}[]).slice(0,5).map((a, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs px-2 py-1 bg-lattice-surface rounded">
                    <span className="w-5 h-5 rounded-full bg-neon-cyan/20 text-neon-cyan text-center leading-5 flex-shrink-0">{i+1}</span>
                    <span className="text-gray-300 flex-1">{a.client}</span>
                    <span className="text-gray-400">{a.service}</span>
                  </div>
                ))}
              </div>
            )}
            {/* reminderGenerate — services-007: the server returns both
              count (appointments matched in the window) and created
              (records actually written, deduped against the auto-reminder).
              The headline must be created, not count: a self-booking whose
              auto-reminder already covers it matches 1 but creates 0, and
              reporting 1 claims a creation that never happened (B3, L7730;
              reproduced live by B8, 2026-12-09). */}
            {actionResult.reminders !== undefined && Array.isArray(actionResult.reminders) && (
              <div className="space-y-2">
                <div className="p-2 bg-lattice-surface rounded text-center">
                  <p className="text-sm font-bold text-neon-cyan">{String(Number(actionResult.created ?? actionResult.count))}</p>
                  <p className="text-[10px] text-gray-400">Reminders Generated</p>
                  <p className="text-[10px] text-gray-500">Booked &amp; confirmed appointments in the next 24 hours{Number(actionResult.count) === 0 ? ' — none are due in that window' : Number(actionResult.created ?? actionResult.count) < Number(actionResult.count) ? ` — ${Number(actionResult.count) - Number(actionResult.created ?? actionResult.count)} already scheduled` : ''}</p>
                </div>
                {(actionResult.reminders as {client:string;service:string;date:string}[]).slice(0,4).map((r, i) => (
                  <div key={i} className="px-2 py-1 bg-lattice-surface rounded text-xs">
                    <p className="text-white font-semibold">{r.client}</p>
                    <p className="text-gray-400">{r.service} &bull; {r.date}</p>
                  </div>
                ))}
              </div>
            )}
            {/* revenueByProvider */}
            {actionResult.summary !== undefined && Array.isArray(actionResult.summary) && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">${Number(actionResult.totalRevenue).toLocaleString()}</p>
                    <p className="text-[10px] text-gray-400">Total Revenue</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String(actionResult.period)}d period</p>
                    <p className="text-[10px] text-gray-400">Period</p>
                  </div>
                </div>
                {(actionResult.summary as {provider:string;appointments:number;revenue:number}[]).slice(0,4).map((p, i) => (
                  <div key={i} className="flex items-center justify-between px-2 py-1 bg-lattice-surface rounded text-xs">
                    <span className="text-gray-300">{p.provider}</span>
                    <span className="text-neon-cyan">${p.revenue.toLocaleString()} ({p.appointments} appts)</span>
                  </div>
                ))}
              </div>
            )}
            {/* supplyCheck */}
            {actionResult.needsOrder !== undefined && Array.isArray(actionResult.lowStock) && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className={`text-sm font-bold ${Number(actionResult.count) > 0 ? 'text-amber-400' : 'text-green-400'}`}>{String(actionResult.count)}</p>
                    <p className="text-[10px] text-gray-400">Low Stock Items</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String(actionResult.totalItems)}</p>
                    <p className="text-[10px] text-gray-400">Total Items</p>
                  </div>
                </div>
                {(actionResult.lowStock as {name:string;currentStock:number;reorderPoint:number}[]).slice(0,4).map((s, i) => (
                  <div key={i} className="flex items-center justify-between px-2 py-1 bg-amber-500/10 rounded text-xs">
                    <span className="text-gray-300">{s.name}</span>
                    <span className="text-amber-400">{s.currentStock} / {s.reorderPoint} min</span>
                  </div>
                ))}
              </div>
            )}
            {/* dailyCloseReport */}
            {actionResult.byProvider !== undefined && actionResult.date !== undefined && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-white">{String(actionResult.totalAppointments)}</p>
                    <p className="text-[10px] text-gray-400">Booked ({String(actionResult.date)})</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-red-400">{String(actionResult.noShowCount)}</p>
                    <p className="text-[10px] text-gray-400">No-shows</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">${Number(actionResult.totalRevenue).toLocaleString()}</p>
                    <p className="text-[10px] text-gray-400">Total Revenue</p>
                  </div>
                </div>
                {(actionResult.byProvider as {provider:string;appointments:number;revenue:number}[]).slice(0,5).map((p, i) => (
                  <div key={i} className="flex items-center justify-between px-2 py-1 bg-lattice-surface rounded text-xs">
                    <span className="text-gray-300">{p.provider}</span>
                    <span className="text-neon-cyan">${p.revenue.toLocaleString()} ({p.appointments} appts)</span>
                  </div>
                ))}
                {(actionResult.byProvider as unknown[]).length === 0 && <p className={ds.textMuted}>No completed appointments for {String(actionResult.date)} yet.</p>}
              </div>
            )}
            {/* commissionCalc */}
            {actionResult.bySalesperson !== undefined && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">${Number(actionResult.totalSales).toLocaleString()}</p>
                    <p className="text-[10px] text-gray-400">Total Sales</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-green-400">${Number(actionResult.totalCommission).toLocaleString()}</p>
                    <p className="text-[10px] text-gray-400">Total Commission</p>
                  </div>
                </div>
                {/* The rate is printed, never implied: the tiers the calc
                    actually applied, and the blended effective rate. The
                    Desk passes no custom tiers, so these are the calc's
                    built-in defaults — and they are labelled as such. */}
                <div className="p-2 bg-lattice-surface rounded text-xs text-gray-300 space-y-1">
                  <p>Effective rate: <span className="text-green-400 font-semibold">{String(actionResult.effectiveRate ?? 0)}%</span> of total sales.</p>
                  {Array.isArray(actionResult.tiers) && (
                    <p className="text-gray-400">
                      Default tiers applied (no custom tiers set): {(actionResult.tiers as { min: number; max: number; rate: number }[]).map((t, i) => (
                        <span key={i}>{i > 0 ? ' · ' : ''}{Math.round(t.rate * 100)}% on ${Number(t.min).toLocaleString()}–{Number.isFinite(t.max) ? `$${Number(t.max).toLocaleString()}` : 'up'}</span>
                      ))}
                    </p>
                  )}
                </div>
                {(actionResult.bySalesperson as {salesperson:string;totalSales:number;totalCommission:number}[]).slice(0,5).map((s, i) => (
                  <div key={i} className="flex items-center justify-between px-2 py-1 bg-lattice-surface rounded text-xs">
                    <span className="text-gray-300">{s.salesperson}</span>
                    <span className="text-green-400">${s.totalCommission.toLocaleString()} of ${s.totalSales.toLocaleString()}{s.totalSales > 0 ? ` (${Math.round((s.totalCommission / s.totalSales) * 10000) / 100}%)` : ''}</span>
                  </div>
                ))}
                {(actionResult.bySalesperson as unknown[]).length === 0 && <p className={ds.textMuted}>No transactions to calculate commission from yet.</p>}
              </div>
            )}
            {/* clientRetentionReport */}
            {actionResult.atRiskClients !== undefined && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-white">{String(actionResult.totalClients)}</p>
                    <p className="text-[10px] text-gray-400">Clients</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className="text-sm font-bold text-neon-cyan">{String(actionResult.repeatRate)}%</p>
                    <p className="text-[10px] text-gray-400">Repeat Rate</p>
                  </div>
                  <div className="p-2 bg-lattice-surface rounded text-center">
                    <p className={`text-sm font-bold ${Number(actionResult.atRiskCount) > 0 ? 'text-amber-400' : 'text-green-400'}`}>{String(actionResult.atRiskCount)}</p>
                    <p className="text-[10px] text-gray-400">At Risk</p>
                  </div>
                </div>
                {(actionResult.atRiskClients as {name:string;daysSinceVisit:number;churnRisk:string;lifetimeValue:number}[]).slice(0,5).map((c, i) => (
                  <div key={i} className="flex items-center justify-between px-2 py-1 bg-amber-500/10 rounded text-xs">
                    <span className="text-gray-300">{c.name}</span>
                    <span className="text-amber-400">{c.daysSinceVisit}d ago · {c.churnRisk} risk · ${c.lifetimeValue}</span>
                  </div>
                ))}
                {(actionResult.atRiskClients as unknown[]).length === 0 && <p className={ds.textMuted}>No at-risk clients — nice retention.</p>}
              </div>
            )}
            {typeof actionResult.message === 'string' && (
              <p className="text-xs text-red-400"><AlertTriangle className="w-3 h-3 inline mr-1" />{actionResult.message}</p>
            )}
          </div>
        </div>
      )}

      {/* Editor Modal */}
      {showEditor && (
        <div className={ds.modalBackdrop} onClick={() => setShowEditor(false)} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
          <div className={ds.modalContainer}>
            <div className={cn(ds.modalPanel, 'max-w-2xl max-h-[85vh] overflow-hidden flex flex-col')} onClick={e => e.stopPropagation()} role="button" tabIndex={0} onKeyDown={activateOnEnterOrSpace}>
              <div className="p-6 border-b border-lattice-border">
                <div className={ds.sectionHeader}>
                  <h2 className={ds.heading2}>{editingId ? 'Edit' : 'New'} {currentType}</h2>
                  <button className={ds.btnGhost} onClick={() => setShowEditor(false)} aria-label="Close"><X className="w-5 h-5" /></button>
                </div>
              </div>
              <div className="p-6 space-y-4 overflow-y-auto flex-1">
                <div>
                  <label className={ds.label}>Title / Name</label>
                  <input className={ds.input} value={formTitle} onChange={e => setFormTitle(e.target.value)} placeholder="Name..." />
                </div>
                <div>
                  <label className={ds.label}>Status</label>
                  <select className={ds.select} value={formStatus} onChange={e => setFormStatus(e.target.value)}>
                    {getStatusesForTab(mode).map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
                  </select>
                </div>
                {renderFormFields()}
              </div>
              <div className="p-6 border-t border-lattice-border flex items-center justify-between">
                {editingId && (
                  <button className={ds.btnDanger} onClick={() => { handleDelete(editingId); setShowEditor(false); }}>
                    <Trash2 className="w-4 h-4" /> Delete
                  </button>
                )}
                <div className="flex items-center gap-3 ml-auto">
                  <button className={ds.btnSecondary} onClick={() => setShowEditor(false)}>Cancel</button>
                  <button className={ds.btnPrimary} onClick={handleSave} disabled={!formTitle.trim()}>
                    <CheckCircle2 className="w-4 h-4" /> {editingId ? 'Update' : 'Create'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Real-time Data Panel */}
      {realtimeData && (
        <RealtimeDataPanel
          domain="services"
          data={realtimeData}
          isLive={isLive}
          lastUpdated={lastUpdated}
          insights={realtimeInsights}
          compact
        />
      )}

      {/* Per-appointment action dock (Booksy-style) */}
      <AnimatePresence>
        {dockAppointmentId && (() => {
          const appt = appointments.find(a => a.id === dockAppointmentId);
          if (!appt) return null;
          return (
            <BookingActionDock
              appointment={{
                id: appt.id,
                title: appt.title,
                meta: appt.meta as { status: string; [k: string]: unknown },
                data: appt.data as unknown as Record<string, unknown>,
              }}
              onClose={() => setDockAppointmentId(null)}
            />
          );
        })()}
      </AnimatePresence>

      {/* End-of-day close modal (Square-style) */}
      <AnimatePresence>
        {showCloseDayModal && (() => {
          const tomorrowDate = shiftDateKey(calendarDateKey(), 1);
          const allAppts = appointments.map(a => ({
            id: a.id,
            title: a.title,
            meta: a.meta as { status: string; [k: string]: unknown },
            data: a.data as unknown as Record<string, unknown>,
          }));
          const tomorrowAppts = allAppts.filter(a => {
            const d = a.data.date;
            return typeof d === 'string' && d.startsWith(tomorrowDate);
          });
          return (
            <EndOfDayClose
              allAppointments={allAppts}
              tomorrowAppointments={tomorrowAppts}
              onClose={() => setShowCloseDayModal(false)}
            />
          );
        })()}
      </AnimatePresence>
    </div>
  );
}
