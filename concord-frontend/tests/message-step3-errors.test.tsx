import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

let role = 'member';
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1', username: 'a', email: 'a@b.c', role } }) }));
vi.mock('next/navigation', () => ({ usePathname: () => '/lenses/message' }));
vi.mock('@/store/ui', () => ({
  useUIStore: (sel: (s: unknown) => unknown) => sel({
    requestErrors: [{ id: '1', message: 'cannot message yourself', reason: 'cannot message yourself' }],
    requestErrorTotal: 1, clearRequestErrors: () => {}, authPosture: { mode: 'hybrid' },
  }),
}));

import { OperatorErrorBanner } from '@/components/common/OperatorErrorBanner';
import { plainSendError } from '@/components/message/sendErrors';

describe('Messages errors (step 3)', () => {
  beforeEach(() => { role = 'member'; });
  it('an ordinary user never sees the debug banner or the issue counter', () => {
    const { container } = render(<OperatorErrorBanner />);
    expect(container.textContent).toBe('');
    expect(screen.queryByRole('alert')).toBeNull();
  });
  it('an operator still gets the debug counter', () => {
    role = 'admin';
    render(<OperatorErrorBanner />);
    expect(screen.getByLabelText('Show debug panel')).toBeTruthy();
  });
  it('a self-send refusal reads as one plain sentence', () => {
    expect(plainSendError('cannot_message_yourself')).toBe("You can't message yourself. Pick someone else.");
    expect(plainSendError(undefined)).toBe('That did not send. Try again.');
    expect(plainSendError('SQLITE_ERROR boom')).not.toMatch(/sqlite/i);
  });
});
