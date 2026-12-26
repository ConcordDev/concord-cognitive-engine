/// <reference types="@testing-library/jest-dom/vitest" />
/** A failed tool run computed nothing, so it never earns the "Grounded" badge (Dec 25 walk). */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConKayMessage, type ConKayReplyFields } from '@/components/conkay/ConKayViz';

const renderMsg = (f: Partial<ConKayReplyFields>) =>
  render(<ConKayMessage fields={{ content: 'Could not solve it.', ...f }} renderProse={(t) => <span>{t}</span>} />);

describe('ConKay trust badge with failed runs', () => {
  it('only a failed tool run: no Grounded, the chip says failed', () => {
    renderMsg({ toolCalls: [{ tool: 'conkay_design', ok: false, error: 'contradictory specification' }] });
    expect(screen.queryByText('Grounded')).toBeNull();
    expect(screen.getByText(/Reasoned/)).toBeInTheDocument();
    expect(screen.getByText(/conkay_design/)).toHaveTextContent('(failed)');
  });

  it('a completed tool run still reads Grounded', () => {
    renderMsg({ toolCalls: [{ tool: 'beam_check', ok: true }] });
    expect(screen.getByText('Grounded')).toBeInTheDocument();
  });
});
