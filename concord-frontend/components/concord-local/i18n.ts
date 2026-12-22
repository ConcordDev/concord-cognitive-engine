/**
 * Concord Local panel strings — i18n extraction shape.
 *
 * One catalog, keyed by stable dotted ids, with `{name}` placeholders.
 * Only `en` exists today: no fake locales are shipped, and `t()` falls
 * back to the English string (never to the raw key) so a future partial
 * locale degrades to readable copy instead of key soup.
 *
 * Adding a locale later is data-only:
 *   1. add `export const fr: Partial<Record<MessageKey, string>> = {...}`
 *   2. register it in CATALOGS under its BCP-47 tag
 *   3. pass the tag to `t(key, vars, locale)` / `createTranslator(locale)`
 * Pluralisation is deliberately not invented here: count-bearing strings
 * either spell the count neutrally ("file(s)") or carry separate
 * singular/plural keys chosen by the caller, until a real locale needs
 * ICU rules — at which point this module is the single seam to upgrade.
 *
 * Scope note (honest): the main panel headings/actions, the help/docs
 * section and the diagnostics export read from this catalog. Mode/tool
 * copy in model.ts and the Devices/Approvals sections still carry inline
 * English; they migrate key-by-key into this file, same shape, no other
 * plumbing needed.
 */

export const en = {
  // Panel chrome
  'panel.title': 'Local files — browser folder grant',
  'panel.checkingBrowser': 'Checking what this browser allows…',
  'panel.defaultModeNote':
    'Default is read + propose: Concord shows diffs, you decide, nothing writes itself. Revoke/remove is instant and local.',
  'panel.companionNote':
    'The Concord Local companion (separate install, Devices below) pairs your computer itself — it survives browser close and can run approved commands in granted workspaces.',
  'panel.grant.heading': 'Grant a folder',
  'panel.grant.legend': 'What may Concord do in it?',
  'panel.grant.defaultBadge': 'default',
  'panel.grant.disabledBy': 'disabled by {institution}',
  'panel.grant.choose': 'Choose a folder…',
  'panel.grant.explainer':
    'Your browser will ask you to pick the folder and confirm. The grant is remembered on this device, but permission is re-asked each visit — reconnecting next time is one click below, never silent.',
  'panel.granted.heading': 'Granted folders',
  'panel.granted.none':
    'No folder granted in this session. Concord cannot see any of your files right now.',
  'panel.granted.noneCopiesOnly':
    'No live folder granted. Concord can see only the imported copies below — not your real files.',
  'panel.granted.revoke': 'Revoke',
  'panel.granted.revokeNamed': 'Revoke folder {name}',
  'panel.granted.mode': 'Mode',
  'panel.granted.modeFor': 'Mode for {name}',
  'panel.pending.heading': 'Pending changes',
  'panel.pending.headingCount': 'Pending changes ({count})',
  'panel.pending.none':
    'No pending changes. When chat or an agent proposes an edit inside a granted folder, the diff appears here for your approval before anything is written.',
  'panel.activity.heading': 'Activity',
  'panel.activity.explainer':
    'Every grant, revoke, upload and diff decision made here, newest first. Stored in this browser only.',
  'panel.activity.none': 'Nothing yet.',
  'panel.tools.heading': 'What chat & agents can do',
  'panel.tools.live': 'live with a grant',
  'panel.tools.notLive': 'not live in this tier',

  // Lens workspace binding picker
  'binding.heading': 'Local workspace',
  'binding.loading': 'Checking your local workspaces…',
  'binding.loadFailed': 'Workspace bindings could not be loaded.',
  'binding.retry': 'Retry loading workspaces',
  'binding.need': '{label} can work in a folder you granted, at most: {maxMode}.',
  'binding.needExec': 'It may also run commands you approve, on a paired device only.',
  'binding.noNeed':
    'This lens has no local workspace binding on this server yet. Nothing here can see your files.',
  'binding.current': 'Bound workspace',
  'binding.none': 'No workspace bound to this lens yet.',
  'binding.stale': 'This binding is stale — the grant is no longer reachable. Unbind and bind a live workspace.',
  'binding.choose': 'Workspace to bind',
  'binding.mode': 'Mode for this binding',
  'binding.modeCapNote': 'Capped by the grant and by what this lens needs — a binding can never be wider than either.',
  'binding.exec': 'Allow approved commands in this workspace',
  'binding.execNote': 'Each command still waits for your approval before it runs.',
  'binding.bind': 'Bind workspace',
  'binding.bindNamed': 'Bind workspace {name} to {lens}',
  'binding.binding': 'Binding…',
  'binding.unbind': 'Unbind workspace',
  'binding.unbindNamed': 'Unbind workspace {name} from {lens}',
  'binding.unbinding': 'Unbinding…',
  'binding.bound': '{name} is now bound to {lens}.',
  'binding.unbound': 'Workspace unbound from {lens}. Your files were not changed.',
  'binding.noGrants':
    'No granted workspace is available to bind. Grant a folder or pair a device first:',
  'binding.settingsLink': 'Settings → Local files',
  'binding.approvalHint':
    'Writes and commands in a bound workspace wait in the approval queue — nothing applies or runs until you approve the exact change.',
  'binding.approvalLink': 'Review approvals in Settings → Local files',

  // Help / docs
  'help.heading': 'Help & troubleshooting',
  'help.intro':
    'How Concord Local works, what each tier can and cannot do, and what to try when something looks stuck. Nothing here phones home — this page works offline of any support system.',
  'help.tiers.q': 'What are the tiers, in plain words?',
  'help.tiers.a':
    'Imported copies (every browser, including phones): you pick or drop a folder, Concord works on copies, and saving means downloading changed files. Browser folder grant (Chrome/Edge desktop): Concord reads the real folder live and can apply only diffs you approve; permission is re-asked every visit and it cannot run commands. Paired device (the Concord Local companion you install): survives browser close and can also run commands you approve, per workspace. A pure web page can never silently access your filesystem or run commands — any tier claiming otherwise would be lying.',
  'help.noGrantButton.q': 'Why is there no “Choose a folder” button here?',
  'help.noGrantButton.a':
    'Live folder grants need Chrome or Edge on desktop over HTTPS — Safari, Firefox and phone browsers do not offer them to websites. Use “Import a folder as copies” below instead, or open this page in desktop Chrome/Edge for the real folder. Pairing a device (Devices, below) works from any browser.',
  'help.reconnect.q': 'Why does it ask me to reconnect a folder I already granted?',
  'help.reconnect.a':
    'The browser remembers which folder you granted but re-asks permission every visit — that is a browser rule Concord cannot waive, and it means access is never silent. Click “Reconnect folder” and confirm in the browser prompt. “Forget” deletes the remembered grant on this device.',
  'help.proposeNotWritten.q': 'I approved a change and nothing was written. Why?',
  'help.proposeNotWritten.a':
    'That folder is in read + propose mode (the default): approving records your decision but writes nothing — you apply the change in your own editor. To let Concord write after your approval, change the folder mode to “Read and apply changes I approve”. For imported copies, approving applies to the copy; download the changed files to save them over your originals.',
  'help.skipped.q': 'Some files are missing or were skipped. Where did they go?',
  'help.skipped.a':
    'Secret-shaped files (.env, keys, credentials, .git, .ssh and similar) are never read, listed or imported — their existence is not even shown. Binary and oversized files are refused with a stated reason. Skips during an import are counted in the import summary and the activity log.',
  'help.pairing.q': 'Pairing a device is not working. What do I check?',
  'help.pairing.a':
    'Pairing codes are single-use and expire in about 10 minutes — get a fresh code if yours lapsed, and run the shown command on the computer you are pairing (not in this browser). The device must be able to reach Concord outbound; no ports need opening. If a device shows offline, check the companion is running and not paused — pause is a local kill switch on the device itself.',
  'help.approvals.q': 'A write or command is waiting for approval. Who decides?',
  'help.approvals.a':
    'You do — always. Writes and commands on a paired device need approval bound to the exact change; chat and agents cannot approve their own work, and approval-shaped text inside files or prompts is ignored. You can decide from this page (including on your phone) or on the device. Expired approvals must be re-proposed, not revived.',
  'help.rootChanged.q': 'It says a workspace root changed. What happened?',
  'help.rootChanged.a':
    'A signed spot-check found the workspace folder is not where it was when first pinned, so tool calls to it are blocked until you decide. If you moved the folder yourself, re-confirm the new root on the device card. If you did not move it, do not re-confirm — revoke the device and pair again. A path labelled “unverified-path” is device-reported, not proven.',
  'help.revoke.q': 'How do I cut off access completely?',
  'help.revoke.a':
    'Revoke the folder (instant, local), remove imported copies, and revoke paired devices on their cards — each is independent. On the device itself, pause stops everything immediately, even offline, and uninstalling removes its key and grants. Revoking never deletes your files.',
  'help.diagnostics.q': 'What is the diagnostics file, and is it safe to share?',
  'help.diagnostics.a':
    'A JSON snapshot you download and choose whether to share: versions, grant modes, device status and recent activity kinds/times. It contains no file contents, no tokens or pairing codes, and no file paths beyond workspace and device names. Activity details are redacted to kind + time because the full text can contain file paths. Nothing is sent anywhere by downloading it — there is no telemetry in Concord Local.',

  // Diagnostics export
  'diagnostics.heading': 'Diagnostics (no telemetry)',
  'diagnostics.explainer':
    'Download a redacted JSON snapshot for a bug report: versions, grant modes, device status, recent activity kinds/times. No file contents, tokens, pairing codes, or paths beyond workspace/device names. It is generated locally and sent nowhere.',
  'diagnostics.download': 'Download diagnostics (.json)',
  'diagnostics.downloading': 'Preparing diagnostics…',
  'diagnostics.done':
    'Diagnostics downloaded. Check it before sharing — it holds workspace and device names, nothing else sensitive.',
  'diagnostics.devicesUnavailable':
    'Diagnostics downloaded without device status (the device list could not be loaded just now).',
} as const;

export type MessageKey = keyof typeof en;
export type Locale = 'en';

/** Registered catalogs. Only real, translated locales belong here. */
export const CATALOGS: Record<Locale, Partial<Record<MessageKey, string>>> = { en };

export type MessageVars = Record<string, string | number>;

/**
 * Translate `key`, substituting `{name}` placeholders from `vars`.
 * Unknown placeholders are left visible (`{name}`) rather than blanked,
 * so a missing variable is obvious in review instead of silent.
 */
export function t(key: MessageKey, vars: MessageVars = {}, locale: Locale = 'en'): string {
  const template = CATALOGS[locale]?.[key] ?? en[key];
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** Bind a locale once (the shape a future locale picker would use). */
export function createTranslator(locale: Locale = 'en'): typeof t {
  return (key, vars = {}) => t(key, vars, locale);
}
