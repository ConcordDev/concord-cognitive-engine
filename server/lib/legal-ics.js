/** Minimal RFC 5545 calendar writer for docket deadlines (all-day events, or floating time when a time is set). */
const esc = (t) => String(t ?? "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
// Fold at 75 octets, continuation lines start with one space.
function fold(line) {
  const buf = Buffer.from(line, "utf8");
  if (buf.length <= 75) return line;
  const parts = [];
  let start = 0;
  let limit = 75;
  while (start < buf.length) {
    let end = Math.min(start + limit, buf.length);
    while (end < buf.length && (buf[end] & 0xc0) === 0x80) end--; // don't split a UTF-8 character
    parts.push(buf.slice(start, end).toString("utf8"));
    start = end;
    limit = 74;
  }
  return parts.join("\r\n ");
}
const ymd = (iso) => String(iso).slice(0, 10).replace(/-/g, "");
function nextDay(iso) {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/**
 * @param {{id:string,date:string,time?:string,title:string,description?:string,location?:string}[]} events
 * @param {{now?:Date, name?:string}} [opts]
 */
export function buildIcs(events, opts = {}) {
  const stamp = (opts.now || new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Concord//Chambers//EN", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${esc(opts.name || "Chambers docket")}`];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${esc(e.id)}@concord-os.org`, `DTSTAMP:${stamp}`);
    const t = /^(\d{2}):(\d{2})/.exec(e.time || "");
    if (t) lines.push(`DTSTART:${ymd(e.date)}T${t[1]}${t[2]}00`);
    else lines.push(`DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${nextDay(e.date)}`);
    lines.push(`SUMMARY:${esc(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`);
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
