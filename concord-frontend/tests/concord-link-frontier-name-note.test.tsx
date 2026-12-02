/**
 * FIX-concord-link-frontier-008 (completion) — the link open and rename
 * name fields speak the title bound.
 *
 * The server refuses a name over BOUNDS.TITLE (checkTitle at link-open
 * :169 and link-rename :296 in server/domains/concord-link-frontier.js).
 * The fields carried a silent maxLength cap — the walk's 300-character
 * paste was truncated with no warning, which satisfies neither branch
 * of the ticket's expected ("a client-side length warning or truncation
 * message"). The completion removes the cap: the value is held whole, a
 * role=note speaks the bound at the field while the trimmed name is
 * over it, and both submit handlers refuse in the same words before
 * anything is sent. Pristine control: the two over-limit legs fail on
 * the capped tree (value truncated at 200, no note, submit goes
 * through); the 200-char boundary leg passes both ways.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

const { lensRun, authUser } = vi.hoisted(() => ({
  lensRun: vi.fn(),
  authUser: { current: null as { username: string } | null },
}));

vi.mock('@/components/lens/LensShell', () => ({
  LensShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement('div', null, children),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/hooks/useLensNav', () => ({ useLensNav: () => {} }));
vi.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: authUser.current, isLoading: false, isAuthenticated: !!authUser.current }),
}));
vi.mock('@/lib/api/client', () => ({
  lensRun: (...args: unknown[]) => lensRun(...args),
}));

import ConcordLinkFrontierPage from '../app/lenses/concord-link-frontier/page';

interface Stored {
  id: string;
  name: string;
  bearing: string;
  mark: string | null;
}

function ok(result: unknown) {
  return { data: { ok: true, result, error: null } };
}

function install(links: Stored[], extra?: (name: string, input: Record<string, unknown>) => unknown) {
  lensRun.mockImplementation(async (_domain: string, name: string, input: Record<string, unknown> = {}) => {
    if (extra) {
      const overridden = extra(name, input);
      if (overridden) return overridden;
    }
    if (name === 'link-list') {
      return ok({
        links: links.map((item) => ({ id: item.id, name: item.name })),
        count: links.length,
      });
    }
    if (name === 'link-detail') {
      const row = links.find((item) => item.id === input.id);
      if (!row) return { data: { ok: false, result: null, error: 'link_not_found' } };
      return ok({
        link: { id: row.id, name: row.name, bearing: row.bearing, mark: row.mark },
      });
    }
    return { data: { ok: false, result: null, error: `unexpected ${name}` } };
  });
}

beforeEach(() => {
  lensRun.mockReset();
  authUser.current = null;
});

const NOTE = 'Name must be at most 200 characters.';
const OVER = 'x'.repeat(250);
const AT_LIMIT = 'y'.repeat(200);

describe('concord-link-frontier name bound note (FIX-concord-link-frontier-008 completion)', () => {
  it('open: an over-limit name is held whole, noted at the field, and refused before send', async () => {
    install([]);
    const view = render(<ConcordLinkFrontierPage />);
    fireEvent.click(await view.findByRole('button', { name: 'Open the link' }));
    const field = view.getByTestId('clf-name') as HTMLInputElement;
    fireEvent.change(field, { target: { value: OVER } });
    expect(field.value).toHaveLength(250);
    expect(view.getByRole('note')).toHaveTextContent(NOTE);
    fireEvent.click(view.getByRole('button', { name: 'Open this' }));
    expect(await view.findByRole('alert')).toHaveTextContent(NOTE);
    expect(lensRun).not.toHaveBeenCalledWith('concord-link-frontier', 'link-open', expect.anything());
  });

  it('rename: an over-limit name is noted at the field and refused before send', async () => {
    const links: Stored[] = [{ id: 'lk_1', name: 'North gate', bearing: '', mark: null }];
    install(links);
    const view = render(<ConcordLinkFrontierPage />);
    expect(await view.findByRole('heading', { name: 'North gate' })).toBeInTheDocument();
    fireEvent.click(view.getByRole('button', { name: 'Rename the link' }));
    const field = view.getByTestId('clf-rename-input') as HTMLInputElement;
    fireEvent.change(field, { target: { value: OVER } });
    expect(field.value).toHaveLength(250);
    expect(view.getByRole('note')).toHaveTextContent(NOTE);
    fireEvent.click(view.getByRole('button', { name: 'Save the name' }));
    expect(await view.findByRole('alert')).toHaveTextContent(NOTE);
    expect(lensRun).not.toHaveBeenCalledWith('concord-link-frontier', 'link-rename', expect.anything());
  });

  it('boundary: a name at exactly 200 characters carries no note and opens cleanly', async () => {
    const links: Stored[] = [];
    install(links, (name, input) => {
      if (name !== 'link-open') return undefined;
      links.push({ id: 'lk_1', name: String(input.name), bearing: '', mark: null });
      return ok({ linkId: 'lk_1', link: { id: 'lk_1', name: input.name } });
    });
    const view = render(<ConcordLinkFrontierPage />);
    fireEvent.click(await view.findByRole('button', { name: 'Open the link' }));
    fireEvent.change(view.getByTestId('clf-name'), { target: { value: AT_LIMIT } });
    expect(view.queryByRole('note')).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Open this' }));
    expect(await view.findByRole('heading', { name: AT_LIMIT })).toBeInTheDocument();
    expect(lensRun).toHaveBeenCalledWith('concord-link-frontier', 'link-open', { name: AT_LIMIT });
  });
});
