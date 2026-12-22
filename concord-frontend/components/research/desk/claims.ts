/** Claims: the shapes the server sends, and the plain words for how a claim stands. */
import { call } from './data';

export type Standing = 'bare' | 'unchecked' | 'backed' | 'disputed' | 'against';
export interface Passage {
  id: string; side: 'supports' | 'disputes'; quote: string; page: number | null; from: 'highlight' | 'abstract' | 'typed' | 'old';
  title: string; authors: string | null; year: number | null; url: string | null; referenceId: string | null; check: string | null; gone: boolean; retracted?: boolean; inMyLibrary: boolean;
}
export interface Point { id: string; parentId: string | null; side: 'claim' | 'for' | 'against'; text: string; prompt: string | null; backing: Passage[]; standing: Standing }
export interface Claim {
  id: string; mine: boolean; can: 'edit' | 'read'; owner: string | null; questions: string[]; updatedAt: string; token: string | null;
  people: { userId: string; name: string; can: 'edit' | 'read' }[]; nodes: Point[]; saved?: boolean;
}
export interface ClaimRow { id: string; text: string; standing: Standing; reasons: number; backed: number; passages: number; mine: boolean; owner: string | null; shared: boolean; updatedAt: string }
export interface Found { referenceId: string; title: string; quote: string; page: number | null; from: 'highlight' | 'abstract' }

export const STANDING: Record<Standing, string> = {
  bare: 'No source yet', unchecked: 'Its source isn’t checked yet', backed: 'Backed by a checked source', disputed: 'Your passages disagree', against: 'Your passages go against it',
};
export const claimKeys = { list: ['research', 'claims'] as const, one: (id: string) => ['research', 'claim', id] as const };
export const FROM: Record<Passage['from'], string> = { highlight: '', abstract: 'From the abstract', typed: 'Typed in by hand', old: 'Brought over from an old map' };

/** Ask, and throw the server's own words when it says no. */
export async function want<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await call<T>(action, input);
  if (!r.ok || r.result === undefined) throw new Error(r.error || 'The server sent nothing back.');
  return r.result;
}
