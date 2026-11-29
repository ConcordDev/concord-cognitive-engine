/**
 * Finance — every name on screen, in one place.
 *
 * "Finance" and the room labels are placeholders until the owner approves this
 * lens's identity (docs/LENS_REDESIGN_PLAYBOOK.md, step 2). Rename here only.
 */
export const FINANCE = {
  name: 'Finance',
  domain: 'finance',
  actions: { list: 'accounts-list', add: 'accounts-link', remove: 'accounts-unlink' },
  rooms: [{ id: 'accounts', label: 'Accounts' }],
  kinds: ['checking', 'savings', 'credit', 'investment', 'loan', 'mortgage', 'crypto'] as const,
  copy: {
    save: 'Save',
    add: 'Add account',
    addTitle: 'Add an account',
    netWorth: 'Net worth',
    assets: 'Assets',
    liabilities: 'Liabilities',
    emptyTitle: 'No accounts yet',
    emptyWhy: 'Add an account and its balance. Balances are what you enter; nothing is synced from a bank here.',
    balanceHint: 'Negative for what you owe (a card or a loan).',
    remove: 'Remove',
  },
} as const;
