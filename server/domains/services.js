import { randomBytes } from "node:crypto";
import { guardAnonWrites } from "../lib/lens-authz.js";
import { handlerFailure } from "../lib/lens-action-dispatch.js";
import { requireList } from "../lib/lens-inputs.js";
import { saveAfterWrites } from "../lib/lens-save-on-write.js";
import { payeeConnectedAccount, shopFeeRate, destinationChargeFields, PAYEE_NOT_CONNECTED, PAYEE_NOT_CONNECTED_MESSAGE } from "../lib/stripe.js";
import { onlyServicesLive } from "../economy/services-money.js";
import { isAirgapEnabled, airgapOfflineResult } from "../lib/airgap.js";
import { bookingAlerts, shopBusy, shopDay, shopSlug, tellShopOfBooking } from "../lib/ops-booking-alert.js";
export default function registerServicesActions(registerLensAction) {
  registerLensAction = saveAfterWrites(guardAnonWrites(registerLensAction)); // anonymous callers can read, not write (lib/lens-authz.js)
  registerLensAction("services", "scheduleOptimize", (ctx, artifact, _params) => {
    const appointments = artifact.data?.appointments || [artifact.data];
    const sorted = [...appointments].sort((a, b) => {
      const ta = a.time || a.date || '';
      const tb = b.time || b.date || '';
      return ta.localeCompare(tb);
    });
    let totalGap = 0;
    const gaps = [];
    for (let i = 1; i < sorted.length; i++) {
      const prevEnd = new Date(sorted[i - 1].endTime || sorted[i - 1].time || 0);
      const nextStart = new Date(sorted[i].time || sorted[i].date || 0);
      const gapMinutes = (nextStart - prevEnd) / (1000 * 60);
      if (gapMinutes > 0) { totalGap += gapMinutes; gaps.push({ after: sorted[i - 1].client || i - 1, before: sorted[i].client || i, gapMinutes }); }
    }
    return { ok: true, result: { optimizedOrder: sorted.map(a => ({ client: a.client, time: a.time, service: a.serviceType })), totalGapMinutes: totalGap, gaps } };
  });

  registerLensAction("services", "reminderGenerate", (ctx, artifact, params) => {
    const appointments = artifact.data?.appointments || [artifact.data];
    const now = new Date();
    const hoursAhead = params.hoursAhead || 24;
    const cutoff = new Date(now.getTime() + hoursAhead * 60 * 60 * 1000);
    const upcoming = appointments.filter(a => {
      const apptDate = new Date(a?.date || a?.time || 0);
      return apptDate >= now && apptDate <= cutoff;
    });
    // services-007 record-visibility caveat (Pair 3 re-walk): the
    // generator reported "1 Reminders Generated" but wrote no
    // record — the Booking suite's Reminders list reads the
    // reminders store (reminderList), whose only writers were the
    // manual schedule form and the self-booking auto-reminder, so
    // a generated reminder never listed and could never dispatch.
    // Generation now persists one scheduled record per matched
    // appointment, deduped, in the same shape reminderSchedule
    // writes — a generated reminder exists, lists, and dispatches.
    const s = svcStore();
    const userId = svcActor(ctx);
    const store = svcList(s.reminders, userId);
    let created = 0;
    const reminders = upcoming.map(a => {
      const client = a.client || 'Unknown';
      const service = a.serviceType || a.service || 'Appointment';
      const date = a.date || a.time;
      const message = `Reminder: Your ${a.serviceType || 'appointment'} is scheduled for ${date}`;
      const email = String(a.email || a.contact?.email || '');
      const phone = String(a.phone || a.contact?.phone || '');
      const bookingId = (a.id || a.bookingId) ? String(a.id || a.bookingId) : null;
      const sendAt = String(date);
      let record = store.find(r =>
        (bookingId && r.bookingId === bookingId) ||
        (r.client === client && r.sendAt === sendAt && r.body === message));
      if (!record) {
        record = {
          id: svcId("rm"),
          bookingId,
          client,
          channel: email ? "email" : "sms",
          target: email || phone || "",
          sendAt,
          body: message,
          status: "scheduled",
          createdAt: new Date().toISOString(),
        };
        store.push(record);
        created++;
      }
      return { client, service, date, provider: a.provider || '', message, id: record.id };
    });
    return { ok: true, result: { reminders, count: reminders.length, created } };
  });

  registerLensAction("services", "revenueByProvider", (ctx, artifact, params) => {
    const appointments = artifact.data?.appointments || [];
    const period = params.period || 30;
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - period);
    const recent = appointments.filter(a => {
      const d = new Date(a.date || a.completedAt || 0);
      return d >= cutoff && (a.status === 'completed' || a.status === 'paid');
    });
    const byProvider = {};
    recent.forEach(a => {
      const provider = a.provider || 'Unknown';
      if (!byProvider[provider]) byProvider[provider] = { appointments: 0, revenue: 0 };
      byProvider[provider].appointments++;
      // Fail-CLOSED on poisoned numerics: a non-finite price (Infinity/NaN)
      // must never poison a money total — coerce it to 0 instead.
      const price = Number(a.price);
      byProvider[provider].revenue += Number.isFinite(price) ? price : 0;
    });
    const summary = Object.entries(byProvider).map(([name, data]) => ({ provider: name, ...data })).sort((a, b) => b.revenue - a.revenue);
    return { ok: true, result: { period, summary, totalRevenue: summary.reduce((s, p) => s + p.revenue, 0) } };
  });

  registerLensAction("services", "clientRetentionReport", (ctx, artifact, _params) => {
  try {
    const clients = artifact.data?.clients || [];
    const now = new Date();
    let totalVisits = 0;
    let repeatCount = 0;
    let totalRevenue = 0;
    const atRisk = [];

    const analyzed = clients.map(c => {
      const visits = c.visits || c.appointmentCount || 0;
      // Fail-CLOSED on poisoned numerics: a non-finite lifetime value
      // (Infinity/NaN) must never reach totalRevenue / averageLifetimeValue.
      const revenueRaw = parseFloat(c.totalRevenue ?? c.lifetimeValue);
      const revenue = Number.isFinite(revenueRaw) ? revenueRaw : 0;
      const lastVisit = c.lastVisit ? new Date(c.lastVisit) : null;
      const daysSinceVisit = lastVisit ? Math.floor((now - lastVisit) / 86400000) : null;
      const isRepeat = visits > 1;
      const churnRisk = daysSinceVisit != null
        ? (daysSinceVisit > 180 ? 'high' : daysSinceVisit > 90 ? 'medium' : 'low')
        : 'unknown';

      totalVisits += visits;
      totalRevenue += revenue;
      if (isRepeat) repeatCount++;
      if (churnRisk === 'high' || churnRisk === 'medium') {
        atRisk.push({ name: c.name || c.clientId, daysSinceVisit, churnRisk, lifetimeValue: revenue });
      }

      return { name: c.name || c.clientId, visits, lifetimeValue: revenue, daysSinceVisit, churnRisk };
    });

    const repeatRate = clients.length > 0 ? Math.round((repeatCount / clients.length) * 10000) / 100 : 0;
    const avgLifetimeValue = clients.length > 0 ? Math.round((totalRevenue / clients.length) * 100) / 100 : 0;

    atRisk.sort((a, b) => b.lifetimeValue - a.lifetimeValue);

    return {
      ok: true,
      result: {
        generatedAt: new Date().toISOString(),
        totalClients: clients.length,
        repeatClients: repeatCount,
        repeatRate,
        averageLifetimeValue: avgLifetimeValue,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        atRiskCount: atRisk.length,
        atRiskClients: atRisk,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("services", "commissionCalc", (ctx, artifact, params) => {
  try {
    const sales = requireList(artifact.data?.sales, "sales");
    if (!Array.isArray(sales)) return sales;
    const tiers = params.tiers || [
      { min: 0, max: 5000, rate: 0.05 },
      { min: 5000, max: 15000, rate: 0.08 },
      { min: 15000, max: Infinity, rate: 0.12 },
    ];

    let totalSales = 0;
    let totalCommission = 0;
    const details = sales.map((sale, idx) => {
      // Fail-CLOSED on poisoned numerics: a non-finite amount (Infinity/NaN)
      // must never reach a commission/total — coerce it to 0.
      const amountRaw = parseFloat(sale.amount ?? sale.revenue);
      const amount = Number.isFinite(amountRaw) ? amountRaw : 0;
      totalSales += amount;

      // Tiered commission calculation
      let commission = 0;
      let remaining = amount;
      for (const tier of tiers) {
        const tierMin = tier.min || 0;
        const tierMax = tier.max || Infinity;
        const tierRange = tierMax - tierMin;
        const applicable = Math.min(Math.max(remaining, 0), tierRange);
        commission += applicable * (tier.rate || 0);
        remaining -= applicable;
        if (remaining <= 0) break;
      }
      commission = Math.round(commission * 100) / 100;
      totalCommission += commission;

      return {
        line: idx + 1,
        salesperson: sale.salesperson || sale.provider || '',
        description: sale.description || sale.service || '',
        amount,
        commission,
        effectiveRate: amount > 0 ? Math.round((commission / amount) * 10000) / 100 : 0,
      };
    });

    // Per-salesperson summary
    const bySalesperson = {};
    for (const d of details) {
      if (!d.salesperson) continue;
      if (!bySalesperson[d.salesperson]) bySalesperson[d.salesperson] = { sales: 0, commission: 0 };
      bySalesperson[d.salesperson].sales += d.amount;
      bySalesperson[d.salesperson].commission += d.commission;
    }
    const salespersonSummary = Object.entries(bySalesperson).map(([name, data]) => ({
      salesperson: name,
      totalSales: Math.round(data.sales * 100) / 100,
      totalCommission: Math.round(data.commission * 100) / 100,
    })).sort((a, b) => b.totalCommission - a.totalCommission);

    return {
      ok: true,
      result: {
        generatedAt: new Date().toISOString(),
        totalSales: Math.round(totalSales * 100) / 100,
        totalCommission: Math.round(totalCommission * 100) / 100,
        effectiveRate: totalSales > 0 ? Math.round((totalCommission / totalSales) * 10000) / 100 : 0,
        lineItems: details,
        bySalesperson: salespersonSummary,
        tiers,
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("services", "dailyCloseReport", (ctx, artifact, params) => {
  try {
    const appointments = artifact.data?.appointments || [];
    const dateStr = params.date || new Date().toISOString().split('T')[0];

    const dayAppts = appointments.filter(a => {
      const d = (a.date || a.completedAt || '').substring(0, 10);
      return d === dateStr;
    });

    const completed = dayAppts.filter(a => a.status === 'completed' || a.status === 'paid');
    const noShows = dayAppts.filter(a => a.status === 'no_show' || a.status === 'no-show');
    const cancelled = dayAppts.filter(a => a.status === 'cancelled' || a.status === 'canceled');
    // Fail-CLOSED on poisoned numerics: a non-finite price (Infinity/NaN) must
    // never reach a money total — coerce it to 0.
    const finiteNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
    const totalRevenue = Math.round(completed.reduce((s, a) => s + finiteNum(a.price ?? a.revenue), 0) * 100) / 100;

    const productsSold = artifact.data?.productsSold || [];
    const productRevenue = Math.round(productsSold.reduce((s, p) => s + finiteNum(p.price ?? p.amount) * (parseInt(p.quantity, 10) || 1), 0) * 100) / 100;

    const byProvider = {};
    for (const a of completed) {
      const prov = a.provider || 'Unknown';
      if (!byProvider[prov]) byProvider[prov] = { appointments: 0, revenue: 0 };
      byProvider[prov].appointments++;
      byProvider[prov].revenue += finiteNum(a.price ?? a.revenue);
    }
    const providerSummary = Object.entries(byProvider).map(([name, data]) => ({
      provider: name,
      appointments: data.appointments,
      revenue: Math.round(data.revenue * 100) / 100,
    }));

    return {
      ok: true,
      result: {
        date: dateStr,
        totalAppointments: dayAppts.length,
        completedCount: completed.length,
        noShowCount: noShows.length,
        cancelledCount: cancelled.length,
        serviceRevenue: totalRevenue,
        productsSold: productsSold.length,
        productRevenue,
        totalRevenue: Math.round((totalRevenue + productRevenue) * 100) / 100,
        byProvider: providerSummary,
        generatedAt: new Date().toISOString(),
      },
    };
    } catch (e) { return handlerFailure(e); }
});

  registerLensAction("services", "supplyCheck", (ctx, artifact, _params) => {
    const supplies = artifact.data?.materials || artifact.data?.supplies || [];
    const lowStock = supplies.filter(s => {
      const current = s.currentStock || s.quantity || 0;
      const reorder = s.reorderPoint || s.minStock || 5;
      return current <= reorder;
    }).map(s => ({
      name: s.name,
      currentStock: s.currentStock || s.quantity || 0,
      reorderPoint: s.reorderPoint || s.minStock || 5,
      supplier: s.supplier || '',
    }));
    return { ok: true, result: { lowStock, count: lowStock.length, totalItems: supplies.length, needsOrder: lowStock.length > 0 } };
  });

  /* ================================================================== */
  /*  Per-user persistent substrate (booking grid, self-booking,         */
  /*  payments, reminders, staff shifts, client profiles, waitlist).     */
  /* ================================================================== */

  function svcStore() {
    if (!globalThis._concordSTATE) globalThis._concordSTATE = {};
    const STATE = globalThis._concordSTATE;
    if (!STATE.servicesLens) STATE.servicesLens = {};
    const s = STATE.servicesLens;
    if (!(s.bookings instanceof Map)) s.bookings = new Map();        // userId -> Array<Booking>
    if (!(s.shifts instanceof Map)) s.shifts = new Map();            // userId -> Array<Shift>
    if (!(s.payments instanceof Map)) s.payments = new Map();        // userId -> Array<Payment>
    if (!(s.reminders instanceof Map)) s.reminders = new Map();      // userId -> Array<Reminder>
    if (!(s.profiles instanceof Map)) s.profiles = new Map();        // userId -> Map<clientKey, Profile>
    if (!(s.waitlist instanceof Map)) s.waitlist = new Map();        // userId -> Array<WaitEntry>
    if (!(s.bookingLinks instanceof Map)) s.bookingLinks = new Map();  // userId -> Array<BookingLink>
    return s;
  }
  const svcActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  const svcList = (m, userId) => { if (!m.has(userId)) m.set(userId, []); return m.get(userId); };
  const svcId = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

  function minsFromHHMM(t) {
    if (typeof t !== "string" || !/^\d{1,2}:\d{2}$/.test(t)) return null;
    const [h, m] = t.split(":").map(Number);
    return h * 60 + m;
  }
  function hhmmFromMins(mins) {
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  /* ---- 1. Calendar booking grid ----------------------------------- */

  registerLensAction("services", "bookingGridCreate", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const date = String(p.date || new Date().toISOString().slice(0, 10));
      const start = minsFromHHMM(p.time);
      const duration = Math.max(5, Number(p.duration) || 30);
      if (start == null) return { ok: false, error: "valid time (HH:MM) required" };
      const staff = String(p.staff || p.provider || "Unassigned");
      const list = svcList(s.bookings, userId);
      // Conflict check against existing bookings for the same staff/date.
      const conflict = list.find(b =>
        b.staff === staff && b.date === date && b.status !== "cancelled" &&
        start < b.startMin + b.duration && start + duration > b.startMin);
      if (conflict) {
        return { ok: false, error: `conflict with ${conflict.client || "booking"} at ${conflict.time}` };
      }
      const booking = {
        id: svcId("bk"),
        client: String(p.client || "Walk-in"),
        clientUserId: p.clientUserId ? String(p.clientUserId) : null,
        service: String(p.service || "Service"),
        staff, date, time: hhmmFromMins(start), startMin: start, duration,
        price: Math.max(0, Number(p.price) || 0),
        status: "booked",
        source: String(p.source || "grid"),
        notes: String(p.notes || ""),
        createdAt: new Date().toISOString(),
      };
      list.push(booking);
      return { ok: true, result: { booking } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "bookingGridMove", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const list = svcList(s.bookings, userId);
      const booking = list.find(b => b.id === p.id);
      if (!booking) return { ok: false, error: "booking not found" };
      const newStart = p.time != null ? minsFromHHMM(p.time) : booking.startMin;
      if (newStart == null) return { ok: false, error: "valid time (HH:MM) required" };
      const newStaff = p.staff != null ? String(p.staff) : booking.staff;
      const newDate = p.date != null ? String(p.date) : booking.date;
      const newDuration = p.duration != null ? Math.max(5, Number(p.duration)) : booking.duration;
      const conflict = list.find(b =>
        b.id !== booking.id && b.staff === newStaff && b.date === newDate && b.status !== "cancelled" &&
        newStart < b.startMin + b.duration && newStart + newDuration > b.startMin);
      if (conflict) return { ok: false, error: `conflict with ${conflict.client || "booking"} at ${conflict.time}` };
      booking.staff = newStaff;
      booking.date = newDate;
      booking.startMin = newStart;
      booking.time = hhmmFromMins(newStart);
      booking.duration = newDuration;
      booking.movedAt = new Date().toISOString();
      return { ok: true, result: { booking } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "bookingGridList", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      let list = svcList(s.bookings, userId).slice();
      if (p.date) list = list.filter(b => b.date === String(p.date));
      if (p.staff) list = list.filter(b => b.staff === String(p.staff));
      list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
      const staffLanes = [...new Set(list.map(b => b.staff))].sort();
      const utilization = {};
      for (const b of list) {
        if (b.status === "cancelled") continue;
        utilization[b.staff] = (utilization[b.staff] || 0) + b.duration;
      }
      return { ok: true, result: { bookings: list, count: list.length, staffLanes, utilization } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "bookingGridCancel", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const list = svcList(s.bookings, userId);
      const booking = list.find(b => b.id === (params || {}).id);
      if (!booking) return { ok: false, error: "booking not found" };
      if (booking.status === "cancelled") return { ok: true, unchanged: true, result: { booking, promotedFromWaitlist: null } };
      booking.status = "cancelled";
      booking.cancelledAt = new Date().toISOString();
      const wl = svcList(s.waitlist, userId);
      // If this booking came FROM the waitlist, its entry goes back to
      // waiting — otherwise the entry reads "booked" forever over a
      // cancelled booking and the waitlist counters never reconcile.
      // The reverted entry is not re-offered the slot it just lost.
      let revertedId = null;
      if (booking.waitlistId) {
        const src = wl.find(w => w.id === booking.waitlistId);
        if (src && src.status === "booked" && src.bookingId === booking.id) {
          src.status = "waiting";
          delete src.bookingId;
          delete src.promotedAt;
          revertedId = src.id;
        }
      }
      // Promote first matching waitlist entry into the freed slot.
      const next = wl.find(w => w.status === "waiting" && w.id !== revertedId &&
        (!w.service || w.service === booking.service));
      let promoted = null;
      if (next) {
        next.status = "offered";
        next.offeredSlot = { date: booking.date, time: booking.time, staff: booking.staff };
        next.offeredAt = new Date().toISOString();
        promoted = next;
      }
      return { ok: true, result: { booking, promotedFromWaitlist: promoted } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ---- 2. Online self-booking ------------------------------------- */

  function svcFreeSlots(s, userId, p) {
    const date = String(p.date || new Date().toISOString().slice(0, 10));
    const duration = Math.max(5, Number(p.duration) || 30);
    const openMin = minsFromHHMM(p.open || "09:00") ?? 540;
    const closeMin = minsFromHHMM(p.close || "17:00") ?? 1020;
    const staffList = Array.isArray(p.staff) && p.staff.length
      ? p.staff.map(String)
      : ["Any"];
    const booked = svcList(s.bookings, userId).filter(b => b.date === date && b.status !== "cancelled");
    // Staff-blindness fix (F10): when shifts are recorded for the date,
    // slots live inside shift windows — a named staff member's slots
    // inside their own shifts; "Any" inside the union of the day's
    // shifts. With no shifts recorded, business hours apply as before
    // (shifts are optional planning, never a silent zero-book).
    const shiftsToday = svcList(s.shifts, userId).filter(sh => sh.date === date && sh.status !== "cancelled");
    const windowsFor = (staff) => {
      if (staff === "Any") {
        return shiftsToday.length
          ? shiftsToday.map(sh => [sh.startMin, sh.endMin])
          : [[openMin, closeMin]];
      }
      const own = shiftsToday.filter(sh => sh.staff === staff);
      return own.length ? own.map(sh => [sh.startMin, sh.endMin]) : [[openMin, closeMin]];
    };
    const slots = [];
    for (const staff of staffList) {
      const windows = windowsFor(staff);
      for (let t = openMin; t + duration <= closeMin; t += 30) {
        const inWindow = windows.some(([w0, w1]) => t >= w0 && t + duration <= w1);
        if (!inWindow) continue;
        const clash = booked.find(b =>
          (staff === "Any" || b.staff === staff) &&
          t < b.startMin + b.duration && t + duration > b.startMin);
        if (!clash) slots.push({ staff, date, time: hhmmFromMins(t), duration });
      }
    }
    return { date, duration, slots, shiftAware: shiftsToday.length > 0 };
  }

  registerLensAction("services", "selfBookSlots", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const { date, duration, slots, shiftAware } = svcFreeSlots(s, userId, params || {});
      return { ok: true, result: { date, duration, slots, count: slots.length, shiftAware } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "selfBookConfirm", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const start = minsFromHHMM(p.time);
      if (start == null) return { ok: false, error: "valid time (HH:MM) required" };
      if (!p.client) return { ok: false, error: "client name required" };
      const date = String(p.date || new Date().toISOString().slice(0, 10));
      const duration = Math.max(5, Number(p.duration) || 30);
      const staff = String(p.staff || "Unassigned");
      const list = svcList(s.bookings, userId);
      const conflict = list.find(b =>
        b.staff === staff && b.date === date && b.status !== "cancelled" &&
        start < b.startMin + b.duration && start + duration > b.startMin);
      if (conflict) return { ok: false, error: "slot no longer available" };
      const booking = {
        id: svcId("bk"),
        client: String(p.client),
        clientUserId: p.clientUserId ? String(p.clientUserId) : null,
        service: String(p.service || "Service"),
        staff, date, time: hhmmFromMins(start), startMin: start, duration,
        price: Math.max(0, Number(p.price) || 0),
        status: "booked",
        source: "self-booking",
        contact: { phone: String(p.phone || ""), email: String(p.email || "") },
        notes: String(p.notes || ""),
        createdAt: new Date().toISOString(),
      };
      list.push(booking);
      // Auto-queue a reminder 24h ahead.
      svcList(s.reminders, userId).push({
        id: svcId("rm"), bookingId: booking.id, client: booking.client,
        channel: p.email ? "email" : "sms",
        target: p.email || p.phone || "",
        sendAt: `${date}T${booking.time}:00`,
        body: `Reminder: ${booking.service} on ${date} at ${booking.time}`,
        status: "scheduled", createdAt: new Date().toISOString(),
      });
      return { ok: true, result: { booking, confirmation: booking.id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ---- 3. Payment capture at POS ---------------------------------- */

  // Shared money math for the POS quick-capture path AND the real Stripe
  // PaymentIntent flow below — one formula, so a card charged through Stripe
  // and a card recorded pay-on-site always land on the same total.
  function calcPaymentTotals(p) {
    const subtotal = Math.max(0, Number(p.subtotal ?? p.amount) || 0);
    if (subtotal <= 0) return { error: "subtotal must be positive" };
    const tipPct = Math.max(0, Number(p.tipPercent) || 0);
    const tip = Number(p.tip) > 0 ? Number(p.tip) : Math.round(subtotal * tipPct) / 100;
    const taxRate = Math.max(0, Number(p.taxRate) || 0);
    const tax = Math.round(subtotal * taxRate) / 100;
    const discount = Math.max(0, Number(p.discount) || 0);
    const total = Math.round((subtotal + tax + tip - discount) * 100) / 100;
    if (total < 0) return { error: "discount exceeds total" };
    return { subtotal, tax, tip, discount, total };
  }

  // Money is off for now: Concord does not take payments yet. The payment macros below keep
  // their code (and tests) but refuse unless an operator turns them on deliberately.
  const PAYMENTS_OFF = { ok: false, error: "Concord doesn't take payments yet.", code: "payments_off" };
  const paymentsOff = () => process.env.CONCORD_SERVICES_PAYMENTS !== "on";

  registerLensAction("services", "paymentCapture", (ctx, artifact, params) => {
    if (paymentsOff()) return PAYMENTS_OFF;
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const totals = calcPaymentTotals(p);
      if (totals.error) return { ok: false, error: totals.error };
      const { subtotal, tax, tip, discount, total } = totals;
      const method = String(p.method || "card");
      const last4 = String(p.cardLast4 || "").slice(-4);

      // HONEST PAYMENT GATE — card tenders through THIS quick-capture macro
      // never claim a charge. It receives only a card last4 — never a
      // confirmable payment token — so no matter how Stripe is configured it
      // cannot honestly capture funds; a previous build "captured" any card
      // (declining only a magic last4 of "0000") with NO processor behind
      // it — a fabricated charge + receipt. Per "everything must be real"
      // (see domains/retail.js Stripe POS and domains/healthcare.js copay
      // for the env-gated pattern): Concord never claims a charge it did
      // not make.
      //
      // For a REAL card charge, use the two-step client-confirmation flow
      // below instead: bookingCreatePaymentIntent creates a Stripe
      // PaymentIntent + returns a client_secret for Stripe Elements to
      // confirm with the customer's card; bookingConfirmPayment (or the
      // payment_intent.succeeded webhook) then re-verifies the PaymentIntent
      // actually reached status:"succeeded" before marking anything paid.
      if (method === "card") {
        const payment = {
          id: svcId("pmt"),
          receiptNumber: `RCP-${Date.now().toString(36).toUpperCase().slice(-6)}`,
          client: String(p.client || "Walk-in"),
          bookingId: p.bookingId ? String(p.bookingId) : null,
          staff: String(p.staff || ""),
          lineItems: Array.isArray(p.lineItems) ? p.lineItems : [],
          subtotal, tax, tip, discount, total,
          method, cardLast4: last4 || null,
          status: "unprovisioned",
          paymentStatus: "pay_on_site",
          capturedAt: null,
          recordedAt: new Date().toISOString(),
        };
        svcList(s.payments, userId).push(payment);
        // The BOOKING itself is real (a recorded row) — link the pending
        // payment record, but never mark it completed/paid: no funds moved.
        if (payment.bookingId) {
          const bk = svcList(s.bookings, userId).find(b => b.id === payment.bookingId);
          if (bk) bk.pendingPaymentId = payment.id;
        }
        const note = stripeConfigured()
          ? "A Stripe key is present on the server, but this entry records the booking without charge — collect payment on site, or complete the card checkout to charge the card."
          : "Card processing is not configured on the server — booking recorded without charge. Add a valid Stripe secret key to enable card payments.";
        return {
          ok: true,
          result: { authStatus: "unprovisioned", booked: true, paymentStatus: "pay_on_site", payment, note },
        };
      }

      // Non-card tenders (cash / gift_card / other) record funds physically
      // received at the point of sale — an honest capture, no processor claim.
      const payment = {
        id: svcId("pmt"),
        receiptNumber: `RCP-${Date.now().toString(36).toUpperCase().slice(-6)}`,
        client: String(p.client || "Walk-in"),
        bookingId: p.bookingId ? String(p.bookingId) : null,
        staff: String(p.staff || ""),
        lineItems: Array.isArray(p.lineItems) ? p.lineItems : [],
        subtotal, tax, tip, discount, total,
        method, cardLast4: last4 || null,
        status: "captured",
        capturedAt: new Date().toISOString(),
      };
      svcList(s.payments, userId).push(payment);
      // Mark linked booking completed.
      if (payment.bookingId) {
        const bk = svcList(s.bookings, userId).find(b => b.id === payment.bookingId);
        if (bk) { bk.status = "completed"; bk.paymentId = payment.id; }
      }
      return { ok: true, result: { payment } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // ── Stripe Elements — real client-confirmation card flow ──
  //
  // Clones domains/retail.js's PaymentIntent pattern exactly:
  //   1. bookingCreatePaymentIntent → server-side POST to Stripe creates a
  //      PaymentIntent for the booking total. Returns { clientSecret }.
  //      Frontend mounts Stripe Elements (components/payment/StripePaymentForm)
  //      to confirm with the customer's card.
  //   2. bookingConfirmPayment → server re-fetches the PaymentIntent from
  //      Stripe and verifies status:"succeeded" before flipping the local
  //      payment + linked booking to paid. Never trusts the client alone.
  //   3. Webhook payment_intent.succeeded (server/economy/stripe.js,
  //      concord_purpose==="services_booking" branch) auto-confirms
  //      async/out-of-band captures the same way, for idempotent safety.
  //
  // No synthesized auth codes, no skip-the-network fast path.
  // STRIPE_SECRET_KEY env required — absent, both macros return an honest
  // stripe_not_configured error and the paymentCapture pay-on-site path
  // above remains the fallback.

  // "Configured" means a key is present AND shaped like a real Stripe
  // secret key. A placeholder string in the env must never read as
  // configured (the F4 claim: the note below once asserted "Stripe is
  // configured" over a key Stripe rejects). Validity itself is proven
  // only by Stripe — a rejection is reported as unavailability in plain
  // language, and Stripe's raw error (which can quote key material) is
  // never relayed to the user.
  function stripeConfigured() {
    if (isAirgapEnabled()) return false;
    const k = process.env.STRIPE_SECRET_KEY || "";
    return /^(sk|rk)_(live|test)_[A-Za-z0-9]{4,}$/.test(k);
  }
  function stripeFailure(e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/401|invalid api key|unauthenticated/i.test(msg)) {
      return "card payments are unavailable — the server's Stripe key was rejected; no charge was made";
    }
    return "card payments are unavailable right now; no charge was made";
  }

  async function stripePostServices(path, formBody) {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY not configured");
    const url = `https://api.stripe.com/v1${path}`;
    const body = new URLSearchParams(formBody).toString();
    const r = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Stripe-Version": "2025-09-30.acacia",
      },
      body,
    });
    const data = await r.json();
    if (!r.ok) throw new Error(`stripe ${path} ${r.status}: ${data?.error?.message || "unknown"}`);
    return data;
  }

  async function stripeGetServices(path) {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY not configured");
    const url = `https://api.stripe.com/v1${path}`;
    const r = await fetch(url, { headers: { Authorization: `Bearer ${stripeKey}` } });
    const data = await r.json();
    if (!r.ok) throw new Error(`stripe ${path} ${r.status}: ${data?.error?.message || "unknown"}`);
    return data;
  }

  registerLensAction("services", "bookingCreatePaymentIntent", async (ctx, artifact, params) => {
    if (isAirgapEnabled()) return airgapOfflineResult("stripe");
    if (paymentsOff() || onlyServicesLive()) return PAYMENTS_OFF;
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      if (!stripeConfigured()) {
        return { ok: false, error: "stripe_not_configured" };
      }
      const totals = calcPaymentTotals(p);
      if (totals.error) return { ok: false, error: totals.error };
      const { subtotal, tax, tip, discount, total } = totals;
      const amountCents = Math.round(total * 100);
      if (amountCents < 50) return { ok: false, error: "amount below Stripe minimum ($0.50 USD)" };
      // The booking is the business owner's: it settles in their connected
      // Stripe account, not Concord's (lib/stripe.js destinationChargeFields).
      const payee = payeeConnectedAccount(ctx, userId);
      if (!payee) return { ok: false, error: PAYEE_NOT_CONNECTED_MESSAGE, code: PAYEE_NOT_CONNECTED };

      const bookingId = p.bookingId ? String(p.bookingId) : null;
      let booking = null;
      if (bookingId) {
        booking = svcList(s.bookings, userId).find(b => b.id === bookingId);
        if (!booking) return { ok: false, error: "booking not found" };
      }

      // Local payment record created BEFORE the Stripe call so its id can be
      // stamped into the PaymentIntent metadata for correlation — but it is
      // only persisted (pushed into s.payments) once Stripe confirms the
      // PaymentIntent itself was created; a failed create leaves no orphan
      // "awaiting_confirmation" row behind.
      const payment = {
        id: svcId("pmt"),
        receiptNumber: `RCP-${Date.now().toString(36).toUpperCase().slice(-6)}`,
        client: String(p.client || booking?.client || "Walk-in"),
        bookingId,
        staff: String(p.staff || booking?.staff || ""),
        lineItems: Array.isArray(p.lineItems) ? p.lineItems : [],
        subtotal, tax, tip, discount, total,
        method: "card", cardLast4: null,
        status: "awaiting_confirmation",
        paymentStatus: "awaiting_confirmation",
        stripePaymentIntentId: null,
        capturedAt: null,
        recordedAt: new Date().toISOString(),
      };

      try {
        const formBody = {
          amount: String(amountCents),
          currency: "usd",
          "automatic_payment_methods[enabled]": "true",
          "metadata[concord_user_id]": userId,
          "metadata[concord_purpose]": "services_booking",
          "metadata[concord_payment_id]": payment.id,
          ...destinationChargeFields(payee, amountCents, shopFeeRate(ctx, payee)),
        };
        if (bookingId) formBody["metadata[concord_booking_id]"] = bookingId;
        const pi = await stripePostServices("/payment_intents", formBody);
        payment.stripePaymentIntentId = pi.id;
        svcList(s.payments, userId).push(payment);
        if (booking) booking.pendingPaymentId = payment.id;
        return {
          ok: true,
          result: {
            clientSecret: pi.client_secret,
            paymentIntentId: pi.id,
            paymentId: payment.id,
            subtotal, tax, tip, discount, total,
            status: pi.status,
          },
        };
      } catch (e) {
        return { ok: false, error: stripeFailure(e) };
      }
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "bookingConfirmPayment", async (ctx, artifact, params) => {
    if (isAirgapEnabled()) return airgapOfflineResult("stripe");
    if (paymentsOff()) return PAYMENTS_OFF;
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      if (!stripeConfigured()) {
        return { ok: false, error: "stripe_not_configured" };
      }
      const paymentIntentId = String(p.paymentIntentId || "");
      if (!paymentIntentId) return { ok: false, error: "paymentIntentId required" };
      const list = svcList(s.payments, userId);
      const payment = list.find(x => x.stripePaymentIntentId === paymentIntentId);
      if (!payment) return { ok: false, error: "no pending payment found for this paymentIntentId" };
      if (payment.status === "captured") {
        // Idempotent — webhook or a retried confirm click may race the
        // caller here; already-captured is success, not an error.
        return { ok: true, result: { payment, alreadyCaptured: true } };
      }

      // Verify with Stripe — never trust the client about payment status.
      let pi;
      try {
        pi = await stripeGetServices(`/payment_intents/${paymentIntentId}`);
      } catch (e) {
        return { ok: false, error: stripeFailure(e) };
      }
      if (pi.status !== "succeeded") {
        return { ok: false, error: `payment not succeeded (status=${pi.status}); cannot mark paid` };
      }
      if (pi.metadata?.concord_user_id !== userId || pi.metadata?.concord_payment_id !== payment.id) {
        return { ok: false, error: "payment-intent metadata mismatch (user/payment)" };
      }

      payment.status = "captured";
      payment.paymentStatus = "paid";
      payment.capturedAt = new Date().toISOString();
      payment.stripePaymentStatus = pi.status;
      payment.stripeChargeId = pi.latest_charge || null;

      if (payment.bookingId) {
        const bk = svcList(s.bookings, userId).find(b => b.id === payment.bookingId);
        if (bk) { bk.status = "completed"; bk.paymentId = payment.id; delete bk.pendingPaymentId; }
      }
      return { ok: true, result: { payment } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "paymentRefund", (ctx, artifact, params) => {
    if (paymentsOff()) return PAYMENTS_OFF;
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const list = svcList(s.payments, userId);
      const payment = list.find(p => p.id === (params || {}).id);
      if (!payment) return { ok: false, error: "payment not found" };
      if (payment.status === "refunded") return { ok: false, error: "already refunded" };
      if (payment.status !== "captured") return { ok: false, error: "only captured payments are refundable" };
      const amount = Math.min(payment.total, Math.max(0, Number((params || {}).amount) || payment.total));
      payment.status = amount >= payment.total ? "refunded" : "partial_refund";
      payment.refundedAmount = amount;
      payment.refundedAt = new Date().toISOString();
      return { ok: true, result: { payment, refunded: amount } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "paymentList", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      let list = svcList(s.payments, userId).slice();
      if (p.date) list = list.filter(x => (x.capturedAt || "").startsWith(String(p.date)));
      list.sort((a, b) => (b.capturedAt || "").localeCompare(a.capturedAt || ""));
      const captured = list.filter(x => x.status === "captured");
      const gross = Math.round(captured.reduce((sum, x) => sum + x.total, 0) * 100) / 100;
      const tips = Math.round(captured.reduce((sum, x) => sum + x.tip, 0) * 100) / 100;
      const byMethod = {};
      for (const x of captured) byMethod[x.method] = Math.round(((byMethod[x.method] || 0) + x.total) * 100) / 100;
      return { ok: true, result: { payments: list, count: list.length, gross, tips, byMethod } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "paymentDelete", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const list = svcList(s.payments, userId);
      const idx = list.findIndex(x => x.id === (params || {}).id);
      if (idx < 0) return { ok: false, error: "payment not found" };
      const [payment] = list.splice(idx, 1);
      return { ok: true, result: { removed: true, id: payment.id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ---- 4. Automated reminder delivery ----------------------------- */

  registerLensAction("services", "reminderSchedule", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      if (!p.bookingId && !p.client) return { ok: false, error: "bookingId or client required" };
      const reminder = {
        id: svcId("rm"),
        bookingId: p.bookingId ? String(p.bookingId) : null,
        client: String(p.client || ""),
        // "none" is the private destination (FIX-services-006): the
        // reminder stays in the member's own list and is never queued
        // for sending — for members who want the note, not the send.
        channel: ["sms", "email", "none"].includes(p.channel) ? p.channel : "sms",
        target: String(p.target || ""),
        sendAt: String(p.sendAt || new Date().toISOString()),
        body: String(p.body || "Appointment reminder"),
        status: "scheduled",
        createdAt: new Date().toISOString(),
      };
      svcList(s.reminders, userId).push(reminder);
      return { ok: true, result: { reminder } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  // A reminder made from a booking carries that booking's client, service and time. Concord has no
  // SMS or email gateway, so it is a note to copy and send yourself; the result says so plainly.
  registerLensAction("services", "reminderFromBooking", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const booking = svcList(s.bookings, userId).find(b => b.id === String(p.bookingId || ""));
      if (!booking) return { ok: false, error: "booking not found" };
      if (booking.status === "cancelled") return { ok: false, error: "booking_cancelled", message: "That booking is cancelled." };
      const list = svcList(s.reminders, userId);
      const existing = list.find(r => r.bookingId === booking.id && r.status !== "failed");
      const hoursBefore = Math.min(168, Math.max(0, Number(p.hoursBefore) || 24));
      const startMs = new Date(`${booking.date}T${booking.time}:00`).getTime();
      const sendAt = new Date((Number.isFinite(startMs) ? startMs : Date.now()) - hoursBefore * 3600000).toISOString();
      const body = `Hi ${booking.client}, a reminder of your ${booking.service} with ${booking.staff} on ${booking.date} at ${booking.time}.`;
      const reminder = existing || {
        id: svcId("rm"), bookingId: booking.id, client: booking.client,
        channel: "none", target: "", sendAt, body, status: "scheduled", createdAt: new Date().toISOString(),
      };
      if (!existing) {
        list.push(reminder);
        // "reminderFromBooking" has no write word in its name, so saveAfterWrites skips it.
        try { globalThis._concordSaveStateDebounced?.(); } catch { /* best effort */ }
      }
      return { ok: true, result: {
        reminder, copyText: reminder.body, alreadyExisted: !!existing,
        note: "Concord does not send reminders. Copy this text and send it to your client yourself.",
      } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "reminderDispatch", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const now = p.now ? new Date(p.now) : new Date();
      const list = svcList(s.reminders, userId);
      const due = list.filter(r => r.status === "scheduled" && r.channel !== "none" && new Date(r.sendAt) <= now);
      const delivered = [];
      const failed = [];
      for (const r of due) {
        if (!r.target) {
          r.status = "failed";
          r.failureReason = "no contact target";
          failed.push(r);
          continue;
        }
        // Concord has no SMS/email gateway; due reminders are marked queued for the
        // operator to send from their own channel, never reported as delivered.
        r.status = "queued";
        r.queuedAt = new Date().toISOString();
        delivered.push(r);
      }
      return {
        ok: true,
        result: { queued: delivered.length, failed: failed.length, deliveredByConcord: 0, queuedReminders: delivered, failures: failed },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "reminderList", (ctx, artifact, _params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const list = svcList(s.reminders, userId).slice()
        .sort((a, b) => (a.sendAt || "").localeCompare(b.sendAt || ""));
      const counts = { scheduled: 0, queued: 0, failed: 0 };
      for (const r of list) counts[r.status] = (counts[r.status] || 0) + 1;
      return { ok: true, result: { reminders: list, count: list.length, counts } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "reminderDelete", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const list = svcList(s.reminders, userId);
      const idx = list.findIndex(r => r.id === (params || {}).id);
      if (idx < 0) return { ok: false, error: "reminder not found" };
      const [reminder] = list.splice(idx, 1);
      return { ok: true, result: { removed: true, id: reminder.id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ---- 5. Staff availability + shift management ------------------- */

  registerLensAction("services", "shiftCreate", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      if (!p.staff) return { ok: false, error: "staff name required" };
      const startMin = minsFromHHMM(p.start);
      const endMin = minsFromHHMM(p.end);
      if (startMin == null || endMin == null) return { ok: false, error: "valid start/end (HH:MM) required" };
      if (endMin <= startMin) return { ok: false, error: "end must be after start" };
      const date = String(p.date || new Date().toISOString().slice(0, 10));
      const list = svcList(s.shifts, userId);
      const overlap = list.find(sh =>
        sh.staff === String(p.staff) && sh.date === date && sh.status !== "cancelled" &&
        startMin < sh.endMin && endMin > sh.startMin);
      if (overlap) return { ok: false, error: `overlaps existing shift ${overlap.start}-${overlap.end}` };
      const shift = {
        id: svcId("sh"),
        staff: String(p.staff),
        date, start: hhmmFromMins(startMin), end: hhmmFromMins(endMin),
        startMin, endMin,
        role: String(p.role || ""),
        status: ["scheduled", "off", "vacation"].includes(p.status) ? p.status : "scheduled",
        hours: Math.round((endMin - startMin) / 6) / 10,
        createdAt: new Date().toISOString(),
      };
      list.push(shift);
      return { ok: true, result: { shift } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "shiftList", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      let list = svcList(s.shifts, userId).slice();
      if (p.date) list = list.filter(sh => sh.date === String(p.date));
      if (p.staff) list = list.filter(sh => sh.staff === String(p.staff));
      list.sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
      const hoursByStaff = {};
      for (const sh of list) {
        if (sh.status === "scheduled") {
          hoursByStaff[sh.staff] = Math.round(((hoursByStaff[sh.staff] || 0) + sh.hours) * 10) / 10;
        }
      }
      return { ok: true, result: { shifts: list, count: list.length, hoursByStaff } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "shiftUpdate", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const shift = svcList(s.shifts, userId).find(sh => sh.id === p.id);
      if (!shift) return { ok: false, error: "shift not found" };
      if (p.status && ["scheduled", "off", "vacation", "cancelled"].includes(p.status)) shift.status = p.status;
      if (p.start) { const m = minsFromHHMM(p.start); if (m != null) { shift.startMin = m; shift.start = hhmmFromMins(m); } }
      if (p.end) { const m = minsFromHHMM(p.end); if (m != null) { shift.endMin = m; shift.end = hhmmFromMins(m); } }
      shift.hours = Math.round((shift.endMin - shift.startMin) / 6) / 10;
      shift.updatedAt = new Date().toISOString();
      return { ok: true, result: { shift } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "staffAvailability", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const date = String(p.date || new Date().toISOString().slice(0, 10));
      const staff = String(p.staff || "");
      if (!staff) return { ok: false, error: "staff name required" };
      const shift = svcList(s.shifts, userId).find(sh =>
        sh.staff === staff && sh.date === date && sh.status === "scheduled");
      if (!shift) return { ok: true, result: { staff, date, available: false, freeSlots: [], reason: "off / no shift" } };
      const duration = Math.max(5, Number(p.duration) || 30);
      const booked = svcList(s.bookings, userId).filter(b =>
        b.staff === staff && b.date === date && b.status !== "cancelled");
      const freeSlots = [];
      for (let t = shift.startMin; t + duration <= shift.endMin; t += 30) {
        const clash = booked.find(b => t < b.startMin + b.duration && t + duration > b.startMin);
        if (!clash) freeSlots.push(hhmmFromMins(t));
      }
      return { ok: true, result: { staff, date, available: freeSlots.length > 0, shift: { start: shift.start, end: shift.end }, freeSlots } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ---- 6. Client history + preferences profile ------------------- */

  registerLensAction("services", "clientProfileUpsert", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const key = String(p.client || p.clientKey || "").trim().toLowerCase();
      if (!key) return { ok: false, error: "client name required" };
      if (!s.profiles.has(userId)) s.profiles.set(userId, new Map());
      const profiles = s.profiles.get(userId);
      const existing = profiles.get(key) || {
        clientKey: key, name: String(p.client || key),
        createdAt: new Date().toISOString(), history: [], notes: "", preferences: "",
      };
      existing.name = String(p.client || existing.name);
      if (p.phone !== undefined) existing.phone = String(p.phone);
      if (p.email !== undefined) existing.email = String(p.email);
      if (p.notes !== undefined) existing.notes = String(p.notes);
      if (p.preferences !== undefined) existing.preferences = String(p.preferences);
      if (p.allergies !== undefined) existing.allergies = String(p.allergies);
      if (p.preferredProvider !== undefined) existing.preferredProvider = String(p.preferredProvider);
      existing.updatedAt = new Date().toISOString();
      profiles.set(key, existing);
      return { ok: true, result: { profile: existing } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "clientHistory", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const key = String(p.client || p.clientKey || "").trim().toLowerCase();
      if (!key) return { ok: false, error: "client name required" };
      const profiles = s.profiles.get(userId);
      const profile = profiles?.get(key) || { clientKey: key, name: key, history: [], preferences: "", notes: "" };
      // Derive history from bookings + payments.
      const bookings = svcList(s.bookings, userId)
        .filter(b => (b.client || "").trim().toLowerCase() === key)
        .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time));
      const payments = svcList(s.payments, userId)
        .filter(x => (x.client || "").trim().toLowerCase() === key && x.status === "captured");
      const visits = bookings.filter(b => b.status === "completed").length;
      const totalSpend = Math.round(payments.reduce((sum, x) => sum + x.total, 0) * 100) / 100;
      const lastVisit = bookings.find(b => b.status === "completed")?.date || null;
      const serviceFreq = {};
      for (const b of bookings) serviceFreq[b.service] = (serviceFreq[b.service] || 0) + 1;
      const favoriteService = Object.entries(serviceFreq).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
      const noShows = bookings.filter(b => b.status === "no_show").length;
      return {
        ok: true,
        result: {
          profile, visits, totalSpend, lastVisit, favoriteService, noShows,
          bookings: bookings.slice(0, 25),
          rebookSuggestion: favoriteService
            ? `Rebook ${favoriteService}${profile.preferredProvider ? ` with ${profile.preferredProvider}` : ""}`
            : null,
        },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "clientProfileList", (ctx, artifact, _params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const profiles = s.profiles.get(userId);
      const list = profiles ? [...profiles.values()] : [];
      list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
      return { ok: true, result: { profiles: list, count: list.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "clientProfileDelete", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const key = String(p.clientKey || p.client || "").trim().toLowerCase();
      if (!key) return { ok: false, error: "clientKey required" };
      const profiles = s.profiles.get(userId);
      if (!profiles || !profiles.has(key)) return { ok: false, error: "profile not found" };
      profiles.delete(key);
      return { ok: true, result: { removed: true, clientKey: key } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  /* ---- 7. Recurring appointments + waitlist ----------------------- */

  registerLensAction("services", "recurringSeries", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const start = minsFromHHMM(p.time);
      if (start == null) return { ok: false, error: "valid time (HH:MM) required" };
      if (!p.client) return { ok: false, error: "client name required" };
      const freq = ["weekly", "biweekly", "monthly"].includes(p.frequency) ? p.frequency : "weekly";
      const stepDays = freq === "monthly" ? 30 : freq === "biweekly" ? 14 : 7;
      const occurrences = Math.min(26, Math.max(1, Number(p.occurrences) || 4));
      const duration = Math.max(5, Number(p.duration) || 30);
      const staff = String(p.staff || "Unassigned");
      const seriesId = svcId("ser");
      const list = svcList(s.bookings, userId);
      const created = [];
      const skipped = [];
      const base = new Date(`${p.date || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
      for (let i = 0; i < occurrences; i++) {
        const d = new Date(base.getTime() + i * stepDays * 86400000);
        const date = d.toISOString().slice(0, 10);
        const conflict = list.find(b =>
          b.staff === staff && b.date === date && b.status !== "cancelled" &&
          start < b.startMin + b.duration && start + duration > b.startMin);
        if (conflict) { skipped.push({ date, reason: "conflict" }); continue; }
        const booking = {
          id: svcId("bk"), seriesId, occurrence: i + 1,
          client: String(p.client),
          clientUserId: p.clientUserId ? String(p.clientUserId) : null,
          service: String(p.service || "Service"),
          staff, date, time: hhmmFromMins(start), startMin: start, duration,
          price: Math.max(0, Number(p.price) || 0),
          status: "booked", source: "recurring", frequency: freq,
          createdAt: new Date().toISOString(),
        };
        list.push(booking);
        created.push(booking);
      }
      return {
        ok: true,
        result: { seriesId, frequency: freq, created, createdCount: created.length, skipped },
      };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "recurringSeriesCancel", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const seriesId = String((params || {}).seriesId || "");
      if (!seriesId) return { ok: false, error: "seriesId required" };
      const list = svcList(s.bookings, userId);
      let cancelled = 0;
      for (const b of list) {
        if (b.seriesId === seriesId && b.status !== "cancelled" && b.status !== "completed") {
          b.status = "cancelled";
          b.cancelledAt = new Date().toISOString();
          cancelled++;
        }
      }
      if (cancelled === 0) return { ok: false, error: "no active bookings found for this series" };
      return { ok: true, result: { seriesId, cancelled } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "waitlistAdd", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      if (!p.client) return { ok: false, error: "client name required" };
      const entry = {
        id: svcId("wl"),
        client: String(p.client),
        clientUserId: p.clientUserId ? String(p.clientUserId) : null,
        service: p.service ? String(p.service) : null,
        staff: p.staff ? String(p.staff) : null,
        preferredDate: p.preferredDate ? String(p.preferredDate) : null,
        contact: { phone: String(p.phone || ""), email: String(p.email || "") },
        priority: ["high", "normal", "low"].includes(p.priority) ? p.priority : "normal",
        status: "waiting",
        createdAt: new Date().toISOString(),
      };
      svcList(s.waitlist, userId).push(entry);
      return { ok: true, result: { entry } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "waitlistList", (ctx, artifact, _params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const order = { high: 0, normal: 1, low: 2 };
      // Legacy tombstones (status "removed" from the old soft-delete)
      // are not entries anymore — neither listed nor counted.
      const list = svcList(s.waitlist, userId).filter(w => w.status !== "removed")
        .sort((a, b) => (order[a.priority] - order[b.priority]) ||
          (a.createdAt || "").localeCompare(b.createdAt || ""));
      const counts = { waiting: 0, offered: 0, booked: 0 };
      for (const w of list) counts[w.status] = (counts[w.status] || 0) + 1;
      return { ok: true, result: { waitlist: list, count: list.length, counts } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "waitlistPromote", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const p = params || {};
      const wl = svcList(s.waitlist, userId);
      const entry = wl.find(w => w.id === p.id);
      if (!entry) return { ok: false, error: "waitlist entry not found" };
      if (entry.status === "booked") return { ok: false, error: "already booked" };
      const start = minsFromHHMM(p.time);
      if (start == null) return { ok: false, error: "valid time (HH:MM) required" };
      const date = String(p.date || entry.preferredDate || new Date().toISOString().slice(0, 10));
      const duration = Math.max(5, Number(p.duration) || 30);
      const staff = String(p.staff || entry.staff || "Unassigned");
      const list = svcList(s.bookings, userId);
      const conflict = list.find(b =>
        b.staff === staff && b.date === date && b.status !== "cancelled" &&
        start < b.startMin + b.duration && start + duration > b.startMin);
      if (conflict) return { ok: false, error: "target slot has a conflict" };
      const booking = {
        id: svcId("bk"),
        client: entry.client, clientUserId: entry.clientUserId,
        service: entry.service || String(p.service || "Service"),
        staff, date, time: hhmmFromMins(start), startMin: start, duration,
        price: Math.max(0, Number(p.price) || 0),
        status: "booked", source: "waitlist", waitlistId: entry.id,
        createdAt: new Date().toISOString(),
      };
      list.push(booking);
      entry.status = "booked";
      entry.bookingId = booking.id;
      entry.promotedAt = new Date().toISOString();
      return { ok: true, result: { booking, entry } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "waitlistRemove", (ctx, artifact, params) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const list = svcList(s.waitlist, userId);
      const idx = list.findIndex(w => w.id === (params || {}).id);
      if (idx < 0) return { ok: false, error: "waitlist entry not found" };
      // A real removal, not a tombstone: the entry leaves the list and
      // every counter derived from it.
      const [entry] = list.splice(idx, 1);
      return { ok: true, result: { removed: true, id: entry.id } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });
  /* ---- 2b. Public booking link (step 15) --------------------------- */
  // The owner makes a link; anyone with the token can see that one business's open slots and book
  // one. The token is the only caller-supplied identifier. Nothing is sent: no email, no text.

  const LINK_DAY = 86400000;
  // eslint-disable-next-line no-control-regex -- control characters are the thing being matched here
  const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, n);
  function findLink(s, token) {
    const t = String(token == null ? "" : token);
    if (t.length < 20) return null;
    for (const [ownerId, links] of s.bookingLinks) {
      const link = links.find((l) => l.token === t);
      if (link) return { link, ownerId };
    }
    return null;
  }
  function linkState(link) {
    if (!link) return "unknown";
    if (link.revokedAt) return "revoked";
    if (link.expiresAt && Date.parse(link.expiresAt) < Date.now()) return "expired";
    return "ok";
  }
  /** Open times on this link's page, going by what the owner told their agent about the day. */
  function pageSlots(s, { link, ownerId }, date, duration) {
    const day = link.shop ? shopDay(globalThis._concordDB, link, date) : null;
    if (day?.closed) return { slots: [], closed: true };
    const open = day ? hhmmFromMins(day.open) : link.open, close = day ? hhmmFromMins(Math.min(day.close, 1439)) : link.close;
    const { slots } = svcFreeSlots(s, ownerId, { date, duration, open, close, staff: link.staff.length ? link.staff : undefined });
    const inHours = day ? slots.filter((x) => minsFromHHMM(x.time) >= day.open && minsFromHHMM(x.time) + duration <= day.close) : slots;
    // Times taken through the shop's chat agent aren't free here either.
    const { busy, places } = link.shop ? shopBusy(globalThis._concordDB, link, date) : { busy: [], places: 1 };
    const mine = svcList(s.bookings, ownerId).filter((b) => b.date === date && b.status !== "cancelled").map((b) => [b.startMin, b.startMin + b.duration]);
    const over = (list, t) => list.filter(([a, b]) => t < b && t + duration > a).length;
    return { slots: inHours.filter((x) => { const t = minsFromHHMM(x.time), chat = over(busy, t); return !chat || chat + over(mine, t) < places; }), closed: false };
  }
  const linkView = (l) => ({
    businessName: l.businessName, services: l.services, staff: l.staff, open: l.open, close: l.close,
    daysAhead: l.daysAhead, expiresAt: l.expiresAt,
  });

  registerLensAction("services", "booking-link-create", (ctx, _a, params = {}) => {
    try {
      const s = svcStore();
      const userId = svcActor(ctx);
      const businessName = clean(params.businessName, 120);
      if (!businessName) return { ok: false, error: "business name required" };
      const services = (Array.isArray(params.services) ? params.services : [])
        .map((x) => ({ name: clean(x?.name, 80), duration: Math.min(480, Math.max(5, Math.round(Number(x?.duration) || 30))), price: Math.max(0, Number(x?.price) || 0) }))
        .filter((x) => x.name).slice(0, 20);
      if (!services.length) return { ok: false, error: "add at least one service people can book" };
      const open = minsFromHHMM(params.open || "09:00"), close = minsFromHHMM(params.close || "17:00");
      if (open == null || close == null || close <= open) return { ok: false, error: "closing time must be after opening time" };
      const days = Math.min(90, Math.max(1, Math.round(Number(params.daysAhead) || 30)));
      const shop = params.shop ? shopSlug(params.shop) : null;
      if (params.shop && !shop) return { ok: false, error: "paste the chat agent's page link, or its short name" };
      const link = {
        id: svcId("bl"), token: randomBytes(24).toString("base64url"), businessName, services,
        staff: (Array.isArray(params.staff) ? params.staff : []).map((x) => clean(x, 60)).filter(Boolean).slice(0, 20),
        open: hhmmFromMins(open), close: hhmmFromMins(close), daysAhead: days,
        expiresAt: params.expiresInDays ? new Date(Date.now() + Math.min(365, Math.max(1, Number(params.expiresInDays))) * LINK_DAY).toISOString() : null,
        revokedAt: null, createdAt: new Date().toISOString(), bookedCount: 0, ...(shop ? { shop } : {}),
      };
      svcList(s.bookingLinks, userId).push(link);
      return { ok: true, result: { link } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "booking-link-list", (ctx) => {
    try {
      const links = svcList(svcStore().bookingLinks, svcActor(ctx)).map((l) => (l.shop ? { ...l, alerts: bookingAlerts(globalThis._concordDB, l.shop, l.token) } : l));
      return { ok: true, result: { links, count: links.length } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "booking-link-revoke", (ctx, _a, params = {}) => {
    try {
      const link = svcList(svcStore().bookingLinks, svcActor(ctx)).find((l) => l.id === params.id);
      if (!link) return { ok: false, error: "booking link not found" };
      link.revokedAt = link.revokedAt || new Date().toISOString();
      return { ok: true, result: { link } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "booking-page-view", (_ctx, _a, params = {}) => {
    try {
      const s = svcStore();
      const hit = findLink(s, params.token);
      const state = linkState(hit?.link);
      if (state === "unknown") return { ok: false, error: "link_not_found" };
      if (state !== "ok") return { ok: false, error: `link_${state}` };
      const { link } = hit;
      const today = new Date().toISOString().slice(0, 10);
      const last = new Date(Date.now() + link.daysAhead * LINK_DAY).toISOString().slice(0, 10);
      const date = String(params.date || today);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > last) {
        return { ok: true, result: { page: linkView(link), date, slots: [], reason: "date_out_of_range", firstDate: today, lastDate: last } };
      }
      const wanted = link.services.find((x) => x.name === params.service) || link.services[0];
      const { slots, closed } = pageSlots(s, hit, date, wanted.duration);
      return { ok: true, result: { page: linkView(link), date, service: wanted.name, slots: slots.map(({ staff, time, duration }) => ({ staff, time, duration })), firstDate: today, lastDate: last, ...(closed ? { reason: "closed_that_day" } : {}) } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

  registerLensAction("services", "booking-page-book", (_ctx, _a, params = {}) => {
    try {
      const s = svcStore();
      const hit = findLink(s, params.token);
      const state = linkState(hit?.link);
      if (state === "unknown") return { ok: false, error: "link_not_found" };
      if (state !== "ok") return { ok: false, error: `link_${state}` };
      const { link, ownerId } = hit;
      const name = clean(params.name, 120);
      if (!name) return { ok: false, error: "name_required" };
      const email = clean(params.email, 160), phone = clean(params.phone, 40);
      if (!email && !phone) return { ok: false, error: "contact_required" };
      const service = link.services.find((x) => x.name === params.service);
      if (!service) return { ok: false, error: "service_not_offered" };
      const date = String(params.date || "");
      const today = new Date().toISOString().slice(0, 10);
      const last = new Date(Date.now() + link.daysAhead * LINK_DAY).toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today || date > last) return { ok: false, error: "date_out_of_range" };
      const start = minsFromHHMM(params.time);
      if (start == null) return { ok: false, error: "valid time (HH:MM) required" };
      // The slot must be one the page actually offers right now — a hand-made time is refused.
      const staff = clean(params.staff, 60) || "Any";
      const { slots, closed } = pageSlots(s, hit, date, service.duration);
      if (closed) return { ok: false, error: "closed_that_day" };
      if (!slots.some((x) => x.time === hhmmFromMins(start) && x.staff === staff)) return { ok: false, error: "slot_taken" };
      if (link.bookedCount >= 500) return { ok: false, error: "link_full" };
      const list = svcList(s.bookings, ownerId);
      const booking = {
        id: svcId("bk"), client: name, clientUserId: null, service: service.name,
        staff: staff === "Any" ? "Unassigned" : staff, date, time: hhmmFromMins(start), startMin: start, duration: service.duration,
        price: service.price, status: "booked", source: "booking-link",
        contact: { phone, email }, notes: clean(params.notes, 500), createdAt: new Date().toISOString(),
      };
      list.push(booking);
      link.bookedCount += 1;
      // A signed-in action is saved by /api/lens/run; this one arrives on a public route, so save it here.
      globalThis._concordSaveStateDebounced?.();
      let told = false;
      try { told = !!link.shop && tellShopOfBooking(globalThis._concordDB, { shop: link.shop, token: link.token, booking }); } catch { /* the booking stands; the note says only what is true */ }
      return { ok: true, result: { booked: { service: booking.service, date, time: booking.time, duration: booking.duration, businessName: link.businessName }, note: `Concord does not send confirmations. ${told ? "The business is being told about your booking now" : "The business will see your booking"}; keep this page's details.` } };
    } catch (e) { return { ok: false, error: String(e?.message || e) }; }
  });

};
