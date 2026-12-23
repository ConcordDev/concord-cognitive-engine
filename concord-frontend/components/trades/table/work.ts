import type { useTable } from './useTable';

export type Room = 'jobs' | 'quote' | 'schedule' | 'onsite' | 'invoice' | 'kits';
export interface Line { desc: string; qty: number; unitPrice: number; source?: string; needsPrice?: boolean; credit?: boolean; noCharge?: boolean }
export interface Quote {
  id: string; customerId: string; title: string; description: string; lineItems: Line[]; subtotal: number; taxRate: number; tax: number; total: number;
  status: 'draft' | 'sent' | 'accepted' | 'rejected'; jobId?: string; design?: { id: string; name: string; ready: boolean; headline: string };
}
export interface ChangeOrder { id: string; number: number; status: 'draft' | 'approved' | 'declined'; reason: string; lineItems: Line[]; total: number; taxRate: number; design?: object }
export interface SiteChange { id: string; part: string; what: string; from: string; to: string; headline: string; verdict: string; failing: string[]; status: string }
export interface Job {
  id: string; number: string; customerName: string; description: string; status: string; scheduledFor: string | null; assignedTech: string | null;
  quoteId?: string; quotedTotal?: number; invoiceId?: string; design?: { id: string; name: string; ready: boolean; headline: string };
  siteChanges?: SiteChange[]; changeOrders?: ChangeOrder[];
}
export interface Invoice { id: string; number: string; customerName: string; jobId: string | null; lineItems: { description?: string; desc?: string; qty: number; unitPrice: number }[]; subtotal: number; taxRate: number; tax: number; total: number; amountPaid: number; status: string; overdue?: boolean; dueDate?: string | null }
export interface Customer { id: string; name: string }
export interface Tech { id: string; name: string }
export type Table = ReturnType<typeof useTable>;

/** One piece of work: a quote and the job and invoice it became, or a job written without a quote. */
export interface Work { id: string; quote: Quote | null; job: Job | null; invoice: Invoice | null }

export function workOf(quotes: Quote[], jobs: Job[], invoices: Invoice[]): Work[] {
  const billed = (job: Job | null) => (job && invoices.find((i) => i.id === job.invoiceId)) || null;
  const quoted = [...quotes].reverse().map((quote) => { const job = jobs.find((j) => j.id === quote.jobId) ?? null; return { id: quote.id, quote, job, invoice: billed(job) }; });
  const loose = jobs.filter((j) => !quotes.some((q) => q.jobId === j.id)).map((job) => ({ id: job.id, quote: null, job, invoice: billed(job) }));
  return [...quoted, ...loose];
}

export const STEPS = ['Quote', 'Customer approves', 'Schedule', 'Do the work', 'Invoice'];
/** Which of the five steps the saved records put this work on. */
export function stageOf({ quote, job, invoice }: Omit<Work, 'id'>): number {
  if (invoice || job?.status === 'completed' || job?.status === 'invoiced') return 5;
  if (job) return job.scheduledFor || job.status === 'on-site' ? 4 : 3;
  return quote?.status === 'sent' ? 2 : 1;
}

export const unpriced = (lines: Line[]) => lines.filter((l) => l.needsPrice && !(l.unitPrice > 0) && !l.noCharge);
export const agreedTotal = (job: Job) => (job.quotedTotal ?? 0) + (job.changeOrders ?? []).filter((o) => o.status === 'approved').reduce((n, o) => n + o.total, 0);

const JOB: Record<string, string> = { unassigned: 'Not started', dispatched: 'Sent out', 'en-route': 'On the way', 'on-site': 'On site', completed: 'Finished', invoiced: 'Invoiced', cancelled: 'Cancelled' };
const QUOTE: Record<Quote['status'], string> = { draft: 'Draft quote', sent: 'With the customer', accepted: 'Accepted', rejected: 'Turned down' };
const BILL: Record<string, string> = { unpaid: 'Not paid yet', partial: 'Part paid', paid: 'Paid', void: 'Void' };
export const billStatus = (i: Invoice) => (i.overdue ? 'Overdue' : BILL[i.status] ?? i.status);
export const jobStatus = (j: Job) => JOB[j.status] ?? j.status;
export function statusOf(w: Work): string {
  if (w.invoice) return billStatus(w.invoice);
  return w.job ? jobStatus(w.job) : w.quote ? QUOTE[w.quote.status] : '';
}
/** "Thu Dec 24, 9:00 AM" in the reader's own language. */
export const when = (at: string) => new Date(at).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
