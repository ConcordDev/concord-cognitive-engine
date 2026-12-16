/**
 * Crypto — every name on screen, in one place.
 *
 * "Crypto" and the room labels are placeholders until the owner approves this
 * lens's identity (docs/LENS_REDESIGN_PLAYBOOK.md, step 2). Rename here only.
 */
export const CRYPTO = {
  name: 'Crypto',
  domain: 'crypto',
  actions: { list: 'holdings-list', add: 'holdings-add' },
  rooms: [{ id: 'holdings', label: 'Holdings' }],
  priceFeed: 'CoinGecko simple/price',
  copy: {
    save: 'Save',
    add: 'Add holding',
    addTitle: 'Add a holding',
    marketValue: 'Market value',
    cost: 'Cost',
    emptyTitle: 'No holdings yet',
    emptyWhy: 'Add what you hold: the coin, how much, and what you paid. Prices come from CoinGecko when it can be reached.',
    noPrice: 'no live price',
    noPriceWhy: 'CoinGecko could not be reached or does not know this id, so no value is shown.',
    symbolHint: 'The CoinGecko id, e.g. bitcoin or ethereum.',
  },
} as const;
