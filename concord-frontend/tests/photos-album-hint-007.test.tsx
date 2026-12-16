/// <reference types="@testing-library/jest-dom/vitest" />
// Gate test for FIX-photos-007, album-hint leg (post-queue) —
// FIXER-AUTHORED, flagged per BUILDER-RULES-V1 §6 (tests/fixtures are
// read-only to the fixer; this file is offered as gate evidence).
//
// Ticket: the album Create button sits disabled with no hint. An
// in-tree pass had added the hint for a whitespace-only name only, so
// the form's initial state — the state the walk met — still explained
// nothing. The hint now stands whenever the name is empty, wired to
// the button via aria-describedby. On the pristine form the initial
// state has no note and this test fails. (The form is exported for
// this gate; it was already a self-contained component.)
//
// Run: ./node_modules/.bin/vitest run tests/photos-album-hint-007.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

import { CreateAlbumForm } from '@/components/photos/darkroom/Library';

describe('FIX-photos-007 — the album hint stands in the initial state', () => {
  it('empty form explains itself; naming the album clears the hint', () => {
    render(<CreateAlbumForm onCreate={vi.fn(async () => {})} />);
    const create = screen.getByRole('button', { name: /^create$/i });
    expect(create).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent(/name the album to create it/i);
    expect(create).toHaveAttribute('aria-describedby', 'dr-album-hint');

    fireEvent.change(screen.getByLabelText(/new album name/i), { target: { value: 'Harbour' } });
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
    expect(create).not.toBeDisabled();
  });
});
