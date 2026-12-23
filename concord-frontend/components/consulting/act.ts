import { lensAct } from '@/lib/lens-act';

/** A Consulting change: says why when it is refused, so the caller keeps what was typed. */
export const act = (action: string, params: Record<string, unknown>) => lensAct('consulting', action, params);
