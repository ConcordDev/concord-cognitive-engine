'use client';

/**
 * ContractStageStrip — the Chambers contract lifecycle strip.
 *
 * The dossier's picture-B strip (Draft / Redline / Approval / Sign /
 * Executed) does NOT map 1:1 onto the contract record's real status values
 * (audit §2, server/domains/law.js CONTRACT_STATUSES at law.js:1232):
 *   draft, in_review, sent, signed, active, expired, terminated.
 * Redline has no status value (it is version activity); Executed has no
 * status value (nearest is `signed`; `active`/`expired`/`terminated` are
 * reachable only by manual contract-update override — no handler sets them).
 *
 * Derivation (Ramaj's rulings, 2026-12-11 ~00:14 ET; backend pins in
 * server/tests/depth/law-chambers-esign.test.js):
 *   Draft    — current on `draft`, done once the status moves past it.
 *   Redline  — done when versions exist; never "current" (it is activity,
 *              not a state). A contract being redlined is still `draft`.
 *   Approval — current on `in_review`, done once the status moves past it.
 *   Sign     — lights (current) on `sent` OR a live `signatureRequest`
 *              existing, completes (done) on `signed`. Requesting a
 *              signature changes no status.
 *   Executed — done on `signed` (and on `active`, the manual lifecycle
 *              flag). Never current: it completes on sign.
 * `expired` / `terminated` are terminal manual states outside the strip;
 * they render as a plain note, not as a strip stage.
 *
 * Pure function of the contract record — no macro calls, no state.
 */

import { cn } from '@/lib/utils';

export interface StageStripApprovals {
  reviewer: string;
  state: string;
}

export interface ContractStageStripProps {
  status: string;
  signatureRequest?: { name: string; email: string; requestedAt: string } | null;
  signatureCount: number;
  versionCount: number;
  approvals?: StageStripApprovals[];
  /** When given, Draft, Approval and Sign are the controls that move the contract (one state, not two). Executed completes on a certified e-sign, never by click. */
  onSelect?: (status: 'draft' | 'in_review' | 'sent') => void;
}

type StageState = 'done' | 'current' | 'todo';

export interface DerivedStage {
  id: 'draft' | 'redline' | 'approval' | 'sign' | 'executed';
  label: string;
  state: StageState;
}

const STATUS_ORDER: Record<string, number> = {
  draft: 0,
  in_review: 1,
  sent: 2,
  signed: 3,
  active: 3,
};

export function deriveStages(props: ContractStageStripProps): DerivedStage[] {
  const { status, signatureRequest, versionCount } = props;
  const order = STATUS_ORDER[status] ?? -1;
  const terminal = status === 'expired' || status === 'terminated';
  const signed = status === 'signed' || status === 'active';
  const signLit = status === 'sent' || signatureRequest != null;

  const stage = (id: DerivedStage['id'], label: string, state: StageState): DerivedStage => ({ id, label, state });

  if (terminal) {
    // Terminal manual states sit outside the strip: nothing is current.
    return [
      stage('draft', 'Draft', 'done'),
      stage('redline', 'Redline', versionCount > 0 ? 'done' : 'todo'),
      stage('approval', 'Approval', 'done'),
      stage('sign', 'Sign', signed ? 'done' : 'todo'),
      stage('executed', 'Executed', signed ? 'done' : 'todo'),
    ];
  }

  return [
    stage('draft', 'Draft', order > 0 ? 'done' : 'current'),
    stage('redline', 'Redline', versionCount > 0 ? 'done' : 'todo'),
    stage('approval', 'Approval', order > 1 ? 'done' : order === 1 ? 'current' : 'todo'),
    stage('sign', 'Sign', signed ? 'done' : signLit ? 'current' : 'todo'),
    stage('executed', 'Executed', signed ? 'done' : 'todo'),
  ];
}

export function ContractStageStrip(props: ContractStageStripProps) {
  const stages = deriveStages(props);
  const terminal = props.status === 'expired' || props.status === 'terminated';
  return (
    <div data-testid="chambers-stage-strip" className="space-y-1">
      <ol className="flex items-center gap-1" aria-label="Contract lifecycle stage">
        {stages.map((s, i) => (
          <li key={s.id} className="flex flex-1 items-center gap-1" data-testid={`chambers-stage-${s.id}`} data-state={s.state}>
            <span
              className={cn(
                'flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold',
                s.state === 'done' && 'border-[var(--ch-ribbon)] bg-[var(--ch-ribbon)] text-[var(--ch-silk)]',
                s.state === 'current' && 'border-[var(--ch-ribbon)] text-[var(--ch-ribbon)]',
                s.state === 'todo' && 'border-[var(--ch-foolscap)] text-[var(--ch-foolscap-text)]',
              )}
              aria-current={s.state === 'current' ? 'step' : undefined}
            >
              {s.state === 'done' ? '✓' : i + 1}
            </span>
            {(() => {
              const target = ({ draft: 'draft', approval: 'in_review', sign: 'sent' } as const)[s.id as 'draft' | 'approval' | 'sign'];
              const label = (
                <span className={cn('truncate text-[11px]', s.state === 'current' ? 'font-semibold text-[var(--ch-silk)]' : 'text-[var(--ch-foolscap-text)]')}>
                  {s.label}
                </span>
              );
              if (!props.onSelect || !target || terminal) return label;
              return (
                <button type="button" onClick={() => props.onSelect?.(target)} disabled={s.state === 'current'}
                  title={`Move this contract to ${s.label}`}
                  className="truncate rounded px-1 text-left hover:underline disabled:cursor-default disabled:no-underline">
                  {label}
                </button>
              );
            })()}
            {i < stages.length - 1 && <span aria-hidden="true" className="mx-1 h-px flex-1 bg-[var(--ch-foolscap)]" />}
          </li>
        ))}
      </ol>
      {terminal && (
        <p className="text-[11px] text-[var(--ch-foolscap-text)]">
          {props.status === 'expired' ? 'Expired' : 'Terminated'} — a manual lifecycle state, set by contract-update. It sits outside the signing strip.
        </p>
      )}
      {props.signatureRequest && !terminal && (
        <p className="text-[11px] text-[var(--ch-foolscap-text)]">
          Signature requested from {props.signatureRequest.name}
          {props.signatureRequest.email ? ` (${props.signatureRequest.email})` : ''}
          {' '}— requested {props.signatureRequest.requestedAt ? new Date(props.signatureRequest.requestedAt).toLocaleString() : 'recently'}.
        </p>
      )}
    </div>
  );
}
