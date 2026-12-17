/**
 * ContractStageStrip — Chambers contract lifecycle strip.
 *
 * Pins the derivation the audit established (AUDIT.md §2) and Ramaj's
 * rulings fixed (2026-12-11 ~00:14 ET): Redline has no status value
 * (version activity only); Sign lights on `sent` OR a live
 * signatureRequest and completes on `signed`; Executed = `signed`
 * (active is a manual lifecycle flag); expired/terminated are terminal
 * manual states outside the strip.
 */
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { ContractStageStrip, deriveStages, type ContractStageStripProps } from '@/components/legal/chambers/ContractStageStrip';

function stateOf(id: string) {
  return screen.getByTestId(`chambers-stage-${id}`).getAttribute('data-state');
}

function base(overrides: Partial<ContractStageStripProps> = {}): ContractStageStripProps {
  return { status: 'draft', signatureCount: 0, versionCount: 0, ...overrides };
}

describe('deriveStages', () => {
  it('draft with nothing open: Draft current, everything else todo', () => {
    const stages = deriveStages(base());
    expect(Object.fromEntries(stages.map((s) => [s.id, s.state]))).toEqual({
      draft: 'current', redline: 'todo', approval: 'todo', sign: 'todo', executed: 'todo',
    });
  });

  it('versions exist: Redline done while still draft', () => {
    const stages = deriveStages(base({ versionCount: 2 }));
    expect(stages.find((s) => s.id === 'redline')?.state).toBe('done');
    expect(stages.find((s) => s.id === 'draft')?.state).toBe('current');
  });

  it('in_review: Draft done, Approval current', () => {
    const stages = deriveStages(base({ status: 'in_review' }));
    expect(stages.find((s) => s.id === 'draft')?.state).toBe('done');
    expect(stages.find((s) => s.id === 'approval')?.state).toBe('current');
  });

  it('sent lights Sign even with no signature request', () => {
    const stages = deriveStages(base({ status: 'sent' }));
    expect(stages.find((s) => s.id === 'sign')?.state).toBe('current');
    expect(stages.find((s) => s.id === 'executed')?.state).toBe('todo');
  });

  it('a live signatureRequest lights Sign on a draft (request changes no status)', () => {
    const stages = deriveStages(base({
      signatureRequest: { name: 'Landlord', email: 'l@example.com', requestedAt: '2026-12-10T10:00:00.000Z' },
    }));
    expect(stages.find((s) => s.id === 'draft')?.state).toBe('current');
    expect(stages.find((s) => s.id === 'sign')?.state).toBe('current');
    expect(stages.find((s) => s.id === 'executed')?.state).toBe('todo');
  });

  it('signed completes Sign and Executed', () => {
    const stages = deriveStages(base({ status: 'signed', signatureCount: 2 }));
    expect(stages.find((s) => s.id === 'sign')?.state).toBe('done');
    expect(stages.find((s) => s.id === 'executed')?.state).toBe('done');
  });

  it('active is the manual lifecycle flag: Executed done', () => {
    const stages = deriveStages(base({ status: 'active' }));
    expect(stages.find((s) => s.id === 'executed')?.state).toBe('done');
  });

  it('expired is terminal: nothing current, strip notes it', () => {
    const stages = deriveStages(base({ status: 'expired' }));
    expect(stages.some((s) => s.state === 'current')).toBe(false);
    render(<ContractStageStrip {...base({ status: 'expired' })} />);
    expect(screen.getByText(/Expired — a manual lifecycle state/)).toBeTruthy();
  });
});

describe('ContractStageStrip rendering', () => {
  it('renders all five stages with their states', () => {
    render(<ContractStageStrip {...base({ status: 'sent', versionCount: 1 })} />);
    expect(screen.getByTestId('chambers-stage-strip')).toBeTruthy();
    expect(stateOf('draft')).toBe('done');
    expect(stateOf('redline')).toBe('done');
    expect(stateOf('approval')).toBe('done');
    expect(stateOf('sign')).toBe('current');
    expect(stateOf('executed')).toBe('todo');
  });

  it('names the outstanding signature request when one exists', () => {
    render(<ContractStageStrip {...base({
      signatureRequest: { name: 'Landlord LLC', email: 'sign@landlord.example', requestedAt: '2026-12-10T10:00:00.000Z' },
    })} />);
    expect(screen.getByText(/Signature requested from Landlord LLC/)).toBeTruthy();
  });
});

describe('stage strip is the status control (Legal dossier step 11, issue 28)', () => {
  it('Draft, Approval and Sign move the contract; Executed and the current stage are not buttons', () => {
    const calls: string[] = [];
    render(<ContractStageStrip status="draft" signatureCount={0} versionCount={0} onSelect={(s) => calls.push(s)} />);
    fireEvent.click(screen.getByRole('button', { name: /Approval/ }));
    fireEvent.click(screen.getByRole('button', { name: /Sign/ }));
    expect(calls).toEqual(['in_review', 'sent']);
    expect(screen.queryByRole('button', { name: /Executed/ })).toBeNull();
    expect((screen.getByRole('button', { name: /Draft/ }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('without onSelect it stays read-only', () => {
    render(<ContractStageStrip status="draft" signatureCount={0} versionCount={0} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
