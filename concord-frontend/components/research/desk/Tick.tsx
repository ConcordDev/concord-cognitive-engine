/**
 * The mark beside every source. A pencilled "?" until Concord's server has
 * found the paper at an outside database; then an ink tick. A DOI that belongs
 * to another paper gets a red strike. It draws only what the server returned.
 */
import type { SourceCheck } from './data';

export const tickWords = (check: SourceCheck | undefined, checking = false): string =>
  checking ? 'Checking'
    : check?.state === 'verified' ? `Verified at ${check.by}`
      : check?.state === 'mismatch' ? 'The DOI belongs to another paper'
        : check?.state === 'not_found' ? 'No match found'
          : 'Not checked yet';

export function Tick({ check, checking = false }: { check?: SourceCheck; checking?: boolean }) {
  const state = checking ? 'checking' : check?.state === 'verified' || check?.state === 'mismatch' ? check.state : 'pencil';
  return (
    <span className="rs-tick" data-state={state} role="img" aria-label={tickWords(check, checking)} title={tickWords(check, checking)}>
      {state === 'verified' ? <svg viewBox="0 0 20 20" aria-hidden="true"><path pathLength={1} d="M3.5 10.8 8 15.2 16.8 4.6" /></svg>
        : state === 'mismatch' ? <svg viewBox="0 0 20 20" aria-hidden="true"><path pathLength={1} d="M4.5 4.5 15.5 15.5M15.5 4.5 4.5 15.5" /></svg>
          : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 7.2C6 2.6 14 2.6 14 7.2c0 3-4 3.2-4 6.2M10 17v.1" /></svg>}
    </span>
  );
}
