/**
 * FIXER-AUTHORED GATE TEST — flagged per BUILDER-RULES-V1 §6 (tests are
 * read-only to the fixer; this file is offered as the ticket's gate
 * evidence, not as a suite edit).
 *
 * FIX-message-008 (residual leg) — the Search tab's backfill note
 * said "Your channel history is already fully indexed" for every
 * added === 0, including an account whose channels hold no messages
 * at all — where it contradicts the "0 messages indexed / Nothing
 * is indexed yet" lines directly above it (B6's live walk filing;
 * the account state was re-verified live at build time: two seeded
 * channels, zero messages, backfill {added:0,total:0}). The note
 * now discriminates on the corpus total the handler returns. On
 * the pristine panel the empty-account case claims "already fully
 * indexed" and this test fails.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const backfillResult = vi.hoisted(() => ({ current: { added: 0, total: 0 } }));

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(async (spec: { action: string }) => {
    if (spec.action === 'search-messages') return { data: { result: { hits: [], totalIndexed: 0 } } };
    if (spec.action === 'index-backfill') return { data: { result: backfillResult.current } };
    return { data: { result: {} } };
  }),
}));

import { MessageWorkbench } from '@/components/message/MessageWorkbench';

async function openSearchAndIndex() {
  render(<MessageWorkbench open={true} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
  const input = screen.getByLabelText('Search messages');
  fireEvent.change(input, { target: { value: 'qa' } });
  // The submit button shares its accessible name with the tab; the
  // input's Enter handler runs the same search.
  fireEvent.keyDown(input, { key: 'Enter' });
  const indexBtn = await screen.findByRole('button', { name: 'Index my messages' });
  fireEvent.click(indexBtn);
}

describe('FIX-message-008 — the backfill note matches the corpus state', () => {
  beforeEach(() => { backfillResult.current = { added: 0, total: 0 }; });

  it('empty account: no "already fully indexed" — the note says nothing was found', async () => {
    await openSearchAndIndex();
    expect(await screen.findByText(/No messages found in your channels to index yet/)).toBeTruthy();
    expect(screen.queryByText(/already fully indexed/)).toBeNull();
  });

  it('populated corpus, nothing new: "already fully indexed" is the true note', async () => {
    backfillResult.current = { added: 0, total: 12 };
    await openSearchAndIndex();
    expect(await screen.findByText(/already fully indexed/)).toBeTruthy();
  });

  it('new messages indexed: the count note is unchanged', async () => {
    backfillResult.current = { added: 3, total: 15 };
    await openSearchAndIndex();
    expect(await screen.findByText(/Indexed 3 more messages from your channels/)).toBeTruthy();
  });
});
