import { validateReturnTo } from './return-to';

/**
 * A new account lands on the Dashboard unless it came from somewhere: one
 * input ("What do you want to make today?") and real made things, instead
 * of an empty conversation. (Was Chat under CB-1596; owner changed it
 * 2026-12-10.)
 */
export const SIGNUP_LANDING = '/hub';

export function signupDestination(from: string | null | undefined): string {
  return from ? validateReturnTo(from) : SIGNUP_LANDING;
}

/** CB-1595: the one signup form lives at /register (it carries the 18+ check). */
export function registerHref(returnTo?: string | null): string {
  return returnTo ? `/register?from=${encodeURIComponent(validateReturnTo(returnTo))}` : '/register';
}
