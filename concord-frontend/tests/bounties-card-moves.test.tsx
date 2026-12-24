/** A card drops in under its pin when its work moves on, and stays still otherwise. */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Card, type Commission } from '@/components/bounties/board/kit';

const card = (over: Partial<Commission>) => ({ id: 'com_1', title: 'Poster', brief: 'An A3 poster.', kind: 'design', kindName: 'Design and art', status: 'open', poster: 'Tom', role: null, asks: [], steps: [], createdAt: '2026-12-01T00:00:00.000Z', ...over }) as unknown as Commission;
const put = (c: Commission) => { const { container, unmount } = render(<ul><Card c={c} on={false} onOpen={() => {}} /></ul>); return { moved: container.querySelector('li')!.hasAttribute('data-moved'), unmount }; };

describe('a card on the board', () => {
  it('drops in when it is rebuilt in another column', () => {
    const first = put(card({})); expect(first.moved).toBe(false); first.unmount();
    const again = put(card({})); expect(again.moved).toBe(false); again.unmount();
    const claimed = put(card({ status: 'claimed' })); expect(claimed.moved).toBe(true); claimed.unmount();
    expect(put(card({ status: 'claimed' })).moved).toBe(false);
  });
  it('drops in when you have just posted it, and not when somebody else has', () => {
    const createdAt = new Date().toISOString();
    expect(put(card({ id: 'com_2', role: 'poster', createdAt } as Partial<Commission>)).moved).toBe(true);
    expect(put(card({ id: 'com_3', createdAt })).moved).toBe(false);
  });
});
