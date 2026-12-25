// A made-up long weekend in Lisbon, with three things wrong for a visitor to find:
// a night with no bed, a hotel with no code, and a passport close to running out.
import { plusDays, registerAppSample } from "../app-sample.js";
import { registerTravelTrunk } from "./trunk.js";

const EMPTY = ["trips", "itinerary", "bookings", "budgets", "checklists", "travelDocs", "travelDocAttachments", "loyaltyAccounts"];
const at = (label, lat, lng) => ({ label, lat, lng, country: "PT" });

async function fill(must, today) {
  const d = (n) => plusDays(today, 12 + n);
  const { trip } = await must("trunk-trip-save", { name: "Lisbon and Sintra", destination: "Lisbon", startDate: d(0), endDate: d(5), travelers: 2, currency: "EUR", place: at("Lisbon, Portugal", 38.7223, -9.1393) });
  const add = (name, input) => must(name, { tripId: trip.id, ...input });
  await add("trunk-companion-save", { name: "Noor", role: "Friend" });
  for (const b of [
    { type: "flight", provider: "Meridian Air", number: "MD 210", from: "EWR", to: "LIS", date: d(0), time: "21:55", endTime: "09:50", confirmationCode: "QX7T2M", seat: "14A, 14B", cost: 1284.6 },
    { type: "hotel", provider: "Casa do Largo", address: "Rua do Norte 14, Lisbon", date: d(1), time: "15:00", endDate: d(3), endTime: "11:00", confirmationCode: "4471902", cost: 412, place: at("Rua do Norte, Lisbon", 38.7119, -9.1438) },
    { type: "rail", provider: "Rossio line", from: "Rossio", to: "Sintra", date: d(3), time: "11:41", endTime: "12:20", confirmationCode: "RS-20418", cost: 9.6 },
    { type: "hotel", provider: "Quinta das Camélias", address: "Sintra", date: d(4), endDate: d(5), cost: 138, place: at("Sintra", 38.7967, -9.3906) },
    { type: "flight", provider: "Meridian Air", number: "MD 209", from: "LIS", to: "EWR", date: d(5), time: "17:00", endTime: "19:55", confirmationCode: "QX7T2M", seat: "15A, 15B" },
  ]) await add("trunk-booking-save", b);
  for (const [n, time, title, location, lat, lng] of [
    [1, "17:30", "Walk the Alfama", "Miradouro das Portas do Sol", 38.7122, -9.1301], [1, "20:00", "Dinner, table for two", "Cais do Sodré", 38.7061, -9.1446],
    [2, "09:30", "Belém before the queues", "Torre de Belém", 38.6916, -9.2160], [2, "13:00", "Lunch and bookshops", "LX Factory", 38.7036, -9.1784],
    [3, "15:00", "Pena Palace", "Sintra", 38.7876, -9.3906], [4, "10:00", "Moorish Castle walk", "Sintra", 38.7925, -9.3893],
  ]) await add("trunk-day-add", { day: d(n), time, title, location, place: at(location, lat, lng) });
  await add("trunk-day-add", { title: "Pastéis de nata, somewhere good" });
  await add("trunk-paper-save", { title: "Your passport", kind: "passport", number: "SAMPLE0417", expiryDate: plusDays(d(5), 120), everyTrip: true });
  await add("trunk-paper-save", { title: "Travel insurance", kind: "insurance", number: "TI-SAMPLE88", expiryDate: d(6) });
  const packed = (await add("trunk-pack-add", { items: ["Passport", "Phone charger", "Walking shoes", "Swimwear", "Reading glasses"] })).items;
  for (const i of [1, 2]) await add("trunk-pack-toggle", { id: packed[i].id, done: true });
  await add("trunk-budget-set", { categories: { travel: 1350, lodging: 600, food: 320, activities: 120 } });
  await add("trunk-spend-add", { what: "Palace tickets", amount: 40, category: "activities", paidBy: "Noor", day: today });
  await add("trunk-spend-add", { what: "Tram passes", amount: 27, category: "travel", paidBy: "You", day: today });
  await add("trunk-note-save", { title: "Trains to Sintra", body: "They go from Rossio, not Santa Apolónia. Tap the same card in and out." });
}
export function registerTravelSample(registerLensAction) {
  registerAppSample(registerLensAction, {
    domain: "travel", name: "trunk-sample", board: "trunk-board", view: ["tripId"], what: "trips", fill,
    register: (put, uid) => { const state = Object.fromEntries(EMPTY.map((k) => [k, new Map()])); registerTravelTrunk(put, { getTravelState: () => state, saveTravelState: () => {}, uid, find: async () => ({ ok: false }), forecast: async () => { throw new Error("off"); }, call: async () => undefined }); },
    allowed: new Set(["trunk-settings-save", "trunk-trip-save", "trunk-read", "trunk-booking-save", "trunk-booking-delete", "trunk-day-add", "trunk-day-delete", "trunk-paper-save", "trunk-paper-delete", "trunk-pack-add", "trunk-pack-toggle", "trunk-pack-delete", "trunk-companion-save", "trunk-companion-delete", "trunk-note-save", "trunk-note-delete", "trunk-budget-set", "trunk-spend-add", "trunk-spend-delete", "trunk-membership-save", "trunk-membership-delete", "trunk-number", "trunk-export"]),
  });
}
