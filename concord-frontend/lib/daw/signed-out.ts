import { isGuestMode } from '@/lib/guest-bridge';
import { GUEST_READ_ACTIONS } from '@/lib/guest-constants';

/**
 * Whether a studio read could only answer for an account, asked by a visitor
 * who has none. These run when a panel opens, not because somebody asked for
 * them, so they are answered here instead of leading the visitor to sign-up.
 */
export const needsAccount = (action: string): boolean =>
  isGuestMode() && /-(list|get|browse|queue)$/.test(action) && !GUEST_READ_ACTIONS.has(`studio.${action}`);
