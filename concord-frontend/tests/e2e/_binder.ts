import type { Page } from '@playwright/test';
import { corsFulfill } from './_helpers';

/** A Binder card as `dtus.shelf-browse` / `dtus.card-get` return it. */
export function binderCard(id: string, title: string, isMine: boolean) {
  return {
    id, title, summary: `${title} summary`, shelf: 'knowledge', shelfReason: 'test', kind: 'note',
    domain: 'general', tier: 'regular', image: null,
    design: { frame: 'plain', palette: 'paper', accent: null, layout: 'text', typeface: 'serif', subtitle: null, coverDtuId: null, coverMediaId: null },
    owner: isMine ? 'me' : 'someone', isMine, published: !isMine, check: null, foil: false,
    needsCheck: false, cites: 0, builtOn: 0, createdAt: '2020-01-02T03:04:05.000Z',
  };
}

const EMPTY_BACK = { claims: [], definitions: [], body: null, tags: [], sources: [], receipt: null, parents: [], children: [], publishBlock: null };

/**
 * Serve the Binder's `dtus` lens actions from an in-memory list. Other lens
 * domains fall through to blockUnmockedApi. Registered after it, so it wins.
 */
export async function mockBinder(page: Page, cards: Array<ReturnType<typeof binderCard>>) {
  await page.route('**/api/lens/run', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return corsFulfill(route, { status: 204 });
    const body = (req.postDataJSON() || {}) as { domain?: string; action?: string; input?: { id?: string } };
    if (body.domain !== 'dtus') return route.fallback();
    const ok = (result: unknown) => corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, result }) });
    switch (body.action) {
      case 'shelf-facets':
        return ok({ counts: { knowledge: cards.length }, domains: [] });
      case 'shelf-browse':
        return ok({ cards, total: cards.length });
      case 'card-get': {
        const card = cards.find((c) => c.id === body.input?.id);
        if (!card) return corsFulfill(route, { status: 200, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'not_found' }) });
        return ok({ card, back: EMPTY_BACK });
      }
      case 'card-connections':
        return ok({ connections: [] });
      default:
        return ok({});
    }
  });
}
