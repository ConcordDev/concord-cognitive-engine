// Search finds a person's own records from any connected app, under the apps.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const lensRun = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ lensRun, api: { get: vi.fn() } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));

import { CommandPalette } from '@/components/common/CommandPalette';
import { useUIStore } from '@/store/ui';

const note = { ref: 'research.note:1', app: 'research', name: 'Note', title: 'Which timber for the shed', who: '', status: '14 words', href: '/lenses/research?tab=notes&note=1' };
const type = (value: string) => fireEvent.change(screen.getByRole('combobox'), { target: { value } });

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  push.mockReset(); lensRun.mockReset();
  lensRun.mockResolvedValue({ data: { ok: true, result: { found: [note] } } });
  useUIStore.setState({ commandPaletteOpen: true });
  localStorage.setItem('concord_entered', 'true');
});
afterEach(cleanup);

it('lists their own work and opens it from the keyboard', async () => {
  render(<CommandPalette />);
  type('zqx timber');
  expect(screen.getByText('Looking through your work…')).toBeInTheDocument();
  const found = await screen.findByRole('option', { name: /Which timber for the shed/ });
  expect(lensRun).toHaveBeenCalledTimes(1);
  expect(lensRun.mock.calls[0][0]).toMatchObject({ domain: 'handoff', action: 'find', input: { text: 'zqx timber' } });
  expect(found).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
  expect(push).toHaveBeenCalledWith(note.href);
});

it('puts it after the apps, so the best app stays the one Enter opens', async () => {
  render(<CommandPalette />);
  type('research');
  await screen.findByRole('option', { name: /Which timber/ });
  const options = screen.getAllByRole('option');
  expect(options[0]).toHaveAttribute('aria-selected', 'true');
  expect(options.at(-1)).toHaveTextContent('Which timber');
  fireEvent.click(options.at(-1)!);
  expect(push).toHaveBeenCalledWith(note.href);
});

it('says so when their work could not be searched', async () => {
  lensRun.mockResolvedValue({ data: { ok: false } });
  render(<CommandPalette />);
  type('timber');
  expect(await screen.findByText('Your work couldn’t be searched just now.')).toBeInTheDocument();
});

it('does not ask when nobody is signed in', async () => {
  localStorage.clear();
  render(<CommandPalette />);
  type('timber');
  await act(() => new Promise((r) => setTimeout(r, 250)));
  expect(lensRun).not.toHaveBeenCalled();
});
