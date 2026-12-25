import { eventTime } from "./handoff/read.js";
import { actorId } from "./lens-authz.js";

/**
 * Restaurant's kitchen and floor records, registered as the food domain's pass-*
 * actions. (server/lib/restaurant.js is Concordia's minigame, not this.)
 */
export function registerRestaurantPass(registerLensAction, { getFoodState, saveStateIfAvailable, uid = null }) {
  // ─── Restaurant — The Pass (approved look 2026-12-22) ────────────────
  // New /lenses/restaurant app calling food-domain pass-* actions (product
  // sheet: no new server domain named restaurant — server/lib/restaurant.js
  // is Concordia's minigame). Operator records only: no payments, bookings
  // requested until accepted, PO "sent" is operator-recorded (Concord does
  // not contact suppliers), reviews own-page from completed bookings only,
  // allergens are an operator declaration, never an allergen-free claim.
  const PASS_ALLERGENS = ["milk", "egg", "fish", "crustacean shellfish", "tree nuts", "peanut", "wheat", "soy", "sesame", "celery", "mustard", "lupin", "molluscs", "sulphites"];
  const passUid = (p) => (uid ? uid(p) : `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  const passRound2 = (n) => Math.round(n * 100) / 100;
  const passNum = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const passDateOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || "")) && !Number.isNaN(Date.parse(`${s}T12:00:00Z`));
  const passTimeOk = (s) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || ""));

  const passUtcDay = () => new Date().toISOString().slice(0, 10);
  const passDayGap = (a, b) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000);
  // The caller sends its own calendar day; it is only believed within a day of the server's.
  const passToday = (params) => (passDateOk(params?.today) && Math.abs(passDayGap(params.today, passUtcDay())) <= 1 ? params.today : passUtcDay());
  const passMins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  // Weight and volume convert inside their own family; anything else must match exactly.
  const PASS_UNITS = { g: ["w", 1], kg: ["w", 1000], oz: ["w", 28.349523125], lb: ["w", 453.59237], ml: ["v", 1], l: ["v", 1000], "fl oz": ["v", 29.5735295625], cup: ["v", 236.5882365], pt: ["v", 473.176473], qt: ["v", 946.352946], gal: ["v", 3785.411784] };
  const passUnit = (u) => String(u || "").trim().toLowerCase().replace(/^lbs$/, "lb");
  function passConvert(qty, from, to) {
    const a = passUnit(from); const b = passUnit(to);
    if (a === b) return qty;
    const x = PASS_UNITS[a]; const y = PASS_UNITS[b];
    return x && y && x[0] === y[0] ? (qty * x[1]) / y[1] : null;
  }
  function passWeek(day) {
    const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const start = d.toISOString().slice(0, 10); d.setUTCDate(d.getUTCDate() + 6);
    return { start, end: d.toISOString().slice(0, 10) };
  }
  function passDoc(ctx) {
    const state = getFoodState(); if (!state) return null;
    if (!(state.restaurantPass instanceof Map)) state.restaurantPass = new Map();
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    if (!state.restaurantPass.has(userId)) {
      state.restaurantPass.set(userId, {
        settings: { name: "", currency: null, targetFoodCostPct: 30, hours: "", address: "", cuisine: "", published: false, turnMinutes: 120, weekSales: null, weekSalesBasis: "" },
        dishes: [], tables: [], bookings: [], waitlist: [], suppliers: [], stock: [],
        purchaseOrders: [], prepLists: [], shifts: [], reviews: [], temps: [], waste: [], audit: [],
      });
    }
    return state.restaurantPass.get(userId);
  }
  function passAudit(doc, action, detail, spiked = false, day = passUtcDay()) {
    doc.audit.push({ id: passUid("aud"), at: new Date().toISOString(), day, action, detail, spiked });
    if (doc.audit.length > 400) doc.audit = doc.audit.slice(-400);
  }
  function passDishView(doc, d) {
    const lines = (d.lines || []).map((l) => {
      const stock = l.stockId ? doc.stock.find((s) => s.id === l.stockId) : null;
      let qty = passNum(l.qty); let cpu = passNum(l.costPerUnit); let costFrom = "typed"; let unitMismatch = false;
      if (stock) {
        costFrom = "stock"; cpu = passNum(stock.costPerUnit);
        if (qty != null) { qty = passConvert(qty, l.unit, stock.unit); unitMismatch = qty == null; }
      }
      const yieldPct = passNum(l.yieldPct);
      const known = qty != null && qty > 0 && cpu != null && cpu >= 0 && (yieldPct == null || (yieldPct > 0 && yieldPct <= 100));
      return { ...l, costPerUnit: cpu, costUnit: stock ? stock.unit : l.unit, costFrom, unitMismatch, lineCost: known ? passRound2((qty * cpu) / ((yieldPct ?? 100) / 100)) : null };
    });
    const unknownCostLines = lines.filter((l) => l.lineCost == null).map((l) => l.name);
    const plateCost = lines.length && !unknownCostLines.length
      ? passRound2(lines.reduce((s, l) => s + l.lineCost, 0)) : null;
    const price = passNum(d.price);
    const target = passNum(d.targetFoodCostPct) ?? doc.settings.targetFoodCostPct ?? 30;
    const foodCostPct = plateCost != null && price != null && price > 0
      ? passRound2((plateCost / price) * 100) : null;
    const costStatus = foodCostPct == null ? "unknown" : foodCostPct <= target ? "on-target" : "over-target";
    const allergenNote = d.allergenStatus === "declared"
      ? `Contains ${(d.allergens || []).join(", ")}, as declared by the restaurant. Traces of others are possible, so ask the kitchen.`
      : d.allergenStatus === "none-declared"
        ? "The restaurant declares none of the listed allergens in this dish. Traces are possible, so ask the kitchen."
        : "Allergens are not declared for this dish. Ask the kitchen before ordering.";
    return {
      ...d, lines, unknownCostLines, plateCost, foodCostPct, costStatus,
      targetFoodCostPct: target,
      suggestedPrice: plateCost != null && target > 0 ? passRound2(plateCost / (target / 100)) : null,
      margin: plateCost != null && price != null ? passRound2(price - plateCost) : null,
      allergenNote,
    };
  }
  function passQuadrants(doc) {
    const views = doc.dishes.map((d) => passDishView(doc, d));
    const eligible = views.filter((v) => v.margin != null && passNum(v.salesCount) != null);
    if (eligible.length < 4) return views.map((v) => ({ ...v, quadrant: null, quadrantBasis: "Menu engineering needs at least 4 dishes with recorded sales counts and margins." }));
    const median = (arr) => { const s = [...arr].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
    const medSales = median(eligible.map((v) => Number(v.salesCount)));
    const medMargin = median(eligible.map((v) => v.margin));
    return views.map((v) => {
      if (v.margin == null || passNum(v.salesCount) == null) return { ...v, quadrant: null, quadrantBasis: "No recorded sales count or margin for this dish." };
      const popular = Number(v.salesCount) >= medSales; const profitable = v.margin >= medMargin;
      return {
        ...v,
        quadrant: popular && profitable ? "star" : popular ? "plowhorse" : profitable ? "puzzle" : "dog",
        quadrantBasis: `Recorded sales vs median ${medSales}, margin vs median ${medMargin} across ${eligible.length} dishes with both.`,
      };
    });
  }
  function passStockView(s, today) {
    const expiry = s.expiryDate && passDateOk(s.expiryDate) ? s.expiryDate : null;
    const daysToExpiry = expiry ? Math.round((Date.parse(`${expiry}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000) : null;
    const countedDaysAgo = s.countedAt && passDateOk(s.countedAt)
      ? Math.max(0, Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${s.countedAt}T12:00:00Z`)) / 86400000)) : null;
    return {
      ...s, daysToExpiry, countedDaysAgo,
      state: daysToExpiry != null && daysToExpiry < 0 ? "expired"
        : daysToExpiry != null && daysToExpiry <= 3 ? "use-soon"
        : passNum(s.par) != null && Number(s.qty) < Number(s.par) ? "below-par" : "in-stock",
      flags: [
        ...(daysToExpiry != null && daysToExpiry < 0 ? ["expired"] : []),
        ...(daysToExpiry != null && daysToExpiry >= 0 && daysToExpiry <= 3 ? ["use-soon"] : []),
        ...(passNum(s.par) != null && Number(s.qty) < Number(s.par) ? ["below-par"] : []),
        ...(countedDaysAgo == null || countedDaysAgo > 7 ? ["stale-count"] : []),
      ],
      stale: countedDaysAgo == null || countedDaysAgo > 7,
      stockValue: passNum(s.costPerUnit) != null ? passRound2(Number(s.qty) * Number(s.costPerUnit)) : null,
    };
  }
  // A guest account id never leaves the server.
  const passBookingOut = ({ guestUserId, ...b }) => ({ ...b, hasAccount: !!guestUserId });
  function passBoard(doc, date, realToday = passUtcDay()) {
    const today = passDateOk(date) ? date : realToday;
    const dishes = passQuadrants(doc);
    const bookings = doc.bookings.filter((b) => b.date === today)
      .sort((a, b) => String(a.time).localeCompare(String(b.time)));
    const covers = bookings.filter((b) => ["accepted", "seated"].includes(b.status))
      .reduce((s, b) => s + Number(b.partySize || 0), 0);
    const requestedCovers = bookings.filter((b) => b.status === "requested")
      .reduce((s, b) => s + Number(b.partySize || 0), 0);
    const tickets = [];
    for (const b of bookings.filter((x) => x.status === "requested")) {
      tickets.push({ id: `t_${b.id}`, kind: "booking", refId: b.id, title: `${b.guest}, ${b.partySize} at ${b.time}`, detail: "Asked for a table. Not accepted yet.", needsYou: true });
    }
    for (const po of doc.purchaseOrders.filter((p) => ["draft", "recorded-sent", "partially-received"].includes(p.status))) {
      const sup = doc.suppliers.find((s) => s.id === po.supplierId);
      tickets.push({ id: `t_${po.id}`, kind: "purchase-order", refId: po.id, title: sup?.name || "No supplier set", detail: po.status === "draft" ? "Drafted. You send it yourself." : po.status === "recorded-sent" ? "You sent it. Waiting for the delivery." : "Part of it is in. The rest is still to come.", needsYou: true });
    }
    for (const p of doc.prepLists.filter((x) => x.date === today && x.status !== "finished")) {
      const done = p.tasks.filter((t) => t.done).length;
      tickets.push({ id: `t_${p.id}`, kind: "prep", refId: p.id, title: `Prep for ${p.covers} covers`, detail: `${done} of ${p.tasks.length} prep jobs done`, needsYou: true });
    }
    for (const r of doc.reviews.filter((x) => !x.reply)) {
      tickets.push({ id: `t_${r.id}`, kind: "review", refId: r.id, title: `${r.rating} of 5`, detail: "A guest review is waiting for your reply.", needsYou: true });
    }
    for (const d of dishes.filter((x) => x.costStatus !== "on-target")) {
      tickets.push({ id: `t_${d.id}`, kind: "plate-cost", refId: d.id, title: d.name, detail: d.costStatus === "unknown" ? "Plate cost not known. A price or an ingredient cost is missing." : `Food cost is ${d.foodCostPct}% and you aim for ${d.targetFoodCostPct}%.`, needsYou: true });
    }
    const verified = doc.reviews.filter((r) => r.byGuest);
    const week = passWeek(today);
    const weekShifts = doc.shifts.filter((x) => x.date >= week.start && x.date <= week.end);
    const labourCostKnown = passRound2(weekShifts.reduce((s, x) => s + (x.labourCost || 0), 0));
    const shiftsWithoutRate = weekShifts.filter((x) => x.labourCost == null).length;
    const wasteTotals = {};
    for (const w of doc.waste) wasteTotals[w.unit] = passRound2((wasteTotals[w.unit] || 0) + Number(w.qty || 0));
    return {
      date: today, settings: doc.settings, dishes,
      tables: doc.tables, bookings: bookings.map(passBookingOut), allBookings: doc.bookings.map(passBookingOut),
      waitlist: doc.waitlist.filter((w) => w.status === "waiting"),
      suppliers: doc.suppliers,
      stock: doc.stock.map((s) => passStockView(s, realToday)),
      purchaseOrders: doc.purchaseOrders,
      prepLists: doc.prepLists.map((p) => ({ ...p, doneCount: p.tasks.filter((t) => t.done).length })),
      shifts: doc.shifts, reviews: doc.reviews, temps: doc.temps.slice(-30),
      tonight: {
        covers, requestedCovers,
        tablesTotal: doc.tables.length,
        tablesOccupied: doc.tables.filter((t) => t.status === "occupied").length,
        tablesFree: doc.tables.filter((t) => t.status === "free").length,
        seatsTotal: doc.tables.reduce((s, t) => s + Number(t.seats || 0), 0),
        ticketsNeedYou: tickets.length,
        basis: "Covers count accepted and seated bookings for this date only; requested covers are shown separately.",
      },
      tickets,
      spiked: doc.audit.filter((a) => a.spiked && (a.day || a.at.slice(0, 10)) === today),
      audit: doc.audit.slice(-40).reverse(),
      reviewsSummary: {
        count: verified.length,
        average: verified.length ? passRound2(verified.reduce((s, r) => s + r.rating, 0) / verified.length) : null,
        legacyUnverifiedCount: doc.reviews.length - verified.length,
        basis: "Only reviews guests wrote themselves after a completed visit count here. Ones you typed in, and older ones with no proof of a visit, are kept out of the average.",
      },
      schedule: {
        weekStart: week.start, weekEnd: week.end,
        shifts: weekShifts.length,
        hours: passRound2(weekShifts.reduce((s, x) => s + (x.hours || 0), 0)),
        labourCostKnown, shiftsWithoutRate,
        labourPct: doc.settings.weekSales > 0 && weekShifts.length && !shiftsWithoutRate
          ? passRound2((labourCostKnown / doc.settings.weekSales) * 100) : null,
        basis: shiftsWithoutRate
          ? `${shiftsWithoutRate} shift(s) have no entered rate, so labour % is not shown. These are planned shifts, not payroll.`
          : `Labour cost from entered rates against ${doc.settings.weekSalesBasis || "operator-entered sales"}. These are planned shifts, not payroll.`,
      },
      waste: {
        entries: doc.waste.slice(-30).reverse(), totalsByUnit: wasteTotals,
        totalCostImpact: passRound2(doc.waste.reduce((s, w) => s + (Number(w.costImpact) || 0), 0)),
        basis: "Waste quantities are totalled per unit, never mixed. Cost impact is operator-entered.",
      },
      allergens: PASS_ALLERGENS,
      note: "Operator records only. No payments are taken here, bookings are requested until you accept them, and Concord does not contact suppliers or guests.",
    };
  }

  registerLensAction("food", "pass-board", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: passBoard(doc, params.date, passToday(params)) };
  });

  registerLensAction("food", "pass-settings-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    if (params.currency != null && params.currency !== "" && !/^[A-Z]{3}$/.test(String(params.currency))) {
      return { ok: false, error: "Currency must be a 3-letter code you choose (for example USD)." };
    }
    const s = doc.settings;
    for (const k of ["name", "hours", "address", "cuisine", "weekSalesBasis"]) {
      if (params[k] != null) s[k] = String(params[k]).slice(0, 300);
    }
    if (params.currency != null) s.currency = params.currency === "" ? null : String(params.currency);
    if (params.targetFoodCostPct != null) {
      const t = passNum(params.targetFoodCostPct);
      if (t == null || t <= 0 || t >= 100) return { ok: false, error: "Target food cost must be between 1 and 99 percent." };
      s.targetFoodCostPct = t;
    }
    if (params.turnMinutes != null) {
      const m = passNum(params.turnMinutes);
      if (m == null || m < 15 || m > 480) return { ok: false, error: "Table time must be 15 to 480 minutes." };
      s.turnMinutes = Math.round(m);
    }
    if (params.weekSales === "" || params.weekSales === null) s.weekSales = null;
    else if (params.weekSales !== undefined) {
      const w = passNum(params.weekSales);
      if (w == null || w < 0) return { ok: false, error: "Week sales must be a number you enter, or blank." };
      s.weekSales = w > 0 ? w : null;
    }
    if (params.published != null) {
      if (params.published && !s.name.trim()) return { ok: false, error: "Name your restaurant before publishing its page." };
      s.published = !!params.published;
      if (s.published && !s.pageId) s.pageId = `${s.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "restaurant"}-${Math.random().toString(36).slice(2, 8)}`;
    }
    passAudit(doc, "settings", s.published ? "Page published by operator" : "Settings saved");
    saveStateIfAvailable();
    return { ok: true, result: { settings: s } };
  });

  registerLensAction("food", "pass-dish-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    if (params.allergenFreeClaim) {
      return { ok: false, error: "An allergen-free claim cannot be recorded here. Declare the allergens in the dish; cross-contact is never guaranteed." };
    }
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "Dish name required." };
    const allergenStatus = ["declared", "none-declared", "unknown"].includes(params.allergenStatus) ? params.allergenStatus : "unknown";
    const allergens = Array.isArray(params.allergens) ? params.allergens.map((a) => String(a).toLowerCase()) : [];
    const badAllergen = allergens.find((a) => !PASS_ALLERGENS.includes(a));
    if (badAllergen) return { ok: false, error: `"${badAllergen}" is not in the allergen list (${PASS_ALLERGENS.join(", ")}).` };
    if (allergenStatus === "declared" && !allergens.length) return { ok: false, error: "Declared status needs at least one named allergen, or use unknown / none-declared." };
    let nutrition = null;
    if (params.nutrition != null) {
      const kcal = passNum(params.nutrition.kcal);
      const source = String(params.nutrition.source || "").trim();
      if (kcal == null || kcal < 0) return { ok: false, error: "Nutrition kcal must be a number, or leave nutrition out." };
      if (!source) return { ok: false, error: "Nutrition needs its source named (how it was worked out), or leave it out." };
      nutrition = { kcal, source };
    }
    const lines = (Array.isArray(params.lines) ? params.lines : []).slice(0, 40).map((l) => ({
      name: String(l.name || "").trim() || "Ingredient",
      stockId: l.stockId && doc.stock.some((s) => s.id === l.stockId) ? l.stockId : null,
      qty: passNum(l.qty), unit: String(l.unit || "").slice(0, 20),
      costPerUnit: passNum(l.costPerUnit),
      yieldPct: passNum(l.yieldPct),
    }));
    for (const l of lines) {
      if (l.yieldPct != null && (l.yieldPct <= 0 || l.yieldPct > 100)) return { ok: false, error: `Yield for ${l.name} must be 1–100%.` };
      if (l.qty != null && l.qty < 0) return { ok: false, error: `Quantity for ${l.name} cannot be negative.` };
      if (l.costPerUnit != null && l.costPerUnit < 0) return { ok: false, error: `Cost for ${l.name} cannot be negative.` };
    }
    const price = passNum(params.price);
    if (price != null && price < 0) return { ok: false, error: "Price cannot be negative." };
    const existing = params.id ? doc.dishes.find((d) => d.id === params.id) : null;
    const dish = existing || { id: passUid("dish"), createdAt: new Date().toISOString() };
    Object.assign(dish, {
      name, kind: params.kind === "drink" ? "drink" : "food",
      section: String(params.section || "").slice(0, 60),
      price, targetFoodCostPct: passNum(params.targetFoodCostPct),
      allergenStatus, allergens: allergenStatus === "declared" ? allergens : [],
      lines, nutrition,
      salesCount: passNum(params.salesCount),
      salesBasis: params.salesCount != null ? String(params.salesBasis || "operator-entered count") : "",
      updatedAt: new Date().toISOString(),
    });
    if (!existing) doc.dishes.push(dish);
    passAudit(doc, "dish", `Dish saved: ${name}`);
    saveStateIfAvailable();
    return { ok: true, result: { dish: passDishView(doc, dish) } };
  });

  registerLensAction("food", "pass-dish-delete", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const i = doc.dishes.findIndex((d) => d.id === params.id);
    if (i < 0) return { ok: false, error: "Dish not found." };
    const [gone] = doc.dishes.splice(i, 1);
    passAudit(doc, "dish", `Dish deleted: ${gone.name}`);
    saveStateIfAvailable();
    return { ok: true, result: { id: gone.id, deleted: true } };
  });

  registerLensAction("food", "pass-table-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const label = String(params.label || "").trim();
    const seats = Math.round(passNum(params.seats) || 0);
    if (!label) return { ok: false, error: "Table label required." };
    if (seats < 1 || seats > 50) return { ok: false, error: "Seats must be 1–50." };
    const existing = params.id ? doc.tables.find((t) => t.id === params.id)
      : doc.tables.find((t) => t.label.toLowerCase() === label.toLowerCase() && !t.legacyId);
    if (params.id && !existing) return { ok: false, error: "Table not found." };
    const table = existing || { id: passUid("tbl"), status: "free", bookingId: null };
    Object.assign(table, { label, seats, section: String(params.section || "Main").slice(0, 60) });
    if (params.status && ["free", "needs-clearing", "out-of-service"].includes(params.status) && table.status !== "occupied") {
      table.status = params.status; if (params.status === "free") table.bookingId = null;
    }
    if (!existing) doc.tables.push(table);
    saveStateIfAvailable();
    return { ok: true, result: { table } };
  });

  registerLensAction("food", "pass-booking-create", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const guest = String(params.guest || "").trim();
    const partySize = Math.round(passNum(params.partySize) || 0);
    if (!guest) return { ok: false, error: "Guest name required." };
    if (partySize < 1 || partySize > 100) return { ok: false, error: "Party size must be 1–100." };
    if (!passDateOk(params.date)) return { ok: false, error: "Booking date must be a real date (YYYY-MM-DD)." };
    if (!passTimeOk(params.time)) return { ok: false, error: "Booking time must be HH:MM (24-hour)." };
    const table = params.tableId ? doc.tables.find((t) => t.id === params.tableId) : null;
    if (params.tableId && !table) return { ok: false, error: "That table is not on your floor plan." };
    // Payment/deposit/card fields are never read or stored — no payments here.
    const booking = {
      id: passUid("bk"), guest, partySize, date: params.date, time: params.time,
      tableId: table?.id || null, notes: String(params.notes || "").slice(0, 300),
      contactNote: String(params.contactNote || "").slice(0, 120),
      source: params.source === "guest-request" ? "guest-request" : params.source === "import" ? "import" : "host",
      status: "requested", calendar: null,
      createdAt: new Date().toISOString(),
    };
    doc.bookings.push(booking);
    passAudit(doc, "booking", `Booking asked for: ${guest}, ${partySize} at ${booking.time} on ${booking.date}`);
    saveStateIfAvailable();
    return { ok: true, result: { booking, note: "In the book as a request. Accept it to hold a table." } };
  });

  registerLensAction("food", "pass-booking-transition", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const booking = doc.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "Booking not found in your book." };
    const to = String(params.to || "");
    const allowed = {
      requested: ["accepted", "cancelled"],
      accepted: ["seated", "cancelled", "no-show"],
      seated: ["completed"],
      completed: [], cancelled: [], "no-show": [],
    }[booking.status] || [];
    if (!allowed.includes(to)) {
      return { ok: false, error: `A ${booking.status} booking cannot become ${to || "that"}. ${booking.status === "requested" ? "Accept it first." : ""}`.trim() };
    }
    let spiked = false;
    if (to === "accepted") {
      const tableId = params.tableId || booking.tableId;
      const table = tableId ? doc.tables.find((t) => t.id === tableId) : null;
      const turn = passNum(doc.settings.turnMinutes) ?? 120;
      if (tableId && !table) return { ok: false, error: "That table is not on your floor plan." };
      if (table && booking.partySize > table.seats) {
        return { ok: false, error: `Party of ${booking.partySize} does not fit ${table.label}, which seats ${table.seats}. Pick a bigger table or split the party.` };
      }
      if (table) {
        const clash = doc.bookings.find((b) => b.id !== booking.id && b.tableId === table.id
          && ["accepted", "seated"].includes(b.status) && passDateOk(b.date)
          && Math.abs(passDayGap(b.date, booking.date) * 1440 + passMins(b.time) - passMins(booking.time)) < turn);
        if (clash) return { ok: false, error: `Table ${table.label} is already booked at ${clash.time} on ${clash.date} (${clash.guest}), and tables are held for ${turn} minutes. Pick another table or time.` };
        booking.tableId = table.id;
      }
    }
    if (to === "seated") {
      const table = booking.tableId ? doc.tables.find((t) => t.id === booking.tableId) : null;
      if (Math.abs(passDayGap(booking.date, passToday(params))) > 1 || (params.today && booking.date > passToday(params))) {
        return { ok: false, error: `This booking is for ${booking.date}. It can be seated on the day.` };
      }
      if (table && table.status !== "free" && table.bookingId !== booking.id) {
        return { ok: false, error: `Table ${table.label} is ${table.status.replaceAll("-", " ")}. Free it or seat them at another table.` };
      }
      if (table) { table.status = "occupied"; table.bookingId = booking.id; }
      spiked = true;
    }
    if (to === "completed" || to === "cancelled" || to === "no-show") {
      const table = booking.tableId ? doc.tables.find((t) => t.id === booking.tableId) : null;
      if (table && table.bookingId === booking.id) {
        table.status = to === "completed" ? "needs-clearing" : "free";
        table.bookingId = null;
      }
    }
    // A table that won't be used shouldn't keep its place in the calendar.
    if ((to === "cancelled" || to === "no-show") && booking.calendar?.eventId) {
      const off = passCalendar("events-delete", ctx, { id: booking.calendar.eventId });
      Promise.resolve(off).catch(() => {});
      if (off) booking.calendar = null;
    }
    booking.status = to;
    booking[`${to}At`] = new Date().toISOString();
    passAudit(doc, "booking", `Booking ${to}: ${booking.guest}, ${booking.partySize} at ${booking.time} on ${booking.date}`, spiked, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { booking: passBookingOut(booking), spiked, note: spiked ? "Seated." : `Booking ${to}.` } };
  });

  const passCalendar = (action, ctx, params) => globalThis.__concordLensActions?.get?.(`calendar.${action}`)?.(ctx, { id: null, data: {}, meta: {} }, params);
  /** An event the person has since binned in Calendar doesn't count as booked there. */
  const passBinned = (ctx, id) => { const all = globalThis._concordSTATE?.calendarLens?.events?.get?.(ctx?.actor?.userId || ctx?.userId); return [...(all instanceof Map ? all.values() : Array.isArray(all) ? all : [])].some((e) => e.id === id && e.deletedAt); };

  registerLensAction("food", "pass-booking-calendar", async (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const booking = doc.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "Booking not found in your book." };
    const none = (note) => ({ ok: true, result: { booking: passBookingOut(booking), calendarConfirmed: false, deduped: false, note } });
    if (params.remove === true) {
      if (booking.calendar?.eventId) {
        const r = await passCalendar("events-delete", ctx, { id: booking.calendar.eventId });
        if (!r?.ok && !/not found/.test(r?.error || "")) return { ok: false, error: "Calendar did not take it off. Try again." };
      }
      booking.calendar = null;
      saveStateIfAvailable();
      return none("Off your calendar. The booking is still in your book.");
    }
    if (!["accepted", "seated"].includes(booking.status)) return { ok: false, error: "Only an accepted booking goes to Calendar. Accept it first." };
    if (booking.calendar?.confirmed && !passBinned(ctx, booking.calendar.eventId)) {
      return { ok: true, result: { booking: passBookingOut(booking), calendarConfirmed: true, deduped: true, eventId: booking.calendar.eventId, note: "This booking is already in Calendar." } };
    }
    const turn = doc.settings.turnMinutes || 120;
    // Clock time at both ends, and the person's own zone says which moment that is.
    const start = `${booking.date}T${booking.time}:00`;
    const end = new Date(Date.parse(`${start}Z`) + turn * 60000).toISOString().slice(0, 19);
    try {
      const pending = passCalendar("events-create", ctx, {
        title: `Booking: ${booking.guest}, ${booking.partySize} covers${doc.settings.name ? ` at ${doc.settings.name}` : ""}`,
        start: eventTime(start, params.tz), end: eventTime(end, params.tz), tz: params.tz, location: doc.settings.address || "", description: booking.notes || "",
      });
      if (pending === undefined) return none("Calendar is not available right now, so this booking is a record only here. Nothing was added.");
      const r = await pending; const eventId = r?.result?.event?.id || r?.result?.id || null;
      if (r?.ok === false || !eventId) return none(`Calendar did not confirm, so nothing was added.${r?.error ? ` ${r.error}` : ""}`);
      booking.calendar = { confirmed: true, eventId, at: new Date().toISOString() };
      passAudit(doc, "calendar", `In Calendar: ${booking.guest} on ${booking.date} at ${booking.time}`);
      saveStateIfAvailable();
      return { ok: true, result: { booking: passBookingOut(booking), calendarConfirmed: true, deduped: false, eventId, note: `In your Calendar for ${turn} minutes. The guest is not notified.` } };
    } catch (_e) {
      return none("Calendar did not confirm, so nothing was added.");
    }
  });

  registerLensAction("food", "pass-waitlist-add", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const guest = String(params.guest || "").trim();
    const partySize = Math.round(passNum(params.partySize) || 0);
    if (!guest || partySize < 1) return { ok: false, error: "Guest name and party size required." };
    const quoted = passNum(params.quotedWaitMin);
    if (quoted != null && (quoted < 0 || quoted > 600)) return { ok: false, error: "Quoted wait must be 0–600 minutes, as quoted by the host." };
    const entry = {
      id: passUid("wl"), guest, partySize, quotedWaitMin: quoted,
      waitNote: quoted == null ? "No wait quoted." : `Wait of about ${quoted} min quoted by the host.`,
      status: "waiting", joinedAt: new Date().toISOString(),
    };
    doc.waitlist.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "pass-waitlist-transition", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const entry = doc.waitlist.find((w) => w.id === params.id);
    if (!entry || entry.status !== "waiting") return { ok: false, error: "Waitlist party not found or already handled." };
    if (!["seated", "left"].includes(params.to)) return { ok: false, error: "Waitlist party can be seated or marked left." };
    // Sitting down at a table takes it, the same as a booking does, so nobody else is sent there.
    let booking = null;
    if (params.to === "seated" && params.tableId) {
      const table = doc.tables.find((t) => t.id === params.tableId);
      if (!table) return { ok: false, error: "That table is not on your floor plan." };
      if (table.status !== "free") return { ok: false, error: `Table ${table.label} is ${table.status.replaceAll("-", " ")}. Pick another table.` };
      if (entry.partySize > table.seats) return { ok: false, error: `Party of ${entry.partySize} does not fit ${table.label}, which seats ${table.seats}.` };
      const time = passTimeOk(params.time) ? params.time : new Date().toISOString().slice(11, 16);
      booking = { id: passUid("bk"), guest: entry.guest, partySize: entry.partySize, date: passToday(params), time, tableId: table.id, notes: "", contactNote: "", source: "walk-in", status: "seated", calendar: null, createdAt: new Date().toISOString(), seatedAt: new Date().toISOString() };
      doc.bookings.push(booking); table.status = "occupied"; table.bookingId = booking.id;
    }
    entry.status = params.to;
    entry[`${params.to}At`] = new Date().toISOString();
    passAudit(doc, "waitlist", `Walk-in ${params.to}: ${entry.guest}, ${entry.partySize}`, params.to === "seated", passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { entry, ...(booking && { booking }), spiked: params.to === "seated" } };
  });

  registerLensAction("food", "pass-supplier-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "Supplier name required." };
    const existing = params.id ? doc.suppliers.find((s) => s.id === params.id)
      : doc.suppliers.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const supplier = existing || { id: passUid("sup") };
    Object.assign(supplier, { name, contactNote: String(params.contactNote || "").slice(0, 200) });
    if (!existing) doc.suppliers.push(supplier);
    saveStateIfAvailable();
    return { ok: true, result: { supplier } };
  });

  registerLensAction("food", "pass-stock-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const name = String(params.name || "").trim();
    if (!name) return { ok: false, error: "Stock item name required." };
    const qty = passNum(params.qty); const par = passNum(params.par);
    const caseSize = passNum(params.caseSize); const cpu = passNum(params.costPerUnit);
    if (qty == null || qty < 0) return { ok: false, error: "Counted quantity must be 0 or more." };
    if (par != null && par < 0) return { ok: false, error: "Par cannot be negative." };
    if (caseSize != null && caseSize <= 0) return { ok: false, error: "Case size must be above 0." };
    if (cpu != null && cpu < 0) return { ok: false, error: "Cost per unit cannot be negative." };
    if (params.expiryDate && !passDateOk(params.expiryDate)) return { ok: false, error: "Expiry must be a real date or blank." };
    const supplier = params.supplierId ? doc.suppliers.find((s) => s.id === params.supplierId) : null;
    if (params.supplierId && !supplier) return { ok: false, error: "That supplier is not in your list." };
    const existing = params.id ? doc.stock.find((s) => s.id === params.id)
      : doc.stock.find((s) => s.name.toLowerCase() === name.toLowerCase());
    const stock = existing || { id: passUid("stk") };
    Object.assign(stock, {
      name, supplierId: supplier?.id || null, qty, unit: String(params.unit || "ea").slice(0, 20),
      par, caseSize, costPerUnit: cpu,
      expiryDate: params.expiryDate || null,
      storage: String(params.storage || "").slice(0, 60),
      countedAt: passDateOk(params.countedAt) ? params.countedAt : passToday(params),
    });
    if (!existing) doc.stock.push(stock);
    saveStateIfAvailable();
    return { ok: true, result: { stock: passStockView(stock, passToday(params)) } };
  });

  registerLensAction("food", "pass-po-generate", (ctx, _a, _params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const onOrder = new Map();
    for (const po of doc.purchaseOrders) {
      if (po.status === "received") continue;
      for (const l of po.lines) onOrder.set(l.stockId, passRound2((onOrder.get(l.stockId) || 0) + Math.max(0, l.qtyOrdered - l.receivedQty)));
    }
    const short = doc.stock.filter((s) => passNum(s.par) != null && Number(s.qty) < Number(s.par));
    const below = short.filter((s) => Number(s.qty) + (onOrder.get(s.id) || 0) < Number(s.par));
    if (short.length && !below.length) return { ok: true, result: { purchaseOrders: [], note: "Everything below par is already on an open order, so nothing was ordered twice." } };
    if (!below.length) return { ok: true, result: { purchaseOrders: [], note: "Nothing is below the level you keep, so there is nothing to order." } };
    const bySupplier = new Map();
    for (const s of below) {
      const key = s.supplierId || "unassigned";
      if (!bySupplier.has(key)) bySupplier.set(key, []);
      const need = passRound2(Number(s.par) - Number(s.qty) - (onOrder.get(s.id) || 0));
      const cases = passNum(s.caseSize) ? Math.ceil(need / Number(s.caseSize)) : null;
      bySupplier.get(key).push({
        stockId: s.id, name: s.name, unit: s.unit, onHand: s.qty, par: s.par, need,
        caseSize: s.caseSize, cases,
        qtyOrdered: cases != null ? passRound2(cases * Number(s.caseSize)) : need,
        costPerUnit: s.costPerUnit, receivedQty: 0,
      });
    }
    const created = [];
    for (const [supplierId, lines] of bySupplier) {
      const po = {
        id: passUid("po"), supplierId: supplierId === "unassigned" ? null : supplierId,
        lines, status: "draft", supplierContacted: false,
        createdAt: new Date().toISOString(),
        basis: "Drafted from your last count against par, rounded up to whole cases where a case size is recorded.",
      };
      doc.purchaseOrders.push(po); created.push(po);
    }
    passAudit(doc, "order", `${created.length} draft order(s) from par`);
    saveStateIfAvailable();
    return { ok: true, result: { purchaseOrders: created, note: "Drafted. Copy it, send it your usual way, then mark it as sent." } };
  });

  registerLensAction("food", "pass-po-mark-sent", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const po = doc.purchaseOrders.find((p) => p.id === params.poId);
    if (!po) return { ok: false, error: "Order not found." };
    if (po.status !== "draft") return { ok: false, error: `This order is already ${po.status}.` };
    po.status = "recorded-sent";
    po.sentRecordedAt = new Date().toISOString();
    po.supplierContacted = false;
    passAudit(doc, "order", "Order recorded as sent by operator");
    saveStateIfAvailable();
    return { ok: true, result: { purchaseOrder: po, note: "Recorded as sent by you. Concord did not contact the supplier." } };
  });

  registerLensAction("food", "pass-po-receive", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const po = doc.purchaseOrders.find((p) => p.id === params.poId);
    if (!po) return { ok: false, error: "Order not found." };
    if (!["draft", "recorded-sent", "partially-received"].includes(po.status)) {
      return { ok: false, error: `This order is ${po.status} and has nothing left to receive.` };
    }
    const lines = Array.isArray(params.lines) ? params.lines : [];
    if (!lines.length) return { ok: false, error: "Say what actually arrived, line by line." };
    for (const l of lines) {
      const line = po.lines.find((x) => x.stockId === l.stockId);
      if (!line) return { ok: false, error: "A received line is not on this order." };
      const qty = passNum(l.receivedQty);
      if (qty == null || qty <= 0) return { ok: false, error: `Received quantity for ${line.name} must be above 0.` };
      if (line.receivedQty + qty > line.qtyOrdered) {
        return { ok: false, error: `${line.name}: receiving ${qty} would exceed the ${line.qtyOrdered} ordered (${line.receivedQty} already received). Record over-delivery as a stock count instead.` };
      }
      if (l.newCostPerUnit != null && (passNum(l.newCostPerUnit) == null || passNum(l.newCostPerUnit) < 0)) {
        return { ok: false, error: `New cost for ${line.name} must be 0 or more.` };
      }
    }
    for (const l of lines) {
      const line = po.lines.find((x) => x.stockId === l.stockId);
      const qty = Number(l.receivedQty);
      line.receivedQty = passRound2(line.receivedQty + qty);
      const stock = doc.stock.find((s) => s.id === l.stockId);
      if (stock) {
        stock.qty = passRound2(Number(stock.qty) + qty);
        stock.countedAt = passToday(params);
        if (l.newCostPerUnit != null) stock.costPerUnit = Number(l.newCostPerUnit);
        if (l.expiryDate && passDateOk(l.expiryDate)) stock.expiryDate = l.expiryDate;
      }
    }
    const complete = po.lines.every((l) => l.receivedQty >= l.qtyOrdered);
    po.status = complete ? "received" : "partially-received";
    if (complete) po.receivedAt = new Date().toISOString();
    passAudit(doc, "order", complete ? `Delivery taken in: ${doc.suppliers.find((x) => x.id === po.supplierId)?.name || "no supplier set"}` : "Delivery partly received", complete, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { purchaseOrder: po, spiked: complete, note: complete ? "Delivery is on the shelves. Any new price now runs through the dishes that use it." : "Part of it is on the shelves. The rest stays on the rail." } };
  });

  registerLensAction("food", "pass-prep-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    if (!passDateOk(params.date)) return { ok: false, error: "Prep date must be a real date." };
    const covers = Math.round(passNum(params.covers) || 0);
    if (covers < 1 || covers > 10000) return { ok: false, error: "Covers to prep for must be 1 to 10,000." };
    const tasks = (Array.isArray(params.tasks) ? params.tasks : []).slice(0, 60).map((t) => {
      const qpc = passNum(t.qtyPerCover);
      return {
        name: String(t.name || "").trim() || "Prep task",
        station: String(t.station || "Kitchen").slice(0, 40),
        qtyPerCover: qpc, unit: String(t.unit || "portions").slice(0, 20),
        scaledQty: qpc != null ? passRound2(qpc * covers) : null,
        done: false, doneAt: null,
      };
    });
    if (!tasks.length) return { ok: false, error: "Add at least one prep task." };
    const existing = params.id ? doc.prepLists.find((p) => p.id === params.id) : null;
    const prepList = existing || { id: passUid("prep"), createdAt: new Date().toISOString() };
    Object.assign(prepList, { date: params.date, covers, tasks, status: "open" });
    if (!existing) doc.prepLists.push(prepList);
    passAudit(doc, "prep", `Prep list for ${covers} covers on ${params.date}: ${tasks.length} tasks`);
    saveStateIfAvailable();
    return { ok: true, result: { prepList: { ...prepList, doneCount: 0 }, note: `Quantities scaled to ${covers} covers (quantity per cover × covers).` } };
  });

  registerLensAction("food", "pass-prep-toggle", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const prep = doc.prepLists.find((p) => p.id === params.prepId);
    if (!prep) return { ok: false, error: "Prep list not found." };
    const task = prep.tasks[Number(params.taskIndex)];
    if (!task) return { ok: false, error: "Prep task not found." };
    task.done = !!params.done;
    task.doneAt = task.done ? new Date().toISOString() : null;
    const doneCount = prep.tasks.filter((t) => t.done).length;
    const finished = doneCount === prep.tasks.length;
    prep.status = finished ? "finished" : "open";
    if (finished) passAudit(doc, "prep", `Prep finished for ${prep.covers} covers`, true, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { prepList: { ...prep, doneCount }, spiked: finished, note: finished ? "That was the last job, prep is finished." : `${doneCount} of ${prep.tasks.length} prep tasks done.` } };
  });

  registerLensAction("food", "pass-temp-log", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const area = String(params.area || "").trim();
    const tempF = passNum(params.tempF);
    const kind = params.kind === "hot" ? "hot" : "cold";
    if (!area) return { ok: false, error: "Name the unit or holding area." };
    if (tempF == null || tempF < -60 || tempF > 400) return { ok: false, error: "Temperature must be the reading you took, in °F." };
    const flag = kind === "cold" ? (tempF <= 41 ? "in-range" : "above-cold-limit") : (tempF >= 135 ? "in-range" : "below-hot-hold");
    const entry = { id: passUid("tmp"), area, kind, tempF, flag, date: passDateOk(params.date) ? params.date : passToday(params), at: new Date().toISOString() };
    doc.temps.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry, note: `Logged against FDA Food Code reference points (cold 41 °F or below, hot hold 135 °F or above). This log is your record; your health inspector has the final say.` } };
  });

  registerLensAction("food", "pass-waste-add", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const item = String(params.item || "").trim();
    const qty = passNum(params.qty);
    if (!item || qty == null || qty <= 0) return { ok: false, error: "Waste item and quantity above 0 required." };
    const wasted = doc.stock.find((s) => (params.stockId ? s.id === params.stockId : s.name.toLowerCase() === item.toLowerCase()));
    const inStockUnit = wasted ? passConvert(qty, params.unit || "kg", wasted.unit) : null;
    if (wasted && inStockUnit == null) return { ok: false, error: `${wasted.name} is counted in ${wasted.unit}. Log the waste in a unit that converts to that.` };
    if (wasted && inStockUnit > Number(wasted.qty) + 1e-9) return { ok: false, error: `Only ${wasted.qty} ${wasted.unit} of ${wasted.name} is on hand. Recount it first if that is wrong.` };
    const entry = {
      stockId: wasted?.id || null,
      id: passUid("wst"), item, qty, unit: String(params.unit || "kg").slice(0, 20),
      reason: ["spoilage", "overproduction", "prep_waste", "customer_return", "other"].includes(params.reason) ? params.reason : "other",
      costImpact: passNum(params.costImpact) ?? (wasted && passNum(wasted.costPerUnit) != null ? passRound2(inStockUnit * wasted.costPerUnit) : 0),
      date: passDateOk(params.date) ? params.date : passToday(params),
    };
    if (entry.costImpact < 0) return { ok: false, error: "Cost impact cannot be negative." };
    if (wasted) wasted.qty = passRound2(Number(wasted.qty) - inStockUnit);
    doc.waste.push(entry);
    saveStateIfAvailable();
    return { ok: true, result: { entry } };
  });

  registerLensAction("food", "pass-shift-save", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const staffName = String(params.staffName || "").trim();
    if (!staffName) return { ok: false, error: "Staff name required." };
    if (!passDateOk(params.date)) return { ok: false, error: "Shift date must be a real date." };
    if (!passTimeOk(params.start) || !passTimeOk(params.end)) return { ok: false, error: "Shift start and end must be HH:MM." };
    if (params.start === params.end) return { ok: false, error: "A shift needs a start and an end that differ." };
    const rate = passNum(params.ratePerHour);
    if (rate != null && rate < 0) return { ok: false, error: "Rate cannot be negative." };
    const hours = passRound2(((passMins(params.end) - passMins(params.start) + 1440) % 1440) / 60);
    const existing = params.id ? doc.shifts.find((s) => s.id === params.id) : null;
    const shift = existing || { id: passUid("shf") };
    Object.assign(shift, {
      staffName, station: String(params.station || "").slice(0, 40),
      date: params.date, start: params.start, end: params.end, hours,
      ratePerHour: rate, labourCost: rate != null ? passRound2(hours * rate) : null,
    });
    if (!existing) doc.shifts.push(shift);
    saveStateIfAvailable();
    return { ok: true, result: { shift, note: "Shift saved. This is a plan, not payroll." } };
  });

  registerLensAction("food", "pass-shift-delete", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const i = doc.shifts.findIndex((s) => s.id === params.id);
    if (i < 0) return { ok: false, error: "Shift not found." };
    doc.shifts.splice(i, 1);
    saveStateIfAvailable();
    return { ok: true, result: { deleted: true } };
  });

  registerLensAction("food", "pass-shift-copy-week", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const to = passWeek(passDateOk(params.date) ? params.date : passToday(params));
    const shift = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const from = { start: shift(to.start, -7), end: shift(to.end, -7) };
    const last = doc.shifts.filter((x) => x.date >= from.start && x.date <= from.end);
    if (!last.length) return { ok: false, error: "There are no shifts in the week before to copy." };
    let copied = 0;
    for (const x of last) {
      const date = shift(x.date, 7);
      if (doc.shifts.some((y) => y.date === date && y.staffName === x.staffName && y.start === x.start && y.end === x.end)) continue;
      doc.shifts.push({ ...x, id: passUid("shf"), date }); copied++;
    }
    saveStateIfAvailable();
    return { ok: true, result: { copied, note: copied ? `Copied ${copied} shift${copied === 1 ? "" : "s"} from the week before.` : "Those shifts are already on this week." } };
  });

  // ── The page guests see ──
  function passPage(pageId) {
    const docs = getFoodState()?.restaurantPass;
    if (!(docs instanceof Map) || !pageId) return null;
    for (const [ownerId, doc] of docs) if (doc.settings.published && doc.settings.pageId === pageId) return { ownerId, doc };
    return null;
  }
  const passSelf = (ctx) => actorId(ctx) || null;
  const NO_PAGE = { ok: false, error: "This restaurant's page is not published." };

  registerLensAction("food", "pass-page", (ctx, _a, params = {}) => {
    const at = passPage(String(params.pageId || "")); if (!at) return NO_PAGE;
    const { doc } = at; const s = doc.settings; const me = passSelf(ctx);
    const guestReviews = doc.reviews.filter((r) => r.byGuest);
    return { ok: true, result: {
      name: s.name, cuisine: s.cuisine, hours: s.hours, address: s.address, currency: s.currency,
      menu: doc.dishes.map((d) => ({ id: d.id, name: d.name, section: d.section, kind: d.kind, price: d.price, allergenStatus: d.allergenStatus, allergens: d.allergens })),
      reviews: guestReviews.map((r) => ({ id: r.id, rating: r.rating, text: r.text, on: r.createdAt.slice(0, 10), reply: r.reply?.text || null })),
      average: guestReviews.length ? passRound2(guestReviews.reduce((n, r) => n + r.rating, 0) / guestReviews.length) : null,
      yours: !!me && me === at.ownerId,
      requests: me ? doc.bookings.filter((b) => b.guestUserId === me).map((b) => ({ id: b.id, date: b.date, time: b.time, partySize: b.partySize, status: b.status, reviewed: doc.reviews.some((r) => r.bookingId === b.id) })) : [],
    } };
  }, { guestRead: true });

  registerLensAction("food", "pass-page-request", (ctx, _a, params = {}) => {
    const at = passPage(String(params.pageId || "")); if (!at) return NO_PAGE;
    const me = passSelf(ctx); if (me && me === at.ownerId) return { ok: false, error: "This is your own page. Add the booking on the Floor instead." };
    if (!me) return { ok: false, error: "Sign in to ask for a table, so the restaurant's answer can reach you." };
    const guest = String(params.guest || "").trim().slice(0, 80); const partySize = Math.round(passNum(params.partySize) || 0);
    if (!guest) return { ok: false, error: "Your name is needed for the booking." };
    if (partySize < 1 || partySize > 100) return { ok: false, error: "Party size must be 1 to 100." };
    if (!passDateOk(params.date) || !passTimeOk(params.time)) return { ok: false, error: "Pick a date and a time." };
    const away = passDayGap(params.date, passToday(params));
    if (away < 0) return { ok: false, error: "That date has passed." };
    if (away > 366) return { ok: false, error: "Tables can be asked for up to a year ahead." };
    const open = at.doc.bookings.filter((b) => b.guestUserId === me && b.status === "requested");
    if (open.some((b) => b.date === params.date && b.time === params.time)) return { ok: false, error: "You have already asked for that time." };
    if (open.length >= 5) return { ok: false, error: "You have five requests waiting here. Wait for an answer before sending more." };
    const booking = { id: passUid("bk"), guest, partySize, date: params.date, time: params.time, tableId: null, notes: String(params.notes || "").slice(0, 300), contactNote: "", source: "guest-request", guestUserId: me, status: "requested", calendar: null, createdAt: new Date().toISOString() };
    at.doc.bookings.push(booking);
    passAudit(at.doc, "booking", `Table asked for on your page: ${guest} · ${partySize} · ${booking.date} ${booking.time}`, false, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { id: booking.id, status: "requested", note: "Your request is in the restaurant's book. It is not a booking until they accept it. Come back to this page to see their answer." } };
  });

  registerLensAction("food", "pass-page-cancel", (ctx, _a, params = {}) => {
    const at = passPage(String(params.pageId || "")); if (!at) return NO_PAGE;
    const me = passSelf(ctx); const b = me && at.doc.bookings.find((x) => x.id === params.id && x.guestUserId === me);
    if (!b) return { ok: false, error: "That request is not yours, or it is gone." };
    if (!["requested", "accepted"].includes(b.status)) return { ok: false, error: `This booking is already ${b.status}.` };
    b.status = "cancelled"; b.cancelledAt = new Date().toISOString();
    if (b.calendar?.eventId) {
      const owner = { ...ctx, userId: at.ownerId, actor: { userId: at.ownerId, id: at.ownerId } };
      const off = passCalendar("events-delete", owner, { id: b.calendar.eventId });
      Promise.resolve(off).catch(() => {});
      if (off) b.calendar = null;
    }
    passAudit(at.doc, "booking", `Cancelled by the guest: ${b.guest} on ${b.date} at ${b.time}`, false, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { id: b.id, status: b.status, note: "Cancelled. The restaurant's book shows it." } };
  });

  registerLensAction("food", "pass-page-review", (ctx, _a, params = {}) => {
    const at = passPage(String(params.pageId || "")); if (!at) return NO_PAGE;
    const me = passSelf(ctx);
    if (me && me === at.ownerId) return { ok: false, error: "You can't review your own restaurant." };
    const b = me && at.doc.bookings.find((x) => x.id === params.id && x.guestUserId === me);
    if (!b) return { ok: false, error: "A review needs a visit you booked here." };
    if (b.status !== "completed") return { ok: false, error: "You can review once the visit is finished." };
    if (at.doc.reviews.some((r) => r.bookingId === b.id)) return { ok: false, error: "This visit already has its review." };
    const rating = Math.round(passNum(params.rating) || 0); const text = String(params.text || "").trim().slice(0, 1000);
    if (rating < 1 || rating > 5) return { ok: false, error: "Pick 1 to 5." };
    if (!text) return { ok: false, error: "Write a line about the visit." };
    at.doc.reviews.push({ id: passUid("rev"), bookingId: b.id, guest: b.guest, rating, text, source: "guest", byGuest: true, verifiedVisitBasis: `Written by the guest after their visit on ${b.date}.`, reply: null, createdAt: new Date().toISOString() });
    passAudit(at.doc, "review", `A guest left a review (${rating} of 5)`, false, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { note: "Your review is on the page." } };
  });

  registerLensAction("food", "pass-review-create", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const booking = doc.bookings.find((b) => b.id === params.bookingId);
    if (!booking) return { ok: false, error: "A review needs a booking in your book." };
    if (booking.status !== "completed") {
      return { ok: false, error: `That visit is ${booking.status}, not completed. A review can only follow a completed visit.` };
    }
    if (doc.reviews.some((r) => r.bookingId === booking.id)) return { ok: false, error: "That visit already has its review." };
    const rating = Math.round(passNum(params.rating) || 0);
    if (rating < 1 || rating > 5) return { ok: false, error: "Rating must be 1–5." };
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "Review text required." };
    const review = {
      id: passUid("rev"), bookingId: booking.id, guest: booking.guest, rating, text: text.slice(0, 1000),
      source: "own-page", byGuest: false,
      verifiedVisitBasis: `Typed in by the restaurant after the visit on ${booking.date} at ${booking.time}, party of ${booking.partySize}. Not counted in the average.`,
      reply: null, createdAt: new Date().toISOString(),
    };
    doc.reviews.push(review);
    passAudit(doc, "review", `Review recorded (${rating} of 5) from completed booking`);
    saveStateIfAvailable();
    return { ok: true, result: { review } };
  });

  registerLensAction("food", "pass-review-reply", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const review = doc.reviews.find((r) => r.id === params.reviewId);
    if (!review) return { ok: false, error: "Review not found." };
    const text = String(params.text || "").trim();
    if (!text) return { ok: false, error: "Reply text required." };
    review.reply = { text: text.slice(0, 1000), at: new Date().toISOString() };
    passAudit(doc, "review", `Replied to ${review.guest || "a guest"}`, true, passToday(params));
    saveStateIfAvailable();
    return { ok: true, result: { review, spiked: true, note: "Your reply is under the review on your page. The guest is not notified." } };
  });

  registerLensAction("food", "pass-export", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const provenance = `Restaurant Pass export ${new Date().toISOString()} — operator records entered in Concord. Costs, prices, counts and sales are operator-entered; derived figures state their basis in the app. No payment data exists here.`;
    if (params.format === "csv") {
      const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
      const rows = [["dish", "kind", "price", "plate_cost", "food_cost_pct", "target_pct", "cost_status", "allergens_declared", "sales_count_recorded"]];
      for (const d of passQuadrants(doc)) {
        rows.push([d.name, d.kind, d.price ?? "", d.plateCost ?? "", d.foodCostPct ?? "", d.targetFoodCostPct, d.costStatus,
          d.allergenStatus === "declared" ? d.allergens.join("; ") : d.allergenStatus, d.salesCount ?? ""]);
      }
      return { ok: true, result: { format: "csv", filename: "restaurant-menu-costs.csv", content: rows.map((r) => r.map(esc).join(",")).join("\n"), provenance } };
    }
    const payload = {
      provenance, settings: doc.settings,
      dishes: passQuadrants(doc), tables: doc.tables, bookings: doc.bookings.map(passBookingOut),
      waitlist: doc.waitlist, suppliers: doc.suppliers, stock: doc.stock,
      purchaseOrders: doc.purchaseOrders, prepLists: doc.prepLists, shifts: doc.shifts,
      reviews: doc.reviews, temps: doc.temps, waste: doc.waste, audit: doc.audit,
    };
    return { ok: true, result: { format: "json", filename: "restaurant-pass-export.json", content: JSON.stringify(payload, null, 2), provenance } };
  });

  registerLensAction("food", "pass-import", (ctx, _a, params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const kind = String(params.kind || "");
    const rows = Array.isArray(params.rows) ? params.rows.slice(0, 500) : null;
    if (!rows) return { ok: false, error: "Import rows must be a list." };
    let imported = 0; let deduped = 0; const rejected = [];
    rows.forEach((row, idx) => {
      try {
        if (kind === "bookings") {
          const guest = String(row.guest || "").trim();
          const partySize = Math.round(passNum(row.partySize) || 0);
          if (!guest || partySize < 1 || !passDateOk(row.date) || !passTimeOk(row.time)) {
            rejected.push({ row: idx + 1, reason: "Needs guest, party size 1+, a real date and HH:MM time." }); return;
          }
          if (doc.bookings.some((b) => b.guest.toLowerCase() === guest.toLowerCase() && b.date === row.date && b.time === row.time && b.partySize === partySize)) { deduped++; return; }
          doc.bookings.push({
            id: passUid("bk"), guest, partySize, date: row.date, time: row.time, tableId: null,
            notes: String(row.notes || "").slice(0, 300), contactNote: "", source: "import",
            status: "requested", calendar: null, createdAt: new Date().toISOString(),
          });
          imported++;
        } else if (kind === "dishes") {
          const name = String(row.name || "").trim();
          if (!name) { rejected.push({ row: idx + 1, reason: "Dish name required." }); return; }
          if (doc.dishes.some((d) => d.name.toLowerCase() === name.toLowerCase())) { deduped++; return; }
          const price = passNum(row.price);
          doc.dishes.push({
            id: passUid("dish"), name, kind: row.kind === "drink" ? "drink" : "food", section: "",
            price: price != null && price >= 0 ? price : null, targetFoodCostPct: null,
            allergenStatus: "unknown", allergens: [], lines: [], nutrition: null,
            salesCount: passNum(row.salesCount), salesBasis: row.salesCount != null ? "imported count — operator supplied" : "",
            createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
          });
          imported++;
        } else if (kind === "stock") {
          const name = String(row.name || "").trim();
          const qty = passNum(row.qty);
          if (!name || qty == null || qty < 0) { rejected.push({ row: idx + 1, reason: "Stock needs a name and a counted quantity 0+." }); return; }
          if (doc.stock.some((s) => s.name.toLowerCase() === name.toLowerCase())) { deduped++; return; }
          doc.stock.push({
            id: passUid("stk"), name, supplierId: null, qty, unit: String(row.unit || "ea").slice(0, 20),
            par: passNum(row.par), caseSize: passNum(row.caseSize), costPerUnit: passNum(row.costPerUnit),
            expiryDate: passDateOk(row.expiryDate) ? row.expiryDate : null, storage: "",
            countedAt: passToday(params),
          });
          imported++;
        } else {
          rejected.push({ row: idx + 1, reason: `Unknown import kind "${kind}" — use bookings, dishes or stock.` });
        }
      } catch (e) { rejected.push({ row: idx + 1, reason: String(e?.message || e) }); }
    });
    passAudit(doc, "import", `Import ${kind}: ${imported} imported, ${deduped} already present, ${rejected.length} rejected`);
    saveStateIfAvailable();
    return { ok: true, result: { imported, deduped, rejected, note: kind === "bookings" ? "Imported bookings arrive as requests. Accept them in the book to hold tables." : "Imported rows are operator-supplied records; allergens on imported dishes stay unknown until you declare them." } };
  });

  registerLensAction("food", "pass-legacy-import", (ctx, _a, _params = {}) => {
    const doc = passDoc(ctx); if (!doc) return { ok: false, error: "STATE unavailable" };
    const state = getFoodState();
    const userId = ctx?.actor?.userId || ctx?.userId || "anon";
    const imported = { tables: 0, bookings: 0, reviews: 0, page: 0 };
    let deduped = 0;
    for (const t of state.floorplanTables?.get(userId) || []) {
      const legacyId = `floorplan:${t.id}`;
      if (doc.tables.some((x) => x.legacyId === legacyId)) { deduped++; continue; }
      doc.tables.push({
        id: passUid("tbl"), legacyId, label: String(t.label || t.name || "Table"),
        seats: Math.max(1, Math.round(passNum(t.seats ?? t.capacity) || 2)),
        section: String(t.section || "Main"), status: "free", bookingId: null,
      });
      imported.tables++;
    }
    for (const r of state.reservations?.get(userId) || []) {
      const legacyId = `reservation:${r.id}`;
      if (doc.bookings.some((x) => x.legacyId === legacyId)) { deduped++; continue; }
      const date = String(r.date || r.dateTime || "").slice(0, 10);
      const rawTime = String(r.time || String(r.dateTime || "").slice(11, 16) || "");
      const time = passTimeOk(rawTime) ? rawTime : "19:00";
      if (!passDateOk(date)) { deduped++; continue; }
      doc.bookings.push({
        id: passUid("bk"), legacyId,
        guest: String(r.guestName || r.name || "Legacy booking (diner name not stored)"),
        partySize: Math.max(1, Math.round(passNum(r.partySize) || 2)),
        date, time, tableId: null,
        notes: "Imported from the old diner booking store, where it was marked confirmed with nobody accepting it. It lands here as requested — accept it in the book.",
        contactNote: "", source: "import", status: "requested", calendar: null,
        createdAt: new Date().toISOString(),
      });
      imported.bookings++;
    }
    const ownedBiz = [...(state.businesses?.values?.() || [])].filter((b) => b && b.ownerUserId === userId);
    if (ownedBiz.length && !doc.settings.name) {
      const b = ownedBiz[0];
      doc.settings.name = String(b.name || "");
      doc.settings.address = String(b.address || "");
      doc.settings.cuisine = String(b.cuisine || "");
      doc.settings.hours = b.hours && typeof b.hours === "object" ? `${b.hours.open || ""}–${b.hours.close || ""}` : String(b.hours || "");
      imported.page = 1;
    }
    const ownedIds = new Set(ownedBiz.map((b) => b.id));
    for (const r of [...(state.reviews?.values?.() || [])].flatMap((v) => (Array.isArray(v) ? v : [v]))) {
      if (!r || !ownedIds.has(r.bizId)) continue;
      const legacyId = `review:${r.id}`;
      if (doc.reviews.some((x) => x.legacyId === legacyId)) { deduped++; continue; }
      doc.reviews.push({
        id: passUid("rev"), legacyId, bookingId: null,
        guest: "Legacy reviewer (name not stored)",
        rating: Math.min(5, Math.max(1, Math.round(passNum(r.rating) || 3))),
        text: String(r.text || "").slice(0, 1000), source: "own-page",
        verifiedVisitBasis: "legacy-unverified: from the old review store with no completed-booking proof — excluded from the average.",
        reply: null, createdAt: r.createdAt || new Date().toISOString(),
      });
      imported.reviews++;
    }
    passAudit(doc, "import", `Legacy import: ${imported.tables} tables, ${imported.bookings} bookings, ${imported.reviews} reviews, page ${imported.page}; ${deduped} already present`);
    saveStateIfAvailable();
    return { ok: true, result: { imported, deduped, note: "Older Food-lens records copied in once and deduped on re-run. Legacy bookings land as requested; legacy reviews stay labelled unverified and out of the average. Originals are untouched." } };
  });
}
