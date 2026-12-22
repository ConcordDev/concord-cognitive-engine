/**
 * One-page summary of a person: who, allergies, medicines, vaccines, upcoming
 * appointments. Built from what is recorded, nothing else. Opens the browser's
 * print dialog (Save as PDF) from a hidden frame so the page itself never
 * changes.
 */

export interface SummaryInput {
  name: string;
  kindLabel: string;
  dob?: string;
  allergies: Array<{ allergen: string; severity?: string; reaction?: string }>;
  nkdaAt?: string | null;
  medicines: Array<{ name: string; strength?: string | null }>;
  vaccines: Array<{ vaccine: string; administeredAt?: string }>;
  appointments: Array<{ title: string; date: string; time: string; place?: string }>;
  printedOn: string;
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function summaryHtml(d: SummaryInput): string {
  const list = (rows: string[], empty: string) => (rows.length ? `<ul>${rows.map((r) => `<li>${r}</li>`).join('')}</ul>` : `<p class="none">${esc(empty)}</p>`);
  const allergies = d.allergies.length
    ? d.allergies.map((a) => `${esc(a.allergen)}${a.severity ? ` (${esc(a.severity.replace('_', ' '))})` : ''}${a.reaction ? ` — ${esc(a.reaction)}` : ''}`)
    : [];
  const allergyEmpty = d.nkdaAt ? `No known allergies (stated ${esc(d.nkdaAt.slice(0, 10))})` : 'No allergies recorded yet';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.name)} — health summary</title>
<style>
  @page { size: letter; margin: 16mm; }
  body { font: 11pt/1.4 Georgia, 'Times New Roman', serif; color: #16181b; }
  h1 { font-size: 20pt; margin: 0 0 2pt; } .sub { color: #5b6168; font-size: 10pt; margin-bottom: 12pt; }
  h2 { font: 700 9pt/1 Helvetica, Arial, sans-serif; letter-spacing: .08em; text-transform: uppercase; color: #5b6168; border-bottom: 1px solid #d9dce0; padding-bottom: 3pt; margin: 12pt 0 5pt; }
  ul { margin: 0; padding-left: 14pt; } li { margin: 1pt 0; } .none { margin: 0; color: #5b6168; font-style: italic; }
  footer { margin-top: 16pt; font-size: 8.5pt; color: #5b6168; border-top: 1px solid #d9dce0; padding-top: 5pt; }
</style></head><body>
<h1>${esc(d.name)}</h1>
<div class="sub">${esc(d.kindLabel)}${d.dob ? ` · born ${esc(d.dob)}` : ''}</div>
<h2>Allergies</h2>${list(allergies, allergyEmpty)}
<h2>Medicines</h2>${list(d.medicines.map((m) => `${esc(m.name)}${m.strength ? ` ${esc(m.strength)}` : ''}`), 'No medicines recorded')}
<h2>Vaccines</h2>${list(d.vaccines.map((v) => `${esc(v.vaccine)}${v.administeredAt ? ` — ${esc(v.administeredAt)}` : ''}`), 'No vaccines recorded')}
<h2>Upcoming appointments</h2>${list(d.appointments.map((a) => `${esc(a.title)} — ${esc(a.date)} ${esc(a.time)}${a.place ? `, ${esc(a.place)}` : ''}`), 'None on the list')}
<footer>Printed ${esc(d.printedOn)} from what was entered in Concord. Not a medical device. Not medical advice. Check with the prescriber or pharmacist before relying on it.</footer>
</body></html>`;
}

export function printHtml(html: string): void {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  if (!doc) { frame.remove(); return; }
  doc.open(); doc.write(html); doc.close();
  const cleanup = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow?.addEventListener('afterprint', cleanup);
  setTimeout(() => { frame.contentWindow?.focus(); frame.contentWindow?.print(); }, 50);
}

export function downloadText(filename: string, text: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
