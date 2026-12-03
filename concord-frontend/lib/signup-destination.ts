import { validateReturnTo } from './return-to';

/** CB-1596: a new account lands in Chat unless it came from somewhere. */
export const SIGNUP_LANDING = '/lenses/chat';

export function signupDestination(from: string | null | undefined): string {
  return from ? validateReturnTo(from) : SIGNUP_LANDING;
}

/** CB-1595: the one signup form lives at /register (it carries the 18+ check). */
export function registerHref(returnTo?: string | null): string {
  return returnTo ? `/register?from=${encodeURIComponent(validateReturnTo(returnTo))}` : '/register';
}
