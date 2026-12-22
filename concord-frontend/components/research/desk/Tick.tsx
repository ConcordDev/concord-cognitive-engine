/**
 * The mark beside every source. A pencilled "?" until Concord's server has
 * found the paper at an outside database; then an ink tick. A DOI that belongs
 * to another paper gets a red strike. It draws only what the server returned.
 */
import type { Standing } from './claims';
import type { SourceCheck } from './data';

export const tickWords = (check: SourceCheck | undefined, checking = false): string =>
  checking ? 'Checking'
    : check?.state === 'verified' ? `Verified at ${check.by}`
      : check?.state === 'mismatch' ? 'The DOI belongs to another paper'
        : check?.state === 'not_found' ? 'No match found'
          : 'Not checked yet';

export function Tick({ check, checking = false, retracted = false }: { check?: SourceCheck; checking?: boolean; retracted?: boolean }) {
  const words = retracted ? 'Retracted' : tickWords(check, checking);
  const state = checking ? 'checking' : retracted ? 'mismatch' : check?.state === 'verified' || check?.state === 'mismatch' ? check.state : 'pencil';
  return (
    <span className="rs-tick" data-state={state} role="img" aria-label={words} title={words}>
      {state === 'verified' ? <svg viewBox="0 0 20 20" aria-hidden="true"><path pathLength={1} d="M3.5 10.8 8 15.2 16.8 4.6" /></svg>
        : state === 'mismatch' ? <svg viewBox="0 0 20 20" aria-hidden="true"><path pathLength={1} d="M4.5 4.5 15.5 15.5M15.5 4.5 4.5 15.5" /></svg>
          : <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 7.2C6 2.6 14 2.6 14 7.2c0 3-4 3.2-4 6.2M10 17v.1" /></svg>}
    </span>
  );
}

/** The same pencil and ink for a claim: the tick needs a passage from a source that checked out. */
export function StandingMark({ standing }: { standing: Standing }) {
  const state = standing === 'backed' ? 'verified' : standing === 'against' ? 'mismatch' : standing === 'disputed' ? 'disputed' : 'pencil';
  return (
    <span className="rs-tick" data-state={state} data-soft={standing === 'unchecked' || undefined}>
      <svg viewBox="0 0 20 20" aria-hidden="true">
        {state === 'verified' || standing === 'unchecked' ? <path pathLength={1} d="M3.5 10.8 8 15.2 16.8 4.6" />
          : state === 'mismatch' ? <path pathLength={1} d="M4.5 4.5 15.5 15.5M15.5 4.5 4.5 15.5" />
            : state === 'disputed' ? <path d="M3 10h14M6.5 6.5 3 10l3.5 3.5M13.5 6.5 17 10l-3.5 3.5" />
              : <path d="M6 7.2C6 2.6 14 2.6 14 7.2c0 3-4 3.2-4 6.2M10 17v.1" />}
      </svg>
    </span>
  );
}
