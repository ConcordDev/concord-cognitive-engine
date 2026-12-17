'use client';

/**
 * Result of healthcare.checkInteractions. It only ever compares prescriptions
 * against the interaction list the caller supplied, so a zero is never shown as
 * "safe": the three states are found / no match in the list / nothing checked.
 */

export interface InteractionCheckData {
  interactions?: { drugs: string[]; severity: string; description: string }[];
  interactionsFound?: number;
  totalChecked?: number;
  hasCritical?: boolean;
  checked?: boolean;
  reason?: string;
  pairsChecked?: number;
  knownInteractionsSupplied?: number;
}

export function InteractionCheckResult({ data }: { data: InteractionCheckData }) {
  const found = Number(data.interactionsFound ?? 0);
  const supplied = Number(data.knownInteractionsSupplied ?? 0);
  const notChecked = data.checked === false || data.reason === 'no_interaction_reference';
  const list = Array.isArray(data.interactions) ? data.interactions : [];

  return (
    <div className="space-y-2" data-testid="interaction-check-result">
      {notChecked ? (
        <div className="p-2 bg-lattice-surface rounded text-xs text-gray-300" role="status">
          Nothing was checked: no interaction reference is set up. Use Pharmacy › Drug Reference ›
          Interactions to check FDA label text, or ask a pharmacist.
        </div>
      ) : found > 0 ? (
        <div className="p-2 bg-lattice-surface rounded text-xs text-gray-300" role="status">
          {found} interaction{found === 1 ? '' : 's'} found across {String(data.pairsChecked ?? 0)}{' '}
          pair{data.pairsChecked === 1 ? '' : 's'} checked against {supplied} supplied entr
          {supplied === 1 ? 'y' : 'ies'}.
        </div>
      ) : (
        <div className="p-2 bg-lattice-surface rounded text-xs text-gray-300" role="status">
          No match in the supplied interaction list ({supplied} entr{supplied === 1 ? 'y' : 'ies'}).
          That is not proof these are safe; check a drug reference or a pharmacist.
        </div>
      )}
      {list.map((ix, i) => (
        <div key={i} className="p-2 bg-lattice-surface rounded">
          <p className="text-xs font-semibold text-white">{ix.drugs.join(' + ')}</p>
          <p
            className={`text-[10px] font-semibold ${ix.severity === 'critical' ? 'text-red-400' : ix.severity === 'major' ? 'text-orange-400' : 'text-amber-400'}`}
          >
            {ix.severity.toUpperCase()}
          </p>
          {ix.description && <p className="text-[10px] text-gray-400 mt-0.5">{ix.description}</p>}
        </div>
      ))}
    </div>
  );
}

export default InteractionCheckResult;
