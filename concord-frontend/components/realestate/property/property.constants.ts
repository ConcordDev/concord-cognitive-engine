/**
 * Property (realestate + housing) — every name on screen, in one place.
 *
 * "Property" and the room labels are placeholders until the owner approves this
 * lens's identity (docs/LENS_REDESIGN_PLAYBOOK.md, step 2). Rename here only.
 */
export const PROPERTY = {
  name: 'Property',
  domain: 'realestate',
  housingDomain: 'housing',
  actions: { list: 'listings-list', add: 'listings-add', remove: 'listings-delete', payment: 'calc-mortgage', homes: 'mine' },
  rooms: [{ id: 'listings', label: 'Listings' }, { id: 'homes', label: 'Your homes' }],
  copy: {
    save: 'Save',
    add: 'Add listing',
    addTitle: 'Add a listing',
    payment: 'Monthly payment',
    paymentTitle: 'Monthly payment',
    paymentRun: 'Work it out',
    paymentHint: 'Nothing is assumed: give your quoted rate, the property-tax rate and the yearly insurance.',
    emptyTitle: 'No listings yet',
    emptyWhy: 'Add a property you are watching: its address and asking price.',
    homesEmptyTitle: 'No homes yet',
    homesEmptyWhy: "You don't hold a home. A house you claim in the world shows up here.",
    remove: 'Remove',
    beds: 'bd',
    baths: 'ba',
  },
} as const;
