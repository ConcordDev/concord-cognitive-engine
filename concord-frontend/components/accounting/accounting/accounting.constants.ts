/**
 * Accounting — every name on screen, in one place.
 *
 * "Accounting" and the room labels are placeholders until the owner approves this
 * lens's identity (docs/LENS_REDESIGN_PLAYBOOK.md, step 2). Rename here only.
 */
export const ACCOUNTING = {
  name: 'Accounting',
  domain: 'accounting',
  actions: { list: 'invoice-list', add: 'invoice-create', markPaid: 'invoice-mark-paid' },
  rooms: [{ id: 'invoices', label: 'Invoices' }],
  copy: {
    save: 'Save',
    add: 'New invoice',
    addTitle: 'New invoice',
    openTotal: 'Open receivables',
    emptyTitle: 'No invoices yet',
    emptyWhy: 'Create an invoice: who owes you and how much. Each one posts a receivable to your books.',
    due: 'due',
    markPaid: 'Mark paid',
  },
} as const;
