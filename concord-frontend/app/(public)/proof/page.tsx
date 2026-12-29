/**
 * /proof — what Concord can show, with the basis for every claim.
 *
 * Static, public, no auth (middleware PUBLIC_PATHS + lib/public-pages).
 * Rules for this page: verified claims only, each with its source basis
 * named; no user/revenue/uptime numbers; no kernel pass counts; money
 * state stated plainly. If a claim's basis moves, update or remove the
 * claim — never let this page outrun the code.
 */

import type { Metadata } from 'next';
import Link from 'next/link';

export const dynamic = 'force-static';

export const metadata: Metadata = {
  title: 'Proof — Concord',
  description:
    'What Concord can show today: deterministic calculations with receipts, Ed25519-signed calculation receipts you can verify offline, an MCP tool surface for your own agent, and bring-your-own-key. Each claim names its basis in the code. Money is off.',
  alternates: { canonical: '/proof' },
};

interface Claim {
  title: string;
  body: string;
  basis: string;
}

const CLAIMS: Claim[] = [
  {
    title: 'Deterministic calculations that check themselves',
    body: 'Eight built-in recipes (beam sizing, column buckling, unit conversion, material comparison, wall conduction, pipe flow, pressure vessel, reaction balance) run in SI units, report pass/fail checks, and — where an independent recomputation exists — say whether it agrees. Every run returns a receipt whose SHA-256 digest covers the inputs, steps, checks, and result. A missing input is reported as missing, never invented.',
    basis: 'Basis: server/lib/chat/tool-recipes/ (registry, executor, independent recompute). Example run: unit_conversion 2 kN → 2000 N, passed and independently verified.',
  },
  {
    title: 'Signed receipts you can verify without trusting us',
    body: 'Engineering calculation receipts are signed with Ed25519 over a canonical form of the receipt body — inputs and reported outputs inside the signed bytes, so editing a number breaks verification. Public keys are published for anyone to check against, verification works offline with a small script, and a receipt issued without a signing key says so plainly instead of faking a signature. Recipe receipts are digest-only; the page you are reading will not call a digest a signature.',
    basis: 'Basis: server/lib/receipts/attest.js and calc-receipt.js; keys at /.well-known/concord-receipt-keys.json; offline verifier scripts/verify-receipt.mjs; paste-and-check page at /verify.',
  },
  {
    title: 'Bring your own agent',
    body: 'Concord exposes a tool surface over the Model Context Protocol: anonymous read tools, and write or personal tools behind a bearer token. Your agent can discover calculations, run them, and get the receipt back. A runnable example in the repo does the whole loop — discover, run, verify the receipt, watch a tampered copy get rejected — locally, with no account.',
    basis: 'Basis: docs/MCP_SERVER.md and docs/bring-your-agent.md; examples/bring-your-agent/ in the repo, pinned by node --test.',
  },
  {
    title: 'Bring your own key',
    body: 'You can run your own model key per brain slot instead of the platform brain. A key is checked before anything is saved, stored encrypted under a per-user derived key, shown back only as a masked preview, and routed only for you. Honest limit: the repo’s tests stub provider network calls, so no provider is claimed here as proven with a real key.',
    basis: 'Basis: docs/BYOK_PROVIDERS.md; server/lib/byo-keys.js and byo-crypto.js; local TEST-flow example in examples/bring-your-agent/.',
  },
  {
    title: 'Free for individuals; money is off',
    body: 'Concord is free to use, with no ads and no subscriptions. Buying, selling, and payouts are disabled until every surface is usable and trustworthy — an agent can compute and verify today, and cannot move money. When money does turn on, it will be announced as its own change, not slipped in.',
    basis: 'Basis: README.md (“Free, with no ads and no subscriptions”); money-off state is the standing product rule recorded in the repo docs.',
  },
];

export default function ProofPage() {
  return (
    <div className="min-h-screen bg-lattice-void text-white">
      <header className="flex items-center justify-between px-6 py-5 border-b border-lattice-border">
        <Link href="/" className="text-xl font-bold">
          Concord
        </Link>
        <nav className="flex items-center gap-4 text-sm">
          <Link href="/about" className="text-gray-300 hover:text-white transition-colors">
            About
          </Link>
          <Link href="/verify" className="text-gray-300 hover:text-white transition-colors">
            Verify a receipt
          </Link>
          <Link href="/login" className="text-gray-300 hover:text-white transition-colors">
            Sign in
          </Link>
        </nav>
      </header>

      <main className="mx-auto w-full max-w-3xl px-6 py-12">
        <h1 className="text-3xl font-bold sm:text-4xl">Proof, with receipts</h1>
        <p className="mt-4 text-base leading-relaxed text-gray-300">
          Every claim below names where it lives in the code, so you can check it
          instead of taking our word for it. There are no user counts, revenue
          figures, or benchmark numbers on this page — if we cannot point at the
          basis, we do not claim it.
        </p>

        <div className="mt-10 space-y-8">
          {CLAIMS.map((claim) => (
            <section key={claim.title} className="rounded-xl border border-lattice-border p-6">
              <h2 className="text-xl font-semibold text-neon-cyan">{claim.title}</h2>
              <p className="mt-3 text-base leading-relaxed text-gray-200">{claim.body}</p>
              <p className="mt-3 text-sm leading-relaxed text-gray-400">{claim.basis}</p>
            </section>
          ))}
        </div>

        <section className="mt-10 rounded-xl border border-lattice-border p-6">
          <h2 className="text-xl font-semibold text-neon-cyan">Check it yourself</h2>
          <ol className="mt-3 list-decimal space-y-2 pl-5 text-base leading-relaxed text-gray-200">
            <li>
              Run the examples from a repo checkout:{' '}
              <code className="break-all text-sm text-gray-100">
                node examples/bring-your-agent/mcp-recipe-receipt.mjs
              </code>
            </li>
            <li>
              Verify a signed receipt offline:{' '}
              <code className="break-all text-sm text-gray-100">
                node scripts/verify-receipt.mjs receipt.json
                https://concord-os.org/.well-known/concord-receipt-keys.json
              </code>
            </li>
            <li>
              Or paste a receipt into the{' '}
              <Link href="/verify" className="text-neon-cyan underline">
                public verifier
              </Link>{' '}
              — no account needed.
            </li>
          </ol>
        </section>
      </main>
    </div>
  );
}
