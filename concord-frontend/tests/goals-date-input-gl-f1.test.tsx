/// <reference types="@testing-library/jest-dom/vitest" />
// Pin for GL-F1 (Pair 3, Review 5 pair finding): the target-date
// field could not be set by typing at all. Mechanism: as a controlled
// date input, every mid-typing state reads '' (the date is
// incomplete), the state followed it down, and the re-render reset
// the segment being typed — the date never landed. The field is now
// uncontrolled (remounted cleared on form reset) and commits only
// complete dates, clearing on blur. jsdom has no date-segment state,
// so the pin asserts the cure's discriminating contract: a value the
// user has keyed into the field survives an unrelated re-render of
// the panel (a controlled input snaps back to its state value — the
// wipe), and a completed date commits into the create payload.
//
// Run: ./node_modules/.bin/vitest run tests/goals-date-input-gl-f1.test.tsx

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';

const createGoalItem = vi.fn(async () => ({}));
vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [], isLoading: false, isError: false, error: null, refetch: vi.fn(),
    create: createGoalItem,
    update: vi.fn(async () => ({})), remove: vi.fn(async () => ({})),
  }),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useMutation: (opts: { mutationFn: () => Promise<unknown>; onSuccess?: () => void }) => ({
      mutate: async () => { await opts.mutationFn(); opts.onSuccess?.(); },
      mutateAsync: opts.mutationFn,
      isPending: false,
    }),
  };
});
vi.mock('@/components/lens/DraftedTextarea', () => ({
  DraftedTextarea: (props: Record<string, unknown>) => React.createElement('textarea', { placeholder: props.placeholder as string, 'aria-label': props.placeholder as string }),
}));
vi.mock('framer-motion', () => {
  // Stable component identities: a fresh component per render would
  // remount the form subtree on every keystroke and wipe the field
  // for a harness reason, not the defect's.
  const cache: Record<string, unknown> = {};
  return {
    motion: new Proxy({}, {
      get: (_t, prop: string) => {
        if (!cache[prop]) cache[prop] = (props: Record<string, unknown>) => React.createElement('div', props, props.children as React.ReactNode);
        return cache[prop];
      },
    }),
    AnimatePresence: ({ children }: { children: React.ReactNode }) => React.createElement(React.Fragment, null, children),
  };
});

import { GoalsListPanel } from '@/components/goals/GoalsListPanel';

function setNativeValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(el, value);
}

describe('GL-F1 — the target date can be typed', () => {
  it('a keyed-in date survives panel re-renders and commits on create', async () => {
    render(<GoalsListPanel />);
    fireEvent.click(screen.getByRole('button', { name: /new goal/i }));
    const date = await screen.findByLabelText('Target date') as HTMLInputElement;
    // Key the date in the way the field receives it (no change event
    // yet — the segments are mid-typing), then force panel re-renders
    // by typing the title. A controlled input snaps back to '' here.
    setNativeValue(date, '2027-03-01');
    fireEvent.change(screen.getByLabelText('Goal title'), { target: { value: 'Run a marathon' } });
    expect(date.value).toBe('2027-03-01');
    // A completed date commits through the change event into the
    // create payload. (A different date than the keyed-in one:
    // React deduplicates a change event carrying the value its
    // tracker already holds, so the commit leg needs a fresh value —
    // in the browser the completed date is always fresh to the field.)
    fireEvent.change(date, { target: { value: '2027-04-15' } });
    fireEvent.click(screen.getByRole('button', { name: /create goal/i }));
    await vi.waitFor(() => expect(createGoalItem).toHaveBeenCalled());
    const arg = createGoalItem.mock.calls[0][0] as { data: { targetDate: string } };
    expect(arg.data.targetDate).toBe('2027-04-15');
  });
});
