'use client';

import { useState, FormEvent } from 'react';

import { api } from '@/lib/api/client';

interface DmcaForm {
  claimantName: string;
  claimantEmail: string;
  claimantAddress: string;
  copyrightWork: string;
  infringingUrl: string;
  dtuId: string;
  description: string;
  goodFaithStatement: boolean;
  accuracyStatement: boolean;
  signature: string;
}

const EMPTY_FORM: DmcaForm = {
  claimantName: '',
  claimantEmail: '',
  claimantAddress: '',
  copyrightWork: '',
  infringingUrl: '',
  dtuId: '',
  description: '',
  goodFaithStatement: false,
  accuracyStatement: false,
  signature: '',
};

export default function DmcaNoticeForm() {
  const [form, setForm] = useState<DmcaForm>(EMPTY_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; caseId?: string; error?: string } | null>(
    null,
  );

  function updateField<K extends keyof DmcaForm>(key: K, value: DmcaForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setResult(null);

    try {
      const { data } = await api.post('/api/legal/dmca/submit', form);
      setResult({ ok: true, caseId: data.caseId });
      setForm(EMPTY_FORM);
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to submit DMCA notice. Please try again.';
      setResult({ ok: false, error: message });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
        {/* Success / Error Banner */}
        {result && (
          <div
            className={`mb-6 rounded-lg border p-4 ${
              result.ok
                ? 'border-neon-green/30 bg-neon-green/5 text-neon-green'
                : 'border-sovereignty-danger/30 bg-sovereignty-danger/5 text-sovereignty-danger'
            }`}
          >
            {result.ok ? (
              <p>
                Your DMCA notice has been submitted successfully. Your case ID is{' '}
                <strong className="font-mono">{result.caseId}</strong>. Please save this ID for your
                records. We will review your notice and respond within 48 hours.
              </p>
            ) : (
              <p>{result.error}</p>
            )}
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="space-y-6 rounded-xl border border-lattice-border bg-lattice-surface p-6"
        >
          {/* Claimant Info */}
          <fieldset>
            <legend className="mb-4 text-base font-semibold text-zinc-300">
              Claimant Information
            </legend>
            <div className="space-y-4">
              <div>
                <label htmlFor="claimantName" className="mb-1 block text-sm text-zinc-400">
                  Full Legal Name *
                </label>
                <input
                  id="claimantName"
                  type="text"
                  required
                  value={form.claimantName}
                  onChange={(e) => updateField('claimantName', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                  placeholder="Your full legal name"
                />
              </div>
              <div>
                <label htmlFor="claimantEmail" className="mb-1 block text-sm text-zinc-400">
                  Email Address *
                </label>
                <input
                  id="claimantEmail"
                  type="email"
                  required
                  value={form.claimantEmail}
                  onChange={(e) => updateField('claimantEmail', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                  placeholder="you@example.com"
                />
              </div>
              <div>
                <label htmlFor="claimantAddress" className="mb-1 block text-sm text-zinc-400">
                  Mailing Address
                </label>
                <input
                  id="claimantAddress"
                  type="text"
                  value={form.claimantAddress}
                  onChange={(e) => updateField('claimantAddress', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                  placeholder="123 Main St, City, State, ZIP"
                />
              </div>
            </div>
          </fieldset>

          {/* Copyright Details */}
          <fieldset>
            <legend className="mb-4 text-base font-semibold text-zinc-300">
              Copyright &amp; Infringement Details
            </legend>
            <div className="space-y-4">
              <div>
                <label htmlFor="copyrightWork" className="mb-1 block text-sm text-zinc-400">
                  Description of Copyrighted Work *
                </label>
                <textarea
                  id="copyrightWork"
                  required
                  rows={3}
                  value={form.copyrightWork}
                  onChange={(e) => updateField('copyrightWork', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                  placeholder="Describe the copyrighted work that has been infringed"
                />
              </div>
              <div>
                <label htmlFor="infringingUrl" className="mb-1 block text-sm text-zinc-400">
                  URL of Infringing Material
                </label>
                <input
                  id="infringingUrl"
                  type="url"
                  value={form.infringingUrl}
                  onChange={(e) => updateField('infringingUrl', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                  placeholder="https://concord-os.org/..."
                />
              </div>
              <div>
                <label htmlFor="dtuId" className="mb-1 block text-sm text-zinc-400">
                  DTU ID (if known)
                </label>
                <input
                  id="dtuId"
                  type="text"
                  value={form.dtuId}
                  onChange={(e) => updateField('dtuId', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30 font-mono"
                  placeholder="dtu_..."
                />
              </div>
              <div>
                <label htmlFor="description" className="mb-1 block text-sm text-zinc-400">
                  Detailed Description of Infringement *
                </label>
                <textarea
                  id="description"
                  required
                  rows={4}
                  value={form.description}
                  onChange={(e) => updateField('description', e.target.value)}
                  className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                  placeholder="Explain how the material infringes your copyright"
                />
              </div>
            </div>
          </fieldset>

          {/* Sworn Statements */}
          <fieldset>
            <legend className="mb-4 text-base font-semibold text-zinc-300">
              Sworn Statements
            </legend>
            <div className="space-y-3">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={form.goodFaithStatement}
                  onChange={(e) => updateField('goodFaithStatement', e.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 rounded border-lattice-border bg-lattice-deep text-neon-cyan accent-neon-cyan"
                />
                <span className="text-sm text-zinc-400">
                  I have a good faith belief that the use of the described material is not authorized
                  by the copyright owner, its agent, or the law. *
                </span>
              </label>
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={form.accuracyStatement}
                  onChange={(e) => updateField('accuracyStatement', e.target.checked)}
                  className="mt-1 h-4 w-4 shrink-0 rounded border-lattice-border bg-lattice-deep text-neon-cyan accent-neon-cyan"
                />
                <span className="text-sm text-zinc-400">
                  The information in this notification is accurate, and under penalty of perjury, I
                  am authorized to act on behalf of the owner of an exclusive right that is allegedly
                  infringed. *
                </span>
              </label>
            </div>
          </fieldset>

          {/* Signature */}
          <fieldset>
            <legend className="mb-4 text-base font-semibold text-zinc-300">
              Electronic Signature
            </legend>
            <div>
              <label htmlFor="signature" className="mb-1 block text-sm text-zinc-400">
                Type your full legal name as your electronic signature *
              </label>
              <input
                id="signature"
                type="text"
                required
                value={form.signature}
                onChange={(e) => updateField('signature', e.target.value)}
                className="w-full rounded-lg border border-lattice-border bg-lattice-deep px-3 py-2 text-sm text-white placeholder-zinc-600 outline-none focus:border-neon-cyan/50 focus:ring-1 focus:ring-neon-cyan/30"
                placeholder="Your full legal name"
              />
              <p className="mt-1 text-xs text-zinc-400">
                By typing your name above, you are signing this notice electronically under penalty
                of perjury.
              </p>
            </div>
          </fieldset>

          {/* Submit */}
          <div className="flex items-center justify-between border-t border-lattice-border pt-6">
            <p className="text-xs text-zinc-400 max-w-md">
              Submitting a false DMCA notice is a federal offense. Please review all information
              before submitting.
            </p>
            <button
              type="submit"
              disabled={submitting}
              className="shrink-0 rounded-lg bg-neon-cyan/10 px-6 py-2.5 text-sm font-semibold text-neon-cyan border border-neon-cyan/20 transition-all hover:bg-neon-cyan/20 hover:border-neon-cyan/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {submitting ? 'Submitting...' : 'Submit DMCA Notice'}
            </button>
          </div>
        </form>
    </>
  );
}
