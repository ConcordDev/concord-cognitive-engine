/**
 * healthcare interaction check: never shows "Safe" or green success for a
 * result that only compared against a caller-supplied list (or nothing).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

const mutateAsync = vi.fn();
const lensRunMock = vi.fn();

vi.mock('@/lib/hooks/use-lens-data', () => ({
  useLensData: () => ({
    items: [{ id: 'a1', title: 'Pat One', data: { artifactType: 'Patient', name: 'Pat One', status: 'active' } }],
    isLoading: false, isError: false, error: null, refetch: vi.fn(),
    create: vi.fn(), update: vi.fn(), remove: vi.fn(),
    createMut: { isPending: false, mutateAsync: vi.fn() },
    updateMut: { isPending: false, mutateAsync: vi.fn() },
    deleteMut: { isPending: false, mutateAsync: vi.fn() },
  }),
}));
vi.mock('@/lib/hooks/use-lens-artifacts', () => ({
  useRunArtifact: () => ({ mutateAsync: (...a: unknown[]) => mutateAsync(...a), isPending: false }),
}));
vi.mock('@/hooks/useLensCommand', () => ({ useLensCommand: () => {} }));
vi.mock('@/lib/api/client', () => ({
  api: { get: vi.fn().mockResolvedValue({ data: {} }), post: vi.fn().mockResolvedValue({ data: {} }) },
  lensRun: (...a: unknown[]) => lensRunMock(...a),
}));
vi.mock('@/components/healthcare/SymptomChecker', () => ({ default: () => null }));
vi.mock('@/components/healthcare/MedicationTracker', () => ({ default: () => null }));
vi.mock('@/components/healthcare/PatientChart', () => ({ default: () => null }));
vi.mock('@/components/healthcare/AppointmentScheduler', () => ({ default: () => null }));
vi.mock('@/components/healthcare/RxPriceCompare', () => ({ default: () => null }));
vi.mock('@/components/healthcare/ProviderDirectory', () => ({ ProviderDirectory: () => null }));
vi.mock('@/components/common/VisionAnalyzeButton', () => ({ VisionAnalyzeButton: () => null }));

import { InteractionCheckResult } from '@/components/healthcare/InteractionCheckResult';
import { ClinicalArtifactsPanel } from '@/components/healthcare/ClinicalArtifactsPanel';
import { OrdersPanel } from '@/components/healthcare/OrdersPanel';

const GREEN = /green-|emerald-|#86efac/;

function assertNoSafe(container: HTMLElement) {
  expect(container.textContent).not.toMatch(/\bSafe\b/);
  expect(container.innerHTML).not.toMatch(GREEN);
}

describe('InteractionCheckResult', () => {
  it('found: shows severity and description', () => {
    const { container } = render(
      <InteractionCheckResult data={{
        checked: true, interactionsFound: 1, totalChecked: 2, pairsChecked: 1, knownInteractionsSupplied: 3,
        interactions: [{ drugs: ['Warfarin', 'Aspirin'], severity: 'critical', description: 'bleeding' }],
      }} />,
    );
    expect(screen.getByText('Warfarin + Aspirin')).toBeTruthy();
    expect(screen.getByText('CRITICAL')).toBeTruthy();
    expect(screen.getByText('bleeding')).toBeTruthy();
    assertNoSafe(container);
  });

  it('zero found with a supplied table: neutral, not proof of safety', () => {
    const { container } = render(
      <InteractionCheckResult data={{ checked: true, interactionsFound: 0, pairsChecked: 3, knownInteractionsSupplied: 4, interactions: [] }} />,
    );
    expect(container.textContent).toContain('No match in the supplied interaction list (4 entries).');
    expect(container.textContent).toContain('not proof these are safe');
    assertNoSafe(container);
  });

  it('single supplied entry uses singular wording', () => {
    const { container } = render(
      <InteractionCheckResult data={{ checked: true, interactionsFound: 0, knownInteractionsSupplied: 1 }} />,
    );
    expect(container.textContent).toContain('(1 entry)');
  });

  it('no table: says nothing was checked, no 0 tile', () => {
    const { container } = render(
      <InteractionCheckResult data={{ checked: false, reason: 'no_interaction_reference', interactionsFound: 0, interactions: [] }} />,
    );
    expect(container.textContent).toContain('Nothing was checked: no interaction reference is set up.');
    expect(container.textContent).toContain('Pharmacy › Drug Reference › Interactions');
    expect(container.textContent).not.toMatch(/Risk Level|Interactions\b.*0/);
    assertNoSafe(container);
  });
});

describe('ClinicalArtifactsPanel check-interactions button', () => {
  beforeEach(() => mutateAsync.mockReset());

  async function runWith(result: Record<string, unknown>) {
    mutateAsync.mockResolvedValue({ ok: true, result });
    const view = render(<ClinicalArtifactsPanel />);
    fireEvent.click(screen.getByText('Check Drug Interactions'));
    await waitFor(() => expect(view.container.querySelector('[data-testid="interaction-check-result"]')).toBeTruthy());
    return view;
  }

  it('no table', async () => {
    const { container } = await runWith({ checked: false, reason: 'no_interaction_reference', interactionsFound: 0, totalChecked: 2, interactions: [] });
    expect(container.textContent).toContain('Nothing was checked');
    const res = container.querySelector('[data-testid="interaction-check-result"]') as HTMLElement;
    assertNoSafe(res);
  });

  it('table, no match', async () => {
    const { container } = await runWith({ checked: true, interactionsFound: 0, totalChecked: 2, pairsChecked: 1, knownInteractionsSupplied: 2, interactions: [] });
    expect(container.textContent).toContain('No match in the supplied interaction list (2 entries).');
    assertNoSafe(container.querySelector('[data-testid="interaction-check-result"]') as HTMLElement);
  });

  it('table, found', async () => {
    const { container } = await runWith({
      checked: true, interactionsFound: 1, totalChecked: 2, pairsChecked: 1, knownInteractionsSupplied: 2,
      interactions: [{ drugs: ['A', 'B'], severity: 'major', description: 'd' }],
    });
    expect(container.textContent).toContain('A + B');
    assertNoSafe(container.querySelector('[data-testid="interaction-check-result"]') as HTMLElement);
  });
});

describe('OrdersPanel interaction check', () => {
  beforeEach(() => {
    lensRunMock.mockReset();
    lensRunMock.mockImplementation(async ({ action }: { action: string }) => {
      if (action === 'order-list') return { data: { ok: true, result: { orders: [] } } };
      return { data: { ok: true, result: { interactions: [] } } };
    });
  });

  it('empty result is neutral, not "No interactions detected" or green', async () => {
    const { container } = render(<OrdersPanel patientId="p1" />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    fireEvent.click(await screen.findByText(/Check/i, { selector: 'button' }));
    await waitFor(() => expect(container.textContent).toContain('not proof these are safe'));
    expect(container.textContent).not.toContain('No interactions detected');
    assertNoSafe(container.querySelector('[role="status"]') as HTMLElement);
  });
});

describe('OrdersPanel orders + interaction results', () => {
  const order = { id: 'o1', number: 'ORD-1', kind: 'medication', name: 'Warfarin', status: 'active', priority: 'urgent', details: '', dose: '5mg', frequency: 'daily', route: null };

  function setup(check: (input: Record<string, unknown>) => unknown) {
    lensRunMock.mockReset();
    lensRunMock.mockImplementation(async ({ action, input }: { action: string; input: Record<string, unknown> }) => {
      if (action === 'order-list') return { data: { ok: true, result: { orders: [order] } } };
      if (action === 'drug-interaction-check') return check(input);
      return { data: { ok: true, result: {} } };
    });
  }

  it('lists orders; place, status change and cancel call the backend', async () => {
    setup(() => ({ data: { ok: true, result: { interactions: [] } } }));
    render(<OrdersPanel patientId="p1" />);
    expect(await screen.findByText('Warfarin')).toBeTruthy();
    expect(screen.getByText('5mg · daily')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('Order name'), { target: { value: 'CBC' } });
    fireEvent.click(screen.getByText('Place'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'order-create' })));
    fireEvent.change(screen.getByDisplayValue('active'), { target: { value: 'completed' } });
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'order-update-status' })));
    fireEvent.click(screen.getByLabelText('Cancel order'));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith(expect.objectContaining({ action: 'order-cancel' })));
  });

  it('a found interaction still shows severity and note', async () => {
    setup(() => ({ data: { ok: true, result: { interactions: [{ type: 'drug-drug', a: 'Warfarin', b: 'Aspirin', severity: 'major', note: 'bleeding risk' }] } } }));
    const { container } = render(<OrdersPanel patientId="p1" />);
    await screen.findByText('Warfarin');
    fireEvent.change(screen.getByPlaceholderText(/Candidate drug/), { target: { value: 'aspirin' } });
    fireEvent.click(screen.getByText('Check', { selector: 'button' }));
    expect(await screen.findByText('bleeding risk')).toBeTruthy();
    expect(container.textContent).not.toMatch(/\bSafe\b/);
  });

  it('a backend failure is an error, not an empty result', async () => {
    setup(() => ({ data: { ok: false, error: 'boom' } }));
    const { container } = render(<OrdersPanel patientId="p1" />);
    await screen.findByText('Warfarin');
    fireEvent.click(screen.getByText('Check', { selector: 'button' }));
    await waitFor(() => expect(container.textContent).toContain('boom'));
    expect(container.textContent).not.toContain('not proof');
  });

  it('order list load failure shows the error', async () => {
    lensRunMock.mockReset();
    lensRunMock.mockResolvedValue({ data: { ok: false, error: 'nope' } });
    const { container } = render(<OrdersPanel patientId="p1" />);
    await waitFor(() => expect(container.textContent).toContain('nope'));
  });
});

