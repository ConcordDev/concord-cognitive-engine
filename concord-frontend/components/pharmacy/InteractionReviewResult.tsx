'use client';

/**
 * InteractionReviewResult — the one honest rendering of pharmacy.drugInteractionCheck.
 *
 * A matched pair is a "Review" row quoting the FDA label sentence, the label's
 * name and its date. No match is plain neutral text: absence of a mention in two
 * labels is NOT evidence of safety, so this never renders green, a big "0", or a
 * major/moderate/minor tally (the checker does not grade severity).
 */

export interface InteractionMatch {
  field: string;
  matchedTerm: string;
  matchKind: 'name' | 'class';
  sentence: string;
  mentionedIn: string;
  mentions: string;
  label: { name: string; setId?: string | null; effectiveDate?: string | null };
}

export interface InteractionPairResult {
  drug1: string;
  drug2: string;
  severity?: string;
  effect?: string;
  matches?: InteractionMatch[];
}

export interface InteractionNoMatch {
  drug1: string;
  drug2: string;
  reason?: 'no_mention' | 'label_not_found' | string;
  missing?: string[];
}

export interface InteractionCheckResult {
  interactionsFound?: number;
  interactions?: InteractionPairResult[];
  coMentions?: InteractionPairResult[];
  noMatch?: InteractionNoMatch[];
  medications?: string[];
}

export const NO_MATCH_TEXT =
  "No mention found in these two labels. That is not proof they're safe; ask a pharmacist.";

/** One plain sentence first: which label mentions the other drug, and what to do. Never a severity the label does not give. */
export function plainLine(p: InteractionPairResult): string {
  const m = (p.matches ?? [])[0];
  const where = m ? `The ${m.label.name || m.mentionedIn} label mentions ${m.matchKind === 'class' ? `drugs like ${p.drug1 === m.mentionedIn ? p.drug2 : p.drug1}` : (p.drug1 === m.mentionedIn ? p.drug2 : p.drug1)}` : `These labels mention ${p.drug1} and ${p.drug2} together`;
  return `${where}. Ask your pharmacist or doctor before taking them together.`;
}

function fieldName(f: string): string {
  return f.replace(/_/g, ' ');
}

export function InteractionReviewResult({ result, drug1, drug2 }: {
  result: InteractionCheckResult;
  drug1?: string;
  drug2?: string;
}) {
  const pairs = result.interactions ?? result.coMentions ?? [];
  const noMatch = result.noMatch ?? [];
  const notFound = noMatch.filter((n) => n.reason === 'label_not_found');
  // A pair is only "no mention" when both labels were actually read.
  const noMention = noMatch.filter((n) => n.reason !== 'label_not_found');
  const showFallbackNoMatch = pairs.length === 0 && notFound.length === 0 && noMention.length === 0;

  return (
    <div className="space-y-2" data-testid="interaction-review-result">
      {pairs.map((p, i) => (
        <div
          key={`${p.drug1}-${p.drug2}-${i}`}
          data-testid="interaction-review-row"
          className="rounded-md border border-amber-500/30 border-l-4 border-l-amber-500 bg-amber-500/5 p-3"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono text-white">{p.drug1}</span>
            <span className="text-zinc-400">+</span>
            <span className="font-mono text-white">{p.drug2}</span>
            <span className="rounded-full border border-amber-500/40 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-300">
              Review
            </span>
          </div>
          <p className="mt-1.5 text-sm font-medium text-white" data-testid="interaction-plain-line">
            {plainLine(p)}
          </p>
          {(p.matches ?? []).map((m, j) => (
            <div key={j} className="mt-2 text-xs">
              <blockquote className="border-l-2 border-zinc-600 pl-2 italic leading-relaxed text-zinc-200">
                “{m.sentence}”
              </blockquote>
              <p className="mt-1 text-[11px] text-zinc-400">
                {m.label.name}
                {m.label.effectiveDate ? ` · label dated ${m.label.effectiveDate}` : ''} · {fieldName(m.field)} ·
                {' '}
                {m.matchKind === 'class' ? `matched on class word “${m.matchedTerm}”` : `names “${m.matchedTerm}”`}
              </p>
            </div>
          ))}
          {(p.matches ?? []).length === 0 && p.effect && (
            <p className="mt-1.5 text-xs text-zinc-300">{p.effect}</p>
          )}
        </div>
      ))}

      {notFound.map((n, i) => (
        <p key={`nf-${i}`} data-testid="interaction-no-label" className="text-xs text-zinc-400">
          No FDA label was found for {(n.missing ?? []).join(', ') || `${n.drug1} or ${n.drug2}`}, so{' '}
          {n.drug1} and {n.drug2} could not be checked. Ask a pharmacist.
        </p>
      ))}

      {(noMention.length > 0 || showFallbackNoMatch) && (
        <p data-testid="interaction-no-match" className="text-xs text-zinc-400">
          {drug1 && drug2 ? `${drug1} + ${drug2}: ` : ''}
          {NO_MATCH_TEXT}
        </p>
      )}

      <p className="text-[10px] text-zinc-500">
        Label text only. Not a graded interaction check and not clinical decision support.
      </p>
    </div>
  );
}
