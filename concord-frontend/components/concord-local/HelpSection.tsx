'use client';

/**
 * HelpSection — in-app help/docs for Settings → Local files, plus the
 * telemetry-free diagnostics download.
 *
 * Native <details>/<summary> disclosure: keyboard- and screen-reader-
 * operable with no JS state, findable by in-page search in supporting
 * browsers, and honest about being static documentation (no support
 * ticket, no chat widget, nothing sent anywhere). All copy comes from
 * the i18n catalog (./i18n.ts).
 */

import { t, type MessageKey } from './i18n';

const TOPICS: { q: MessageKey; a: MessageKey }[] = [
  { q: 'help.tiers.q', a: 'help.tiers.a' },
  { q: 'help.noGrantButton.q', a: 'help.noGrantButton.a' },
  { q: 'help.reconnect.q', a: 'help.reconnect.a' },
  { q: 'help.proposeNotWritten.q', a: 'help.proposeNotWritten.a' },
  { q: 'help.skipped.q', a: 'help.skipped.a' },
  { q: 'help.pairing.q', a: 'help.pairing.a' },
  { q: 'help.approvals.q', a: 'help.approvals.a' },
  { q: 'help.rootChanged.q', a: 'help.rootChanged.a' },
  { q: 'help.revoke.q', a: 'help.revoke.a' },
  { q: 'help.diagnostics.q', a: 'help.diagnostics.a' },
];

/** Visible focus ring shared by this section's interactive elements. */
export const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 [.light_&]:focus-visible:ring-cyan-700 [.light_&]:focus-visible:ring-offset-white';

export interface HelpSectionProps {
  /** Build + download the redacted diagnostics JSON. */
  onDownloadDiagnostics: () => void;
  diagnosticsBusy?: boolean;
}

export default function HelpSection({
  onDownloadDiagnostics,
  diagnosticsBusy = false,
}: HelpSectionProps) {
  return (
    <section
      aria-labelledby="concord-local-help-heading"
      className="rounded-xl border border-lattice-border bg-lattice-elevated/40 p-4"
    >
      <h3 id="concord-local-help-heading" className="text-sm font-semibold text-slate-100">
        {t('help.heading')}
      </h3>
      <p className="mt-1 text-sm text-slate-400">{t('help.intro')}</p>

      <div className="mt-3 space-y-2">
        {TOPICS.map((topic) => (
          <details
            key={topic.q}
            className="rounded-lg border border-lattice-border bg-lattice-surface/50 px-3 py-2"
          >
            <summary
              className={`min-h-[44px] cursor-pointer py-2 text-sm font-medium text-slate-100 ${FOCUS_RING} rounded`}
            >
              {t(topic.q)}
            </summary>
            <p className="pb-2 text-sm leading-6 text-slate-300">{t(topic.a)}</p>
          </details>
        ))}
      </div>

      <div className="mt-4 rounded-lg border border-lattice-border bg-lattice-surface/50 p-3">
        <h4 className="text-sm font-semibold text-slate-100">{t('diagnostics.heading')}</h4>
        <p className="mt-1 text-sm text-slate-400">{t('diagnostics.explainer')}</p>
        <button
          type="button"
          disabled={diagnosticsBusy}
          onClick={onDownloadDiagnostics}
          className={`mt-3 min-h-[44px] w-full rounded-lg border border-lattice-border px-4 text-sm font-medium text-slate-200 transition hover:bg-neon-cyan/10 disabled:opacity-50 sm:w-auto ${FOCUS_RING}`}
        >
          {diagnosticsBusy ? t('diagnostics.downloading') : t('diagnostics.download')}
        </button>
      </div>
    </section>
  );
}
