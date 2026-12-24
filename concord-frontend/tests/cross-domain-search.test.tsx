// The Apps page's search over everything saved.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const search = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiHelpers: { dtus: { search } } }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: ({ title, content }: { title: string; content: string }) => <button title={content}>{title}</button> }));

import { CrossDomainSearch } from '@/components/all/CrossDomainSearch';

const look = (words: string) => {
  fireEvent.change(screen.getByRole('textbox', { name: 'Search everything saved' }), { target: { value: words } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
};
beforeEach(() => {
  search.mockReset();
  render(<QueryClientProvider client={new QueryClient()}><CrossDomainSearch /></QueryClientProvider>);
});
afterEach(cleanup);

it('waits for words, then lists what was found, each leading to its record', async () => {
  search.mockResolvedValue({ data: { results: [
    { id: 'a/1', title: 'Oak in wet ground', content: 'Lasts 25 years', tags: ['timber'], domain: 'research', kind: 'note', source: 'survey' },
    { id: 'b2' }] } });
  expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
  look('  oak ');
  const first = await screen.findByRole('link', { name: /Oak in wet ground/ });
  expect(search).toHaveBeenCalledWith('oak');
  expect(first).toHaveAttribute('href', '/lenses/dtus?id=a%2F1');
  expect(first).toHaveTextContent('timber');
  expect(screen.getByRole('link', { name: /b2/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /2 hits/ })).toHaveAttribute('title', expect.stringContaining('1. Oak in wet ground'));
});

it('tells nothing found from nothing searched', async () => {
  search.mockResolvedValue({ data: [] });
  expect(screen.getByText('Search everything saved in Concord.')).toBeInTheDocument();
  look('zqx');
  expect(await screen.findByText(/Nothing saved matches “zqx”/)).toBeInTheDocument();
});

it('says when the search failed instead of showing old results', async () => {
  search.mockResolvedValueOnce({ data: { dtus: [{ id: 'x', title: 'Old' }] } }).mockRejectedValueOnce(new Error('No connection.')).mockRejectedValueOnce('?');
  look('oak');
  await screen.findByRole('link', { name: /Old/ });
  look('pine');
  expect(await screen.findByRole('alert')).toHaveTextContent('No connection.');
  expect(screen.queryByRole('link')).toBeNull();
  look('elm');
  expect(await screen.findByText('That search did not work. Try again.')).toBeInTheDocument();
});
