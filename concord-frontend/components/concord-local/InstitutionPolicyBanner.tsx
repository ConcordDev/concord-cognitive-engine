'use client';

/**
 * InstitutionPolicyBanner — schools policy display (DESIGN §7, Phase 4).
 *
 * On an institution's Concord (school/private cluster), admin policy
 * can cap grant modes, turn exec off, and pin pairing to the
 * institution instance. This banner states those caps where the user
 * grants — before they hit a disabled control and wonder why.
 * Display only: enforcement lives server + device side. No policy
 * (personal instance, or the policy route not landed yet — see the
 * seam note in model.ts) renders nothing.
 */

import { policyCapLines, policyCaps, type InstitutionPolicy } from './model';

export default function InstitutionPolicyBanner({
  policy,
}: {
  policy: InstitutionPolicy | null;
}) {
  if (!policyCaps(policy) || !policy) return null;
  return (
    <section
      aria-label={`Limits set by ${policy.institutionName}`}
      className="rounded-xl border border-amber-400/40 bg-amber-500/5 p-4"
    >
      <h3 className="text-sm font-semibold text-amber-100">
        Limits set by {policy.institutionName}
      </h3>
      <ul className="mt-2 space-y-1 text-sm text-slate-300">
        {policyCapLines(policy).map((line) => (
          <li key={line}>• {line}</li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-slate-400">
        Your files stay on your device and inside {policy.institutionName}&rsquo;s Concord —
        these limits are part of that.
      </p>
    </section>
  );
}
