import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const list = vi.fn();
const create = vi.fn();
const rotate = vi.fn();
const remove = vi.fn();

vi.mock('@/lib/api/client', () => ({
  apiHelpers: {
    auth: {
      apiKeys: {
        list: (...args: unknown[]) => list(...args),
        create: (...args: unknown[]) => create(...args),
        rotate: (...args: unknown[]) => rotate(...args),
        delete: (...args: unknown[]) => remove(...args),
      },
    },
  },
}));

import ApiKeysPage from '@/app/api-keys/page';

describe('ApiKeysPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockResolvedValue({
      data: {
        limit: 10,
        apiKeys: [{
          id: 'key-1',
          keyPrefix: 'ck_old12...',
          name: 'Old agent',
          scopes: ['concord:read'],
          createdAt: '2026-12-01T00:00:00.000Z',
          lastUsedAt: null,
        }],
      },
    });
    create.mockResolvedValue({ data: { apiKey: 'ck_fresh_secret' } });
    rotate.mockResolvedValue({ data: { apiKey: 'ck_rotated_secret' } });
    remove.mockResolvedValue({ data: { ok: true } });
  });

  it('creates a read-only key by default and shows both MCP config forms', async () => {
    render(<ApiKeysPage />);
    expect(await screen.findByText('Old agent')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'My agent' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }));

    expect(await screen.findByText('ck_fresh_secret')).toBeInTheDocument();
    expect(create).toHaveBeenCalledWith({ name: 'My agent', scopes: ['concord:read'] });
    expect(screen.getByText(/"mcpServers"/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Editor mcp.json' }));
    expect(screen.getByText(/"servers"/)).toBeInTheDocument();
    expect(screen.getByText(/Bearer ck_fresh_secret/)).toBeInTheDocument();
  });

  it('requires confirmation before rotation and shows the replacement once', async () => {
    render(<ApiKeysPage />);
    expect(await screen.findByText('Old agent')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Rotate' }));
    expect(rotate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Rotate now' }));

    expect(await screen.findByText('ck_rotated_secret')).toBeInTheDocument();
    await waitFor(() => expect(rotate).toHaveBeenCalledWith('key-1'));
  });
});
