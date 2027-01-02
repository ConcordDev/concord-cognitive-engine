import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('@/lib/api/client', () => ({ apiHelpers: { lens: { runDomain: vi.fn(async () => ({ data: { ok: true, result: {} } })) } }, api: {} }));
vi.mock('@/components/dtu/SaveAsDtuButton', () => ({ SaveAsDtuButton: () => null }));
import { ProcorePanel } from '@/components/construction/ProcorePanel';

describe('Construction schedule fields', () => {
  it('every task and phase box has a name you can read', () => {
    render(<QueryClientProvider client={new QueryClient()}><ProcorePanel /></QueryClientProvider>);
    for (const b of screen.getAllByRole('button', { name: /^Add task$/ })) fireEvent.click(b);
    expect(screen.getAllByRole('spinbutton', { name: /Task 1 days/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('textbox', { name: /Task 1 comes after/ }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'Find the critical path' }).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Deps \(comma\)/)).toBeNull();
  });
});
