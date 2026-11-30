/**
 * Insurance — every name on screen, in one place.
 *
 * "Insurance" and the room labels are placeholders until the owner approves this
 * lens's identity (docs/LENS_REDESIGN_PLAYBOOK.md, step 2). Rename here only.
 */
export const INSURANCE = {
  name: 'Insurance',
  domain: 'insurance',
  actions: { list: 'policy-list', add: 'policy-add', remove: 'policy-delete' },
  rooms: [{ id: 'policies', label: 'Policies' }],
  kinds: ['auto', 'home', 'health', 'life', 'umbrella', 'renters', 'pet', 'travel', 'business'] as const,
  copy: {
    save: 'Save',
    add: 'Add policy',
    addTitle: 'Add a policy',
    totalPremium: 'Annual premiums',
    emptyTitle: 'No policies yet',
    emptyWhy: 'Add a policy you hold: the carrier, the policy number and what you pay. Nothing is pulled from a carrier here.',
    renews: 'renews',
    deductible: 'deductible',
    remove: 'Remove',
  },
} as const;
