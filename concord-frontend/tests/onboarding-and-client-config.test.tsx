/** The welcome tour, and the settings the browser asks the server for. */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { OnboardingWizard } from '@/components/onboarding/OnboardingWizard';

describe('OnboardingWizard', () => {
  const props = () => ({ isOpen: true, onClose: vi.fn(), onComplete: vi.fn(), onAction: vi.fn() });

  it('walks through to the end, then finishes and closes', async () => {
    const p = props();
    render(<OnboardingWizard {...p} />);
    expect(screen.getByRole('heading', { name: 'Welcome to Concord' })).toBeTruthy();
    expect((screen.getByLabelText('Previous step') as HTMLButtonElement).disabled).toBe(true);
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByLabelText('Next step'));
    expect(screen.getByText('7 / 7')).toBeTruthy();
    expect(p.onComplete).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText('Finish onboarding'));
    expect(p.onComplete).toHaveBeenCalledTimes(1);
    expect(p.onClose).toHaveBeenCalledTimes(1);
  });

  it('works from the keyboard, and Escape skips without finishing', () => {
    const p = props();
    render(<OnboardingWizard {...p} />);
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(screen.getByText('3 / 7')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByText('2 / 7')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(p.onClose).toHaveBeenCalledTimes(1);
    expect(p.onComplete).not.toHaveBeenCalled();
  });

  it('jumps to a step and opens the place it is about', async () => {
    const p = props();
    render(<OnboardingWizard {...p} />);
    fireEvent.click(screen.getByLabelText(/Go to step 5/));
    expect(await screen.findByRole('heading', { name: /^Code/ })).toBeTruthy();
    fireEvent.click(screen.getByText('Try it now'));
    expect(p.onAction).toHaveBeenCalledWith('openCode');
  });

  it('shows nothing and ignores keys while closed', () => {
    const p = { ...props(), isOpen: false };
    render(<OnboardingWizard {...p} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(p.onClose).not.toHaveBeenCalled();
  });
});

describe('useClientConfig', () => {
  // Each case loads a fresh copy: the answer is kept for the life of the page.
  const load = async (path: string) => { vi.resetModules(); window.history.pushState({}, '', path); return import('@/hooks/useClientConfig'); };
  const reply = (body: unknown) => vi.fn(async () => ({ json: async () => body }));
  beforeEach(() => vi.stubGlobal('fetch', reply({ ok: true, config: { flags: { moneyLive: false }, poll: { mahjongMs: 1234 } } })));
  afterEach(() => { vi.unstubAllGlobals(); window.history.pushState({}, '', '/'); });

  it('starts from the defaults, then lays the server\'s answer over them, asking once', async () => {
    const m = await load('/lenses/marketplace');
    const a = renderHook(() => m.useClientConfig());
    const b = renderHook(() => m.useClientConfig());
    expect(a.result.current.flags.moneyLive).toBeUndefined();
    await waitFor(() => expect(a.result.current.flags.moneyLive).toBe(false));
    expect(b.result.current.poll.mahjongMs).toBe(1234);
    expect(b.result.current.poll.systemStatusMs).toBe(m.CLIENT_CONFIG_DEFAULTS.poll.systemStatusMs);
    expect(m.getClientConfigSync().flags.moneyLive).toBe(false);
    expect(renderHook(() => m.useClientConfig()).result.current.flags.moneyLive).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([['a refusal', reply({ ok: false })], ['no answer', vi.fn(async () => { throw new Error('down'); })]])('keeps the defaults on %s, without claiming sales are off', async (_name, f) => {
    vi.stubGlobal('fetch', f);
    const m = await load('/lenses/marketplace');
    const { result } = renderHook(() => m.useClientConfig());
    await waitFor(() => expect(f).toHaveBeenCalled());
    await act(async () => {});
    expect(result.current).toEqual(m.CLIENT_CONFIG_DEFAULTS);
    expect(result.current.flags.moneyLive).toBeUndefined();
  });

  it('does not ask from pages a guest can see', async () => {
    const m = await load('/explore/music');
    expect(m.getClientConfigSync()).toEqual(m.CLIENT_CONFIG_DEFAULTS);
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks once a guest has signed in, and tells what was already on screen', async () => {
    const m = await load('/');
    const shell = renderHook(() => m.useClientConfig());
    await act(async () => {});
    expect(fetch).not.toHaveBeenCalled();
    window.history.pushState({}, '', '/lenses/marketplace');
    const shop = renderHook(() => m.useClientConfig());
    await waitFor(() => expect(shop.result.current.flags.moneyLive).toBe(false));
    expect(shell.result.current.flags.moneyLive).toBe(false);
  });
});
