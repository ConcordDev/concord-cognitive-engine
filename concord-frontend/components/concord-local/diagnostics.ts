/**
 * Concord Local diagnostics export — telemetry-free, local-only.
 *
 * The user clicks, a JSON file downloads, nothing is sent anywhere.
 * The shape is an allowlist built field-by-field (never a spread of
 * panel/device state), so a new field on a grant/device/activity entry
 * cannot leak into the export by accident:
 *
 * - versions: diagnostics + receipt schema ids, daemon version per
 *   device (server-reported), browser capability facts. The web app's
 *   build version is not exposed to this panel, so it says so instead
 *   of inventing one.
 * - grants: workspace NAME + mode (+ source/counts) only. No ids, no
 *   paths (the browser grant API never exposes a path; device root
 *   paths are deliberately dropped here even when the server sent one).
 * - devices: name, platform, status, paused/revoked/root flags,
 *   last-seen, grant names/modes/exec. No device id, no token material
 *   (the panel never holds any), no pairing codes.
 * - activity: kind + timestamp only. The human detail line can contain
 *   file paths, so it is redacted wholesale, not pattern-scrubbed —
 *   scrubbing is how the one path shape you forgot leaks.
 * - core receipt lines: count only, same reason.
 */

import {
  deviceStatus,
  type ActivityEntry,
  type ImportedWorkspaceInfo,
  type LocalDevice,
  type StoredGrantInfo,
  type Tier1Capability,
  type WorkspaceGrant,
} from './model';

export const DIAGNOSTICS_SCHEMA = 'concord-local-diagnostics/1' as const;

/** Receipt schema ids this build speaks (mirrors lib/local-fs + daemon). */
export const RECEIPT_SCHEMAS = {
  tier1Client: 'concord-local-tier1-receipt/1',
  tier2Device: 'concord-local-tier2-receipt/1',
} as const;

export interface DiagnosticsInput {
  /** Epoch ms; injected so tests are deterministic. */
  now: number;
  capability: Tier1Capability | null;
  secureContext: boolean;
  userAgent: string;
  language: string;
  grants: WorkspaceGrant[];
  storedGrants: StoredGrantInfo[];
  imported: ImportedWorkspaceInfo[];
  /** null = device list could not be loaded; exported as unavailable, not empty. */
  devices: LocalDevice[] | null;
  activity: ActivityEntry[];
  coreActivityCount: number;
  pendingDiffCount: number;
  institutionPolicyActive: boolean;
}

export interface ConcordLocalDiagnostics {
  schema: typeof DIAGNOSTICS_SCHEMA;
  generatedAt: string;
  note: string;
  versions: {
    diagnostics: typeof DIAGNOSTICS_SCHEMA;
    receiptSchemas: typeof RECEIPT_SCHEMAS;
    webApp: string;
  };
  browser: {
    userAgent: string;
    language: string;
    secureContext: boolean;
    folderGrantSupported: boolean | null;
    capabilityReason: string | null;
    phoneLike: boolean | null;
  };
  institutionPolicyActive: boolean;
  grants: { name: string; mode: string; source: string }[];
  rememberedGrants: { name: string; mode: string; state: 'awaiting-reconnect' }[];
  importedCopies: {
    name: string;
    fileCount: number;
    changedFileCount: number;
    skippedTotal: number;
    truncated: boolean;
    persistence: string;
  }[];
  devices:
    | { state: 'unavailable' }
    | {
        state: 'loaded';
        list: {
          name: string;
          platform: string;
          version: string | null;
          status: string;
          paused: boolean;
          revoked: boolean;
          rootChanged: boolean;
          rootPolicyDenied: boolean;
          lastSeen: string | null;
          grants: { name: string; mode: string; exec: boolean }[];
        }[];
      };
  pendingDiffCount: number;
  activity: { ts: string; kind: string }[];
  coreReceiptLineCount: number;
}

/** Recent-activity cap in the export (the panel itself keeps 200). */
export const MAX_DIAGNOSTIC_ACTIVITY = 50;

export function buildDiagnostics(input: DiagnosticsInput): ConcordLocalDiagnostics {
  return {
    schema: DIAGNOSTICS_SCHEMA,
    generatedAt: new Date(input.now).toISOString(),
    note:
      'Generated locally in the browser; sent nowhere. Contains workspace/device names, ' +
      'grant modes and status only — no file contents, tokens, pairing codes, or file paths. ' +
      'Activity details are redacted to kind + time.',
    versions: {
      diagnostics: DIAGNOSTICS_SCHEMA,
      receiptSchemas: RECEIPT_SCHEMAS,
      webApp: 'unknown (build version is not exposed to this panel)',
    },
    browser: {
      userAgent: input.userAgent,
      language: input.language,
      secureContext: input.secureContext,
      folderGrantSupported: input.capability ? input.capability.supported : null,
      capabilityReason: input.capability ? input.capability.reason : null,
      phoneLike: input.capability ? input.capability.phoneLike : null,
    },
    institutionPolicyActive: input.institutionPolicyActive,
    grants: input.grants.map((g) => ({ name: g.name, mode: g.mode, source: g.source })),
    rememberedGrants: input.storedGrants.map((g) => ({
      name: g.name,
      mode: g.mode,
      state: 'awaiting-reconnect' as const,
    })),
    importedCopies: input.imported.map((w) => ({
      name: w.name,
      fileCount: w.fileCount,
      changedFileCount: w.changedFiles.length,
      skippedTotal: w.skippedTotal,
      truncated: w.truncated,
      persistence: w.persistence,
    })),
    devices:
      input.devices === null
        ? { state: 'unavailable' }
        : {
            state: 'loaded',
            list: input.devices.map((d) => ({
              name: d.name,
              platform: d.platform,
              version: d.version,
              status: deviceStatus(d, input.now),
              paused: d.paused,
              revoked: d.revoked,
              rootChanged: d.rootChanged,
              rootPolicyDenied: d.rootPolicyDenied,
              lastSeen: d.lastSeen === null ? null : new Date(d.lastSeen).toISOString(),
              grants: d.grants.map((g) => ({ name: g.name, mode: g.mode, exec: g.exec })),
            })),
          },
    pendingDiffCount: input.pendingDiffCount,
    activity: input.activity
      .slice(0, MAX_DIAGNOSTIC_ACTIVITY)
      .map((entry) => ({ ts: new Date(entry.ts).toISOString(), kind: entry.kind })),
    coreReceiptLineCount: input.coreActivityCount,
  };
}

/** `concord-local-diagnostics-2026-12-21T....json`, filesystem-safe. */
export function diagnosticsFilename(now: number): string {
  const stamp = new Date(now).toISOString().replace(/[:.]/g, '-');
  return `concord-local-diagnostics-${stamp}.json`;
}
