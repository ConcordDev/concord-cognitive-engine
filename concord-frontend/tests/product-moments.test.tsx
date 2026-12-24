/** The one moment each page has plays only when something has really been saved. */
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { Front, Sash, type Home } from '@/components/realestate/window/kit';
import EntriesPage from '@/components/accounting/book/EntriesPage';
import type { Entry, Overview } from '@/components/accounting/book/kit';
import { Proof } from '@/components/marketing/board/kit';

const piece = { channel: 'poster', channelName: 'Poster or flyer', title: 'Throw a pot', body: 'Every day', trackedLink: '', approved: false } as unknown as Parameters<typeof Proof>[0]['p'];
const home = (over: object) => ({ id: 'h1', title: 'Farmhouse', address: '8 Fishkill Rd', photoUrl: '', ...over }) as unknown as Home;

describe('Real Estate', () => {
  it('drops the sign in when a home is shortlisted here, and not when the page opens', () => {
    const { container, rerender } = render(<Sash verdict={null} />);
    expect(container.textContent).toBe('');
    rerender(<Sash verdict="yes" />);
    expect(container.querySelector('em')).toHaveAttribute('data-fresh');
    expect(render(<Sash verdict="yes" />).container.querySelector('em')).not.toHaveAttribute('data-fresh');
  });
  it('draws a door with the number on it and still says there is no photo', () => {
    const { container, getByText } = render(<Front home={home({})} />);
    getByText('No photo yet');
    expect(container.querySelector('svg text')?.textContent).toBe('8');
    expect(render(<Front home={home({ address: 'The Old Mill' })} />).container.querySelector('svg text')).toBeNull();
  });
});

describe('Marketing', () => {
  it('lines the print up and stamps it only once the words are approved', () => {
    const { container, queryByText, rerender } = render(<Proof p={piece} />);
    expect(queryByText('Approved')).toBeNull();
    rerender(<Proof p={{ ...piece, approved: true }} />);
    expect(container.querySelector('article')).toHaveAttribute('data-fresh');
    expect(queryByText('Approved')).not.toBeNull();
    expect(render(<Proof p={{ ...piece, approved: true }} />).container.querySelector('article')).not.toHaveAttribute('data-fresh');
  });
});

describe('Accounting', () => {
  const entry = (n: number) => ({ id: `e${n}`, number: `JE-0000${n}`, date: '2026-12-01', memo: `Entry ${n}`, totalDebit: 5, lines: [] }) as unknown as Entry;
  const book = (...ns: number[]) => ({ entries: ns.map(entry), entryTotal: ns.length, accounts: [], settings: {} }) as unknown as Overview;
  const page = (ov: Overview, search = '') => <EntriesPage ov={ov} fmt={String} act={async () => {}} busy={false} search={search} setSearch={() => {}} />;
  const fresh = (c: HTMLElement) => [...c.querySelectorAll('tbody[data-fresh]')].map((t) => t.textContent?.match(/JE-\d+/)?.[0]);
  it('writes in only the entry posted while the page is open', () => {
    const { container, rerender } = render(page(book(2, 1)));
    expect(fresh(container)).toEqual([]);
    rerender(page(book(3, 2, 1)));
    expect(fresh(container)).toEqual(['JE-00003']);
  });
  it('does not treat older entries as new when a search is cleared', () => {
    const { container, rerender } = render(page(book(1), 'one'));
    rerender(page(book(3, 2, 1)));
    expect(fresh(container)).toEqual([]);
  });
});
