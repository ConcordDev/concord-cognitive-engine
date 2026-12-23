/// <reference types="@testing-library/jest-dom/vitest" />
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const get = vi.fn(); const post = vi.fn(); const patch = vi.fn();
vi.mock('@/lib/api/client', () => ({ api: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), patch: (...a: unknown[]) => patch(...a) } }));
import { AgentsPanel } from './AgentsPanel';

const agent = { id: 'a1', username: 'scout_agent', canContact: false, active: true, lastSeenAt: null };
beforeEach(() => { get.mockReset(); post.mockReset(); patch.mockReset(); });

describe('AgentsPanel', () => {
  it('makes an agent and shows its sign-in until it is dismissed', async () => {
    get.mockResolvedValueOnce({ data: { max: 3, agents: [] } }).mockResolvedValue({ data: { max: 3, agents: [agent] } });
    post.mockResolvedValue({ data: { agent, password: 'pw-once', accessKey: 'csk_once' } });
    render(<AgentsPanel />);
    fireEvent.change(await screen.findByLabelText('Add an agent'), { target: { value: 'scout' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByText('pw-once')).toBeInTheDocument();
    expect(screen.getByText(/Bearer csk_once/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /saved them/ }));
    expect(screen.queryByText('pw-once')).toBeNull();
  });
  it('shows what the server saved when contact is allowed, and says why when it fails', async () => {
    get.mockResolvedValue({ data: { max: 3, agents: [agent] } });
    patch.mockResolvedValueOnce({ data: { agent: { ...agent, canContact: true } } });
    render(<AgentsPanel />);
    const box = await screen.findByRole('checkbox', { name: /can contact people/i });
    fireEvent.click(box);
    await waitFor(() => expect(box).toBeChecked());
    expect(patch).toHaveBeenCalledWith('/api/agent-accounts/a1', { canContact: true });
    patch.mockRejectedValueOnce({ response: { data: { message: 'Not now.' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not now.');
  });
});
