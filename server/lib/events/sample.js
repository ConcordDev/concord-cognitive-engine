// A made-up supper for forty-eight, with things wrong for a visitor to find: a host down
// for two jobs at once, a party with nowhere to sit, a supplier nobody has booked.
import crypto from "node:crypto";
import { plusDays, registerAppSample } from "../app-sample.js";
import { registerBoxOffice } from "./box.js";

const GUESTS = [
  ["Amara Osei", 2, "yes", ["Squash and sage", "Braised beef"]], ["Ben Achterberg", 1, "yes", ["Braised beef"]], ["Carys Lloyd", 4, "yes", ["Squash and sage", "Squash and sage", "Braised beef", "Trout"]],
  ["Dev Raman", 2, "yes", ["Trout", "Trout"]], ["Elif Demir", 3, "yes", ["Squash and sage", "Braised beef", null]], ["Femi Balogun", 2, "yes", ["Braised beef", "Trout"]], ["Greta Lind", 1, "maybe", []], ["Hana Mori", 2, "yes", ["Trout", "Squash and sage"]],
  ["Ivo Petrov", 5, "yes", ["Braised beef", "Braised beef", "Squash and sage", "Trout", "Trout"]], ["Jo Whitlock", 2, "waiting", []], ["Kofi Mensah", 1, "yes", ["Braised beef"]], ["Lucía Prado", 2, "yes", ["Squash and sage", "Trout"]], ["Marek Nowak", 1, "no", []], ["Nadia Haddad", 3, "yes", ["Trout", "Squash and sage", "Braised beef"]], ["Oona Kelly", 2, "waiting", []], ["Priya Shah", 4, "yes", ["Squash and sage", "Squash and sage", "Trout", "Trout"]],
];

async function fill(must, today) {
  const day = plusDays(today, 9), { event } = await must("box-event-save", { name: "The Lantern Supper", kind: "party", day, start: "18:30", end: "23:00", venue: "The Old Glasshouse", address: "Walled garden, Mill Lane", host: "Rowan and Tess", places: 48, replyBy: plusDays(today, 6), starter: false });
  const add = (name, input) => must(name, { eventId: event.id, ...input });
  await add("box-design-save", { theme: "marquee", layout: "letter-board", headline: "The Lantern Supper", line: "One long evening under glass", blurb: "Three courses from the garden, a lantern each to carry home, and a band who only know slow songs.", meals: ["Squash and sage", "Braised beef", "Trout"], plusOnes: 4, askAccess: true, access: "Step-free from the lane. The gravel path is lit. Ask for a chair with arms.", questions: [{ text: "A song for the band?" }], showCount: true });
  for (const [time, minutes, title, where, who, backstage] of [["16:30", 60, "Hang the lanterns", "Glasshouse", "Tess", true], ["17:15", 45, "Band soundcheck", "Vine end", "Rowan", true], ["18:30", 45, "Doors and cordial", "Garden gate", "Tess"], ["19:00", 15, "Welcome", "Glasshouse", "Tess"], ["19:15", 105, "Supper", "Long tables", "Rowan"], ["21:00", 90, "The band", "Vine end", ""], ["22:30", 30, "Lantern walk", "Orchard", "Rowan"]]) await add("box-show-save", { time, minutes, title, where, who, backstage });
  const ids = {};
  for (const [name, size, reply, meals] of GUESTS) ids[name] = (await add("box-guest-save", { name, email: `${name.split(" ")[0].toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "")}@example.com`, size, reply, people: Array.from({ length: size }, (_, i) => ({ name: i ? "" : name, meal: meals[i] })), access: name === "Nadia Haddad" ? "One wheelchair user, end of a table please" : "" })).guest.id;
  await must("box-publish", { eventId: event.id });
  for (const [label, seats, shape, x, y] of [["Table 1", 8, "round", 20, 27], ["Table 2", 8, "round", 50, 27], ["Table 3", 8, "round", 80, 27], ["Table 4", 8, "round", 20, 70], ["Head table", 6, "rectangle", 62, 72]]) await add("box-table-save", { label, seats, shape, x, y });
  await add("box-seat-all", {}); await add("box-seat", { guestId: ids["Ivo Petrov"] });
  for (const [name, role, cost, spent, contact, arrives, booked] of [["Harrow Kitchen", "Food", 1240, 300, "Mae, 555 0142", "15:00", true], ["The Slow Hours", "Band", 420, 0, "555 0188", "17:00", true], ["Glasshouse Hire", "Chairs and linen", 260, 0, "", "14:00", false]]) await add("box-vendor-save", { name, role, cost, spent, contact, arrives, booked });
  await add("box-money-set", { currency: "USD", limit: 2400 });
  await add("box-line-save", { what: "Lanterns, 60", planned: 180, spent: 164.5, paid: true }); await add("box-line-save", { what: "Printing", planned: 45 });
  await add("box-task-save", { title: "Collect the lanterns", due: plusDays(today, 4), done: true }); await add("box-task-save", { title: "Tell the neighbours about the music", due: plusDays(today, 5) }); await add("box-task-save", { title: "Send Harrow Kitchen the numbers", due: plusDays(today, 6) });
}
export function registerEventsSample(registerLensAction) {
  registerAppSample(registerLensAction, {
    domain: "events", name: "box-sample", board: "box-board", view: ["eventId"], what: "events", fill,
    register: (put, uid) => {
      const state = { events: new Map() }; let n = 0;
      // Counted rather than random, so replaying the same steps lands on the same tickets.
      const random = (size) => crypto.createHash("sha256").update(`lantern ${++n}`).digest().subarray(0, size);
      registerBoxOffice(put, { getEventsState: () => state, saveEvents: () => {}, uid, random, open: () => {}, find: async () => ({ ok: false }), mail: async () => ({ ok: false, reason: "off" }), call: async () => undefined });
    },
    allowed: new Set(["box-event-save", "box-event-copy", "box-event-off", "box-design-save", "box-publish", "box-guest-save", "box-guest-delete", "box-guest-letin", "box-guests-import", "box-check-in", "box-check-out", "box-walk-in", "box-table-save", "box-table-delete", "box-seat", "box-seat-all", "box-show-save", "box-show-delete", "box-show-late", "box-task-save", "box-task-delete", "box-vendor-save", "box-vendor-delete", "box-line-save", "box-line-delete", "box-money-set", "box-export"]),
  });
}
