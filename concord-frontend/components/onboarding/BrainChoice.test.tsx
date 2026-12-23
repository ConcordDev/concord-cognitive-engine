/// <reference types="@testing-library/jest-dom/vitest" />
// CB-1595: the post-signup brain step is Shared brain or Bring your own key.
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const post = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { post: (...a: unknown[]) => post(...a) } }));

import { BrainChoice } from './BrainChoice';

describe('BrainChoice', () => {
  beforeEach(() => {
    post.mockReset();
    post.mockImplementation(async (url: string, body: { name?: string }) => {
      if (url === '/api/lens/run' && body?.name === 'available_providers') return { data: { ok: true, result: { ok: true, providers: [{ id: 'openai' }, { id: 'anthropic' }] } } };
      if (url === '/api/lens/run' && body?.name === 'set_own_key_mode') return { data: { ok: true, result: { ownKeyMode: 'allowance' } } };
      if (url === '/api/lens/run' && body?.name === 'set') return { data: { ok: true, result: { ok: true } } };
      return { data: { ok: true } };
    });
  });

  it('defaults to Shared brain and reveals the available key providers with the arrow keys', async () => {
    const { container } = render(<BrainChoice onComplete={() => {}} />);
    expect(screen.getAllByRole('radio')).toHaveLength(2);
    expect(screen.getByTestId('brain-choice-shared')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('brain-choice-byok')).toHaveAttribute('aria-checked', 'false');
    expect(container.textContent).not.toMatch(/high power/i);
    expect(screen.queryByLabelText(/api key/i)).toBeNull();
    fireEvent.keyDown(screen.getByTestId('brain-choice-shared'), { key: 'ArrowDown' });
    expect(screen.getByTestId('brain-choice-byok')).toHaveFocus();
    await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
    fireEvent.keyDown(screen.getByTestId('brain-choice-byok'), { key: 'ArrowUp' });
    expect(screen.getByTestId('brain-choice-shared')).toHaveFocus();
    expect(screen.queryByLabelText(/api key/i)).toBeNull();
  });

  it('Shared brain continues even if saving the mode fails', async () => {
    post.mockImplementation(async (url: string) => {
      if (url === '/api/auth/choose-brain-mode') throw new Error('down');
      return { data: {} };
    });
    const done = vi.fn();
    render(<BrainChoice onComplete={done} />);
    fireEvent.click(screen.getByTestId('brain-choice-continue'));
    await waitFor(() => expect(done).toHaveBeenCalled());
  });

  it('BYOK saves the key and switches it on, without High Power', async () => {
    const done = vi.fn();
    render(<BrainChoice onComplete={done} />);
    fireEvent.click(screen.getByTestId('brain-choice-byok'));
    fireEvent.change(screen.getByLabelText(/provider/i), { target: { value: 'anthropic' } });
    fireEvent.change(screen.getByLabelText(/api key/i), { target: { value: 'sk-test-123' } });
    fireEvent.click(screen.getByTestId('brain-choice-continue'));
    await waitFor(() => expect(done).toHaveBeenCalled());
    expect(post).toHaveBeenCalledWith('/api/lens/run', expect.objectContaining({
      domain: 'byo_keys', name: 'set', input: { slot: 'conscious', provider: 'anthropic', apiKey: 'sk-test-123' },
    }));
    expect(post).toHaveBeenCalledWith('/api/lens/run', expect.objectContaining({ name: 'set_own_key_mode', input: { mode: 'allowance' } }));
    expect(post).not.toHaveBeenCalledWith('/api/auth/choose-brain-mode', { brainMode: 'high_power' });
  });

  it('BYOK keeps the key and says so plainly when it could not be switched on', async () => {
    post.mockImplementation(async (url: string, body: { name?: string }) => {
      if (body?.name === 'set_own_key_mode') return { data: { ok: false } };
      if (body?.name === 'set') return { data: { ok: true, result: { ok: true } } };
      return { data: {} };
    });
    const done = vi.fn();
    render(<BrainChoice onComplete={done} />);
    fireEvent.click(screen.getByTestId('brain-choice-byok'));
    fireEvent.change(screen.getByLabelText(/api key/i), { target: { value: 'sk-test-xyz' } });
    fireEvent.click(screen.getByTestId('brain-choice-continue'));
    expect(await screen.findByText(/your key is saved/i)).toBeInTheDocument();
    expect(done).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toContain('sk-test-xyz');
  });
});
