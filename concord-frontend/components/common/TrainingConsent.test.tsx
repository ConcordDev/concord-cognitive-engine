/// <reference types="@testing-library/jest-dom/vitest" />
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { TrainingConsentPrompt, TrainingConsentSection } from './TrainingConsent';

const lensRunMock = vi.hoisted(() => vi.fn());
const cookieVisible = vi.hoisted(() => ({ value: false }));
const laterVisit = vi.hoisted(() => ({ value: true }));
vi.mock('@/lib/api/client', () => ({ lensRun: (...a: unknown[]) => lensRunMock(...a) }));
vi.mock('@/lib/first-run', () => ({ useCookieConsentVisible: () => cookieVisible.value, pastFirstDay: () => laterVisit.value }));
import { useUIStore } from '@/store/ui';

const QUESTION = {
  title: "Help improve Concord's repair brain and coding?",
  body: 'Redacted. Never sold. Only to improve the repair brain and coding.',
  yes: 'Yes, share redacted data', no: 'No thanks', defaultChoice: 'no',
};
const state = (over = {}) => ({ asked: false, choice: 'no', version: 1, account: true, question: QUESTION, ...over });
const ok = (result: unknown) => ({ data: { ok: true, result, error: null } });

function serve(initial: ReturnType<typeof state>, setResult: unknown = { choice: 'no', removed: 0 }) {
  lensRunMock.mockImplementation(async (_d: string, action: string) => {
    if (action === 'trainingConsent') return ok(initial);
    if (action === 'setTrainingConsent') return setResult === null ? { data: { ok: false, result: null, error: 'x' } } : ok(setResult);
    return ok(null);
  });
}

describe('TrainingConsentPrompt', () => {
  beforeEach(() => { lensRunMock.mockReset(); cookieVisible.value = false; laterVisit.value = true; useUIStore.setState({ installBannerFootprint: 0 }); });

  it('does not ask on the first day', async () => {
    laterVisit.value = false;
    serve(state());
    render(<TrainingConsentPrompt />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('waits while the install banner is up', async () => {
    useUIStore.setState({ installBannerFootprint: 80 });
    serve(state());
    render(<TrainingConsentPrompt />);
    await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks a signed-in user who has not answered, and saves "no"', async () => {
    serve(state());
    render(<TrainingConsentPrompt />);
    await screen.findByText(QUESTION.title);
    expect(screen.getByText(QUESTION.body)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'No thanks' }));
    await waitFor(() => expect(screen.queryByText(QUESTION.title)).not.toBeInTheDocument());
    expect(lensRunMock).toHaveBeenCalledWith('settings', 'setTrainingConsent', { choice: 'no' });
  });

  it('saves "yes" only when the yes button is pressed', async () => {
    serve(state(), { choice: 'yes', removed: 0 });
    render(<TrainingConsentPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, share redacted data' }));
    await waitFor(() => expect(lensRunMock).toHaveBeenCalledWith('settings', 'setTrainingConsent', { choice: 'yes' }));
  });

  it('does not ask anonymous users, users who answered, or while the cookie notice shows', async () => {
    for (const [s, cookie] of [[state({ account: false }), false], [state({ asked: true }), false], [state(), true]] as const) {
      lensRunMock.mockReset();
      cookieVisible.value = cookie;
      serve(s);
      const { unmount } = render(<TrainingConsentPrompt />);
      await waitFor(() => expect(lensRunMock).toHaveBeenCalled());
      expect(screen.queryByText(QUESTION.title)).not.toBeInTheDocument();
      unmount();
    }
  });

  it('keeps the card and says so when saving fails', async () => {
    serve(state(), null);
    render(<TrainingConsentPrompt />);
    fireEvent.click(await screen.findByRole('button', { name: 'No thanks' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not saved');
    expect(screen.getByText(QUESTION.title)).toBeInTheDocument();
  });
});

describe('TrainingConsentSection', () => {
  beforeEach(() => { lensRunMock.mockReset(); });

  it('shows "not answered" as no, and lets the user opt in', async () => {
    serve(state(), { choice: 'yes', removed: 0 });
    render(<TrainingConsentSection />);
    expect(await screen.findByText('No (not answered yet)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, share redacted data' }));
    expect(await screen.findByText('Yes, sharing redacted data')).toBeInTheDocument();
  });

  it('withdrawing says how many kept items were deleted', async () => {
    serve(state({ asked: true, choice: 'yes' }), { choice: 'no', removed: 3 });
    render(<TrainingConsentSection />);
    fireEvent.click(await screen.findByRole('button', { name: /Stop sharing and delete/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('3 kept items were deleted');
    expect(screen.getByText('No')).toBeInTheDocument();
  });
});
