import { registerRestaurantPass } from "./restaurant-pass.js";

/**
 * A made-up restaurant anyone can work, signed in or not.
 *
 * It runs the real pass-* actions on a store that lives only for one call: seed a
 * service, replay the caller's steps in order, return the board. Ids are counted,
 * not random, so the same steps always land on the same tables and tickets.
 * Nothing is saved and no account's records can be reached.
 */
const MAX_STEPS = 60;
const MAX_STEP_CHARS = 4000;
const OPEN = new Set(["pass-settings-save", "pass-dish-save", "pass-dish-delete", "pass-table-save", "pass-booking-create", "pass-booking-transition", "pass-waitlist-add", "pass-waitlist-transition", "pass-supplier-save", "pass-stock-save", "pass-po-generate", "pass-po-mark-sent", "pass-po-receive", "pass-prep-save", "pass-prep-toggle", "pass-temp-log", "pass-waste-add", "pass-shift-save", "pass-shift-delete", "pass-shift-copy-week", "pass-review-reply", "pass-export", "pass-import"]);
const ACCOUNT = "This is a sample. Make a free account to do that with your own restaurant.";
const plus = (day, n) => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);

function openSample(today) {
  const state = {}; const run = new Map(); let n = 0;
  registerRestaurantPass((_d, name, handler) => run.set(name, handler), { getFoodState: () => state, saveStateIfAvailable: () => {}, uid: (p) => `${p}_s${++n}` });
  const ctx = { actor: { userId: "sample" } };
  const call = (name, input = {}) => run.get(name)(ctx, null, { ...input, today });
  const must = (name, input) => { const r = call(name, input); if (!r?.ok) throw new Error(`Sample restaurant: ${name}: ${r?.error}`); return r.result; };

  must("pass-settings-save", { name: "Marlow Street Kitchen", currency: "USD", targetFoodCostPct: 30, cuisine: "Seasonal American", hours: "Tuesday to Sunday, 5 to 10 pm", address: "14 Marlow Street", weekSales: 18400, weekSalesBasis: "last week's till report" });
  const produce = must("pass-supplier-save", { name: "Hudson Produce", contactNote: "Text by 4 pm" }).supplier.id;
  const meat = must("pass-supplier-save", { name: "Ridge Farm Meats", contactNote: "Call before noon" }).supplier.id;
  const stock = {};
  for (const [name, qty, unit, par, caseSize, costPerUnit, storage, supplierId, days] of [
    ["Half chicken", 14, "ea", 40, 20, 5.2, "Walk-in", meat, 2], ["Skirt steak", 9, "kg", 8, 5, 31, "Walk-in", meat, 3], ["Butter", 6, "kg", 8, 5, 9, "Walk-in", produce, 20],
    ["Arborio", 11, "kg", 10, 5, 4.2, "Dry store", produce, null], ["Parmesan", 5, "kg", 4, 2, 24, "Walk-in", produce, 40], ["Lemons", 36, "ea", 30, 60, 0.4, "Walk-in", produce, 9],
  ]) stock[name] = must("pass-stock-save", { name, qty, unit, par, caseSize, costPerUnit, storage, supplierId, expiryDate: days ? plus(today, days) : null }).stock.id;
  const own = (name, qty, unit) => ({ name, stockId: stock[name], qty, unit });
  for (const [name, section, price, salesCount, allergens, lines] of [
    ["Roast chicken, lemon jus", "Mains", 26, 84, ["milk"], [own("Half chicken", 1, "ea"), own("Butter", 50, "g"), own("Lemons", 1, "ea")]],
    ["Mushroom risotto", "Mains", 21, 41, ["milk", "celery"], [own("Arborio", 90, "g"), { name: "Mixed mushrooms", qty: 0.14, unit: "kg", costPerUnit: 14, yieldPct: 90 }, own("Parmesan", 30, "g")]],
    ["Skirt steak, chimichurri", "Mains", 34, 66, [], [{ ...own("Skirt steak", 280, "g"), yieldPct: 88 }, { name: "Herbs", qty: 0.03, unit: "kg", costPerUnit: 18, yieldPct: 70 }]],
    ["Burnt cheesecake", "Sweets", 11, 52, ["milk", "egg", "wheat"], [{ name: "Cream cheese", qty: 0.09, unit: "kg", costPerUnit: 8.5 }, { name: "Eggs", qty: 1, unit: "ea", costPerUnit: 0.32 }]],
  ]) must("pass-dish-save", { name, section, price, salesCount, allergens, lines, allergenStatus: allergens.length ? "declared" : "none-declared" });
  const tables = [["1", 2], ["2", 2], ["3", 4], ["4", 4], ["5", 6], ["6", 8], ["7", 2], ["8", 4]].map(([label, seats]) => must("pass-table-save", { label, seats, section: "Main room" }).table.id);
  for (const [guest, partySize, time, table, to] of [["Okafor", 4, "17:30", 2, "seated"], ["Lindqvist", 2, "19:00", 0, "accepted"], ["Reyes", 6, "19:30", 4, null], ["Haddad", 2, "20:15", 1, "accepted"], ["Moreau", 7, "18:00", 5, "accepted"], ["Castellan", 4, "19:30", 2, "accepted"], ["Whitlock", 3, "18:30", 7, "accepted"], ["Abara", 4, "20:30", 7, "accepted"], ["Sorensen", 2, "21:00", 0, "accepted"]]) {
    const id = must("pass-booking-create", { guest, partySize, date: today, time, tableId: tables[table], notes: guest === "Reyes" ? "One guest with a nut allergy" : "" }).booking.id;
    if (to) must("pass-booking-transition", { bookingId: id, to: "accepted" });
    if (to === "seated") must("pass-booking-transition", { bookingId: id, to });
  }
  must("pass-waitlist-add", { guest: "Marta", partySize: 3, quotedWaitMin: 20 });
  must("pass-po-generate");
  const task = (name, station, qtyPerCover, unit) => ({ name, station, qtyPerCover, unit });
  const prep = must("pass-prep-save", { date: today, covers: 40, tasks: [task("Portion chicken", "Hot line", 0.4, "ea"), task("Mushroom ragout", "Hot line", 0.1, "kg"), task("Pick herbs", "Larder", 0.01, "kg"), task("Whip cream", "Pastry", 0.03, "l")] }).prepList.id;
  for (const taskIndex of [0, 1]) must("pass-prep-toggle", { prepId: prep, taskIndex, done: true });
  for (const back of [0, -7]) for (const [staffName, station, off, start, end, ratePerHour] of [["Ines", "Hot line", 0, "14:00", "23:00", 22], ["Theo", "Larder", 0, "15:00", "22:00", 18], ["Priya", "Floor", 0, "16:30", "23:30", 15], ["Ines", "Hot line", 1, "14:00", "23:00", 22], ["Sam", "Floor", 1, "16:30", "23:30", 15]]) must("pass-shift-save", { staffName, station, date: plus(today, off + back), start, end, ratePerHour });
  must("pass-temp-log", { area: "Walk-in", kind: "cold", tempF: 38, date: today });
  return call;
}

export function registerRestaurantSample(registerLensAction) {
  registerLensAction("food", "pass-sample", (_ctx, _a, params = {}) => {
    const utc = new Date().toISOString().slice(0, 10);
    const near = [-1, 0, 1].map((n) => plus(utc, n));
    const today = near.includes(params.today) ? params.today : utc;
    const steps = Array.isArray(params.steps) ? params.steps : [];
    if (steps.length > MAX_STEPS) return { ok: false, error: "That is as far as the sample goes. Make a free account to keep working, or start the sample again." };
    const call = openSample(today);
    let result = null;
    for (const step of steps) {
      const input = step?.input && typeof step.input === "object" && !Array.isArray(step.input) ? step.input : {};
      if (!OPEN.has(step?.action) || (step.action === "pass-settings-save" && input.published)) return { ok: false, error: ACCOUNT };
      if (JSON.stringify(input).length > MAX_STEP_CHARS) return { ok: false, error: "That is too long for the sample." };
      const r = call(step.action, input);
      if (!r?.ok) return { ok: false, error: r?.error || "The sample could not do that." };
      result = r.result;
    }
    return { ok: true, result: { board: call("pass-board", { date: params.date }).result, result, stepsLeft: MAX_STEPS - steps.length } };
  }, { guestRead: true });
}
