/**
 * FIX-game-design-003 — 'abc' in Challenge silently coerced to 0.
 *
 * A type="number" input reports '' for non-numeric text, and Number('')
 * === 0 sails through the finite/range guard in addState, adding a beat
 * as 'chal 0 · skill 50 · 10m' with no validation message. The cure
 * rejects empty draft values before Number(), routing each to the inline
 * message its guard already shows.
 *
 * jsdom does not sanitize type="number" the way a browser does, so the
 * discriminating case drives the input to '' directly — the exact value
 * the live browser delivers for 'abc'.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import React from 'react';

vi.mock('@/lib/api/client', () => ({
  lensRun: vi.fn(),
}));

import { GdAnalysisPanel } from '@/components/game-design/GdAnalysisPanel';

function renderPanel() {
  return render(<GdAnalysisPanel gameId="g1" onChange={() => {}} />);
}

function setField(view: ReturnType<typeof render>, label: string, value: string) {
  fireEvent.change(view.getByLabelText(label), { target: { value } });
}

function clickAddBeat(view: ReturnType<typeof render>) {
  fireEvent.click(view.getByRole('button', { name: 'Beat' }));
}

function fillName(view: ReturnType<typeof render>, name = 'Test beat') {
  fireEvent.change(view.getByPlaceholderText('Beat name'), { target: { value: name } });
}

describe('game-design-003 — empty numeric drafts are rejected, not coerced to 0', () => {
  it("'abc' in Challenge (field reads empty) + '+ Beat' adds no beat and shows the inline message", () => {
    const view = renderPanel();
    fillName(view);
    setField(view, 'Challenge', '');
    clickAddBeat(view);
    expect(view.queryByText(/chal 0 · skill 50 · 10m/)).toBeNull();
    expect(view.getByText('Challenge must be a number from 0 to 100.')).toBeInTheDocument();
  });

  it("empty Skill + '+ Beat' adds no beat and shows the Skill inline message", () => {
    const view = renderPanel();
    fillName(view);
    setField(view, 'Skill', '');
    clickAddBeat(view);
    expect(view.queryByText(/skill 0/)).toBeNull();
    expect(view.getByText('Skill must be a number from 0 to 100.')).toBeInTheDocument();
  });

  it("empty Min + '+ Beat' adds no beat and shows the Minutes inline message", () => {
    const view = renderPanel();
    fillName(view);
    setField(view, 'Min', '');
    clickAddBeat(view);
    expect(view.queryByText(/· 0m/)).toBeNull();
    expect(view.getByText('Minutes must be a number from 1 to 240.')).toBeInTheDocument();
  });

  it('-1 in Challenge is still rejected with the same inline message, no beat added', () => {
    const view = renderPanel();
    fillName(view);
    setField(view, 'Challenge', '-1');
    clickAddBeat(view);
    expect(view.queryByText(/chal -1/)).toBeNull();
    expect(view.getByText('Challenge must be a number from 0 to 100.')).toBeInTheDocument();
  });

  it('-5 in Min is still rejected with the same inline message, no beat added', () => {
    const view = renderPanel();
    fillName(view);
    setField(view, 'Min', '-5');
    clickAddBeat(view);
    expect(view.queryByText(/-5m/)).toBeNull();
    expect(view.getByText('Minutes must be a number from 1 to 240.')).toBeInTheDocument();
  });

  it('valid 50/50/10 still adds the beat and resets the fields', () => {
    const view = renderPanel();
    fillName(view);
    clickAddBeat(view);
    expect(view.getByText(/chal 50 · skill 50 · 10m/)).toBeInTheDocument();
    expect(view.queryByText('Challenge must be a number from 0 to 100.')).toBeNull();
    expect((view.getByLabelText('Challenge') as HTMLInputElement).value).toBe('50');
    expect((view.getByLabelText('Skill') as HTMLInputElement).value).toBe('50');
    expect((view.getByLabelText('Min') as HTMLInputElement).value).toBe('10');
  });

  it('boundary values 0 / 100 / 1 still add the beat', () => {
    const view = renderPanel();
    fillName(view, 'Edge beat');
    setField(view, 'Challenge', '0');
    setField(view, 'Skill', '100');
    setField(view, 'Min', '1');
    clickAddBeat(view);
    expect(view.getByText(/chal 0 · skill 100 · 1m/)).toBeInTheDocument();
    expect(view.queryByText('Challenge must be a number from 0 to 100.')).toBeNull();
  });
});
