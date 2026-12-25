// server/lib/travel/read-confirmation.js
//
// Reads the bookings out of a confirmation somebody pastes: an email, the text of
// a PDF, or a calendar file. It copies what the words say. What it can't find it
// leaves empty and names, so the person fills it in; it never fills a gap itself.
import { addDays, airport, landingDay } from "./geo.js";
import { wallAt } from "../handoff/read.js";

const MAX = 60_000;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MON = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const pad = (n) => String(n).padStart(2, "0");
const real = (y, m, d) => { const s = `${y}-${pad(m)}-${pad(d)}`; return m >= 1 && m <= 12 && d >= 1 && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s ? s : null; };
const tidy = (s, n = 120) => String(s || "").replace(/\s+/g, " ").trim().replace(/[\s,;:.|-]+$/, "").slice(0, n) || null;

/** Every date in the text, in order. A date without a year takes the first one on or after `near`. 03/04 could be two days, so it is left out unless one part is over 12. */
export function datesIn(text, near) {
  const out = [], put = (m, y, mo, d) => { const day = y ? real(y, mo, d) : [0, 1].map((n) => real(+near.slice(0, 4) + n, mo, d)).find((x) => x && x >= addDays(near, -2)); if (day) out.push({ at: m.index, end: m.index + m[0].length, day }); };
  const mon = (s) => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;
  const year = "(?:,?\\s+(20\\d\\d))?(?!\\d)";
  for (const m of text.matchAll(/\b(20\d\d)-(\d\d)-(\d\d)/g)) put(m, +m[1], +m[2], +m[3]);
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[ \\-]${MON}\\.?(?:[ ,\\-]+(20\\d\\d))?\\b`, "gi"))) put(m, m[3] ? +m[3] : 0, mon(m[2]), +m[1]);
  for (const m of text.matchAll(new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?${year}`, "gi"))) if (!out.some((o) => m.index < o.end && m.index + m[0].length > o.at)) put(m, m[3] ? +m[3] : 0, mon(m[1]), +m[2]);
  for (const m of text.matchAll(/\b(\d{1,2})[/.](\d{1,2})[/.](20\d\d)\b/g)) { const a = +m[1], b = +m[2]; if (a > 12 && b <= 12) put(m, +m[3], b, a); else if (b > 12 && a <= 12) put(m, +m[3], a, b); else if (a === b) put(m, +m[3], a, b); }
  return out.sort((a, b) => a.at - b.at);
}
/** Every clock time in the text, as 24-hour HH:MM. */
export function timesIn(text) {
  const out = [];
  for (const m of text.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\b\.?|\b([01]?\d|2[0-3]):([0-5]\d)(?!\d|\s*[ap]\.?m)|\b([01]\d|2[0-3])h([0-5]\d)\b/gi)) {
    if (m[3]) { const h = +m[1]; if (h < 1 || h > 12 || +(m[2] || 0) > 59) continue; out.push({ at: m.index, time: `${pad((h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0))}:${m[2] || "00"}` }); }
    else out.push({ at: m.index, time: `${pad(m[4] ?? m[6])}:${m[5] ?? m[7]}` });
  }
  return out;
}
const SIGNS = { "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₩": "KRW", US$: "USD", C$: "CAD", CA$: "CAD", A$: "AUD", AU$: "AUD", NZ$: "NZD", HK$: "HKD", S$: "SGD", R$: "BRL" };
const CODES = new Set(Intl.supportedValuesOf("currency"));
const amount = (s) => { const t = s.replace(/[\s\u00a0']/g, ""); const n = /,\d{2}$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, ""); return Number.isFinite(+n) ? +n : null; };
/** The total paid and its currency. A bare "$" is dollars of some kind, so no currency is claimed for it. */
export function totalIn(text) {
  const num = "(\\d[\\d.,'\\u00a0]*\\d|\\d)", sign = "([A-Z]{1,2}\\$|[€£¥₹₩$])";
  const near = [...text.matchAll(/\b(?:grand total|total (?:price|cost|amount|paid|charged|fare|due)|total|amount (?:paid|charged)|you paid|fare)\b/gi)];
  for (const m of near.reverse()) {
    const bit = text.slice(m.index, m.index + 70).split(/\n\s*\n/)[0];
    const a = bit.match(new RegExp(`${sign}\\s?${num}`)) || null, b = bit.match(new RegExp(`\\b([A-Z]{3})\\s?${num}`)), c = bit.match(new RegExp(`${num}\\s?(€|£|[A-Z]{3})(?![A-Za-z])`));
    if (b && CODES.has(b[1])) return { cost: amount(b[2]), currency: b[1] };
    if (a) return { cost: amount(a[2]), currency: SIGNS[a[1]] || null };
    if (c && (SIGNS[c[2]] || CODES.has(c[2]))) return { cost: amount(c[1]), currency: SIGNS[c[2]] || c[2] };
  }
  return { cost: null, currency: null };
}
/** The code the airline or hotel knows it by. */
export function codeIn(text) {
  const label = "(?:confirmation|booking|reservation|itinerary|record locator|pnr|airline reference|reference)";
  for (const m of text.matchAll(new RegExp(`\\b${label}(?:\\s+(?:code|number|no\\.?|reference|ref\\.?|id|locator|confirmation))*\\s*(?:is|[:#])?\\s*[:#]?\\s*([A-Z0-9][A-Z0-9-]{4,17})\\b`, "gi"))) {
    const c = m[1]; if (c === c.toUpperCase() && !/^(?:20\d\d-\d\d-\d\d|NUMBER|DETAILS|CONFIRMED|CONFIRMATION|REFERENCE|RESERVATION|BOOKING)$/.test(c)) return c;
  }
  return null;
}
/** Text written after a label, up to the end of its line. When the label stands alone, the next line. */
function after(text, label) {
  const m = text.match(new RegExp(`(?:^|\\n)[ \\t>*]*(?:${label})[ \\t]*[:\\-]?[ \\t]*([^\\n]*)(?:\\n+[ \\t>*]*([^\\n]+))?`, "i"));
  return m ? tidy(m[1]) || tidy(m[2]) : null;
}
const near = (text, label, span = 90) => { const m = text.match(new RegExp(label, "i")); return m ? text.slice(m.index, m.index + m[0].length + span) : ""; };
const COMPANY = /\b((?:[A-Z][\w&'’.-]*[ ]){0,4}(?:Airlines?|Airways|Air Lines|Railways?|Rail|Trains|Hotels?|Hostel|Inn|Resort|Suites|Cruises?|Ferries|Rentals?)|(?:TAP )?Air [A-Z][a-z]+(?: [A-Z][a-z]+)?|Hotel [A-Z][\w'’]*(?: (?:[a-z]{1,3} )?[A-Z][\w'’]*){0,3}|Eurostar|Amtrak|Trenitalia|Renfe|Hertz|Avis|Sixt|Europcar|Enterprise|Airbnb|Ryanair|easyJet|Lufthansa|KLM|Emirates|Iberia|JetBlue)\b/;
const company = (text, not = /^$/) => { for (const m of text.matchAll(new RegExp(COMPANY, "g"))) if (!not.test(m[1])) return tidy(m[1].replace(/^(?:Your|With|At|From|The|Thank|Thanks|Welcome|Booking|Flight|Confirmation|Dear)\s+/g, "")); return null; };
const blank = (type) => ({ type, provider: null, number: null, from: null, to: null, date: null, time: null, endDate: null, endTime: null, confirmationCode: null, cost: null, currency: null, address: null, seat: null });

const NOT_PLACES = /^(?:THE|AND|FOR|YOU|ARE|NOT|ALL|MRS|PDF|ETA|PNR|VAT|TAX|JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|MON|TUE|WED|THU|FRI|SAT|SUN|GMT|UTC|EST|PST|CET|BST)$/;

function flights(text, today) {
  const nums = [...text.matchAll(/\b((?:[A-Z]{2}|[A-Z]\d|\d[A-Z]))\s?(\d{1,4})\b/g)].filter((m) => {
    const around = text.slice(Math.max(0, m.index - 26), m.index + 70);
    return /flight|vol\b|operated/i.test(around) || /\b[A-Z]{3}\b[^\n]{0,12}(?:→|->|–|-|to|>)[^\n]{0,12}\b[A-Z]{3}\b/.test(around);
  }).filter((m, i, all) => all.findIndex((x) => x[0].replace(/\s/g, "") === m[0].replace(/\s/g, "")) === i || !all.slice(0, i).some((x) => x[0].replace(/\s/g, "") === m[0].replace(/\s/g, "") && m.index - x.index < 400));
  const days = datesIn(text, today), out = [];
  nums.forEach((m, i) => {
    const start = i ? Math.max(text.lastIndexOf("\n", m.index), nums[i - 1].index + nums[i - 1][0].length) : 0, bit = text.slice(start, nums[i + 1] ? Math.max(text.lastIndexOf("\n", nums[i + 1].index), m.index + m[0].length) : text.length);
    const known = (list) => list.filter((c, j, all) => airport(c) && !CODES.has(c) && !NOT_PLACES.test(c) && all.indexOf(c) === j);
    // "Lisbon (LIS)" and "JFK - LHR" say outright that they are airports. Loose capitals are only used without one of those.
    const inBrackets = known([...bit.matchAll(/\(([A-Z]{3})\)/g)].map((x) => x[1])), joined = known([...bit.matchAll(/\b([A-Z]{3})\s*(?:→|->|–|-|\/|to|>)\s*([A-Z]{3})\b/g)].flatMap((x) => [x[1], x[2]]));
    const places = inBrackets.length > 1 ? inBrackets : joined.length > 1 ? joined : known([...bit.matchAll(/\b([A-Z]{3})\b/g)].map((x) => x[1]));
    const inBit = datesIn(bit, today), first = inBit[0]?.day || days.filter((d) => d.at < m.index).pop()?.day || null;
    const after = bit.slice(Math.max(0, m.index - start)), part = (label) => timesIn(near(after, label, 60))[0]?.time || null;
    const clock = timesIn(after).map((t) => t.time), time = part("\\bdepart") || clock[0] || null, endTime = part("\\barriv") || clock.find((t) => t !== time) || null;
    const b = { ...blank("flight"), number: `${m[1]} ${m[2]}`, from: places[0] || null, to: places[1] || null, date: first, time, endTime: endTime === time ? null : endTime, seat: bit.match(/\bseats?\s*(?:number)?\s*:?\s*(\d{1,2}[A-K](?:\s*,\s*\d{1,2}[A-K])*)\b/i)?.[1] || null, provider: company(text, /hotel|rail|inn\b/i) };
    const landed = datesIn(near(after, "\\barriv", 60), today)[0]?.day;
    if (b.endTime) b.endDate = landed || landingDay({ ...b, a: airport(b.from), b: airport(b.to) }) || null;
    out.push(b);
  });
  return out;
}
function hotel(text, today) {
  const inn = near(text, "check[ -]?in\\b(?! online)"), out = near(text, "check[ -]?out\\b");
  const cut = inn.search(/check[ -]?out/i), a = cut > 0 ? inn.slice(0, cut) : inn, all = datesIn(text, today);
  const date = datesIn(a, today)[0]?.day || all[0]?.day || null;
  return { ...blank("hotel"), provider: after(text, "hotel(?: name)?|property(?: name)?|accommodation") || company(text, /air|rail/i), date, time: timesIn(a)[0]?.time || null, endDate: datesIn(out, today)[0]?.day || all.find((d) => date && d.day > date)?.day || null, endTime: timesIn(out)[0]?.time || null, address: after(text, "address") };
}
function ground(type, text, today) {
  const start = type === "car" ? "pick[ -]?up" : "\\bdepart", end = type === "car" ? "(?:drop[ -]?off|return)" : "\\barriv";
  const s = near(text, start), e = near(text, end), all = datesIn(text, today);
  const cut = s.search(new RegExp(end, "i")), a = cut > 0 ? s.slice(0, cut) : s;
  const pair = text.match(/(?:^|\n)[^\n]*?\b([A-Z][\w'’. ]{2,30}?)\s*(?:→|->|–|\bto\b)\s*([A-Z][\w'’. ]{2,30}?)\s*(?:\n|$|,|\()/);
  const place = (label) => { const p = after(text, label); return p && !/^\W*\d|\b20\d\d\b/.test(p) ? p : null; };
  const from = place(type === "car" ? "pick[ -]?up location|collect from" : "from|origin") || (type !== "car" && tidy(pair?.[1])) || null;
  const to = place(type === "car" ? "(?:drop[ -]?off|return) location" : "to|destination") || (type !== "car" && tidy(pair?.[2])) || null;
  const clock = timesIn(text);
  const date = datesIn(a, today)[0]?.day || all[0]?.day || null, time = timesIn(a)[0]?.time || clock[0]?.time || null;
  const endTime = timesIn(e)[0]?.time || clock.find((t) => t.time !== time)?.time || null;
  return { ...blank(type), provider: company(text, type === "car" ? /air|hotel/i : /hotel/i), number: type === "rail" ? tidy(text.match(/\btrain\s*(?:number|no\.?|#)?\s*:?\s*([A-Z]{0,3}\s?\d{2,5})\b/i)?.[1]) : null, from, to, date, time, endDate: datesIn(e, today)[0]?.day || (endTime && date && type !== "car" ? (time && endTime < time ? addDays(date, 1) : date) : null), endTime };
}

/* ── Machine-readable: a calendar file, or the data airlines and hotels put inside their emails ── */
function calendarFile(text) {
  const lines = text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/), out = []; let e = null;
  const said = (v) => tidy(String(v || "").replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1"), 400);
  const when = (line) => { const m = line?.match(/TZID=([^:;]+)[^:]*:|:/), v = line?.slice(line.lastIndexOf(":") + 1).match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z)?)?/); return v && m ? { date: `${v[1]}-${v[2]}-${v[3]}`, time: v[4] ? `${v[4]}:${v[5]}` : null, utc: !!v[6] } : null; };
  for (const l of lines) {
    if (l === "BEGIN:VEVENT") e = {}; else if (l === "END:VEVENT" && e) { out.push(e); e = null; }
    else if (e) { const k = l.split(/[:;]/)[0]; if (["SUMMARY", "LOCATION", "DESCRIPTION", "UID"].includes(k)) e[k] = said(l.slice(l.indexOf(":") + 1)); else if (k === "DTSTART" || k === "DTEND") e[k] = when(l); }
  }
  return out.filter((x) => x.DTSTART).map((x) => {
    const words = `${x.SUMMARY || ""}\n${x.DESCRIPTION || ""}`, type = typeOf(words), codes = [...words.matchAll(/\b([A-Z]{3})\b/g)].map((m) => m[1]).filter((c) => airport(c) && !CODES.has(c));
    const b = { ...blank(type), provider: type === "flight" ? company(words) : x.SUMMARY || null, date: x.DTSTART.date, time: x.DTSTART.time, endDate: x.DTEND?.date || null, endTime: x.DTEND?.time || null, confirmationCode: codeIn(words), address: type === "flight" ? null : x.LOCATION || null };
    if (type === "flight") Object.assign(b, { from: codes[0] || null, to: codes.find((c) => c !== codes[0]) || null, number: words.match(/\b((?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\s?\d{1,4})\b/)?.[1] || null });
    // A time marked UTC is moved to the clock where it happens, when that place is known. Otherwise it is left out.
    for (const [d, t, w, at] of [["date", "time", x.DTSTART, b.from], ["endDate", "endTime", x.DTEND, b.to]]) if (w?.utc) { const tz = airport(at)?.tz; const wall = tz ? wallAt(`${w.date}T${w.time}:00Z`, tz) : null; b[d] = wall ? wall.slice(0, 10) : w.date; b[t] = wall ? wall.slice(11) : null; }
    // An all-day event ends on the morning after its last day.
    if (!x.DTSTART.time && b.endDate && type !== "hotel") b.endDate = b.endDate > b.date ? addDays(b.endDate, -1) : b.endDate;
    return b;
  });
}
function embedded(text) {
  const out = [], walk = (n) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== "object") return;
    const t = [n["@type"]].flat().join(" "), f = n.reservationFor || {}, wall = (v) => { const m = String(v || "").match(/^(\d{4}-\d\d-\d\d)(?:T(\d\d:\d\d))?/); return m ? [m[1], m[2] || null] : [null, null]; };
    const type = /FlightReservation/.test(t) ? "flight" : /LodgingReservation/.test(t) ? "hotel" : /RentalCar/.test(t) ? "car" : /TrainReservation/.test(t) ? "rail" : /(?:Event|FoodEstablishment|Bus|Taxi)Reservation/.test(t) ? "activity" : null;
    if (type) {
      const at = (p) => p?.iataCode || p?.name || null, b = blank(type), [s, e] = type === "flight" ? [f.departureTime, f.arrivalTime] : type === "hotel" ? [n.checkinTime || n.checkinDate, n.checkoutTime || n.checkoutDate] : type === "car" ? [n.pickupTime, n.dropoffTime] : type === "rail" ? [f.departureTime, f.arrivalTime] : [n.startTime || f.startDate, n.endTime || f.endDate];
      [b.date, b.time] = wall(s); [b.endDate, b.endTime] = wall(e);
      const adr = f.address || f.location?.address;
      Object.assign(b, {
        confirmationCode: tidy(n.reservationNumber, 40), provider: tidy(type === "flight" ? f.airline?.name || f.provider?.name : type === "car" ? f.rentalCompany?.name || n.provider?.name : f.name || n.provider?.name),
        number: type === "flight" ? tidy(`${f.airline?.iataCode || ""} ${String(f.flightNumber || "").replace(/^[A-Z]{2}/, "")}`) : tidy(f.trainNumber),
        from: tidy(at(f.departureAirport) || at(f.departureStation) || at(n.pickupLocation)), to: tidy(at(f.arrivalAirport) || at(f.arrivalStation) || at(n.dropoffLocation)),
        address: tidy(typeof adr === "string" ? adr : adr ? [adr.streetAddress, adr.addressLocality, adr.addressCountry?.name || adr.addressCountry].filter(Boolean).join(", ") : null, 200),
        seat: tidy(n.airplaneSeat || n.reservedTicket?.ticketedSeat?.seatNumber, 20), cost: Number.isFinite(+n.totalPrice) && n.totalPrice !== "" && n.totalPrice != null ? +n.totalPrice : null, currency: CODES.has(n.priceCurrency) ? n.priceCurrency : null,
      });
      if (b.date) out.push(b);
      return;
    }
    Object.values(n).forEach(walk);
  };
  for (const m of text.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script/gi)) { try { walk(JSON.parse(m[1])); } catch { /* that block isn't readable; the words still are */ } }
  return out;
}
/** An email file as it is saved to disk, turned back into words. */
function unwrap(raw) {
  let t = raw;
  if (/^content-transfer-encoding:\s*quoted-printable/im.test(t)) t = Buffer.from(t.replace(/=\r?\n/g, "").replace(/[\u0080-\uffff]+/g, (c) => [...Buffer.from(c)].map((x) => `=${x.toString(16).toUpperCase()}`).join("")).replace(/=([0-9A-F]{2})/gi, (_m, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
  return t;
}
const words = (t) => t.replace(/<(?:style|script)[\s\S]*?<\/(?:style|script)>/gi, " ").replace(/<(?:br|\/p|\/div|\/tr|\/h\d|\/li)[^>]*>/gi, "\n").replace(/<\/td>/gi, "  ").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/gi, " ").replace(/&euro;/gi, "€").replace(/&pound;/gi, "£").replace(/&(?:rarr|#8594);/gi, "→").replace(/&amp;/gi, "&").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** What sort of booking the words are about, by how often each sort's own words come up. */
export function typeOf(text) {
  const n = (re) => (text.match(re) || []).length;
  const score = [
    ["flight", n(/\b(?:flight|airline|airlines|airways|boarding|terminal|baggage)\b/gi)], ["hotel", n(/\b(?:hotel|hostel|check[ -]?in|check[ -]?out|nights?|room|guests?)\b/gi)],
    ["car", n(/\b(?:car (?:hire|rental)|rental car|pick[ -]?up|drop[ -]?off|vehicle)\b/gi) * 1.5], ["rail", n(/\b(?:train|rail|railway|coach|platform|carriage)\b/gi) * 1.2], ["cruise", n(/\b(?:cruise|cabin|embark\w*|ship|ferry)\b/gi) * 1.5],
  ].sort((a, b) => b[1] - a[1])[0];
  return score[1] > 0 ? score[0] : "activity";
}
const NEEDS = { flight: ["number", "from", "to", "date", "time", "endTime", "confirmationCode"], rail: ["from", "to", "date", "time", "confirmationCode"], hotel: ["provider", "date", "endDate", "confirmationCode"], car: ["provider", "date", "endDate", "confirmationCode"], cruise: ["provider", "date", "endDate", "confirmationCode"], activity: ["provider", "date", "time"] };
const missing = (b) => NEEDS[b.type].filter((k) => b[k] == null);

/** Everything booked in what was pasted. Nothing is saved. */
export function readConfirmation(input, { today }) {
  const raw = unwrap(String(input || "").slice(0, MAX * 4));
  let found = /BEGIN:VCALENDAR/.test(raw) ? calendarFile(raw) : embedded(raw), how = found.length ? "data" : "words";
  if (!found.length) {
    const text = words(raw).slice(0, MAX), type = typeOf(text), money = totalIn(text), code = codeIn(text);
    const got = type === "flight" ? flights(text, today) : type === "hotel" ? [hotel(text, today)] : type === "activity" ? [{ ...blank("activity"), provider: after(text, "event|tour|activity|restaurant|venue") || company(text), date: datesIn(text, today)[0]?.day || null, time: timesIn(text)[0]?.time || null, address: after(text, "address|location|venue") }] : [ground(type, text, today)];
    // One total covers the whole email, so it goes on the first booking and the rest say nothing.
    found = got.filter((b) => b.date || b.number || code).map((b, i) => ({ ...b, confirmationCode: code, ...(i ? {} : money) }));
  }
  return { how, bookings: found.slice(0, 20).map((b) => ({ ...b, missing: missing(b) })) };
}
