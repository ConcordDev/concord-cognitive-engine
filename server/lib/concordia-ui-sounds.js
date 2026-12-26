
// AU-P05 UI sounds. Cue routing over the AU-P04 mixer (ui bus,
// busGains/normalizeMixerSettings). Asset reality, audited: the
// only audio in Resources is Footsteps/*.ogg — there are NO UI
// clips in tree, so every UI cue resolves to a missing-honest
// entry with gain derivation ready for when assets land; no
// placeholder sound is claimed as real. Playback itself is
// proof-blocked-runner. Behind cf.audio.uiSounds (default OFF).
import { busGains, normalizeMixerSettings }
  from "./concordia-combat-audio-mixer.js";
const missing = "no-ui-audio-assets-in-tree-honest-missing";
export const UI_CUES = Object.freeze({
  "ui:click": { bus: "ui", asset: null, missing },
  "ui:hover": { bus: "ui", asset: null, missing },
  "ui:open": { bus: "ui", asset: null, missing },
  "ui:close": { bus: "ui", asset: null, missing },
  "ui:confirm": { bus: "ui", asset: null, missing },
  "ui:error": { bus: "ui", asset: null, missing },
  "ui:level-up": { bus: "ui", asset: null, missing },
  "ui:quest-complete": { bus: "ui", asset: null, missing } });
export function resolveUiCue(eventKind, { settings = {},
  flagOn = false } = {}) {
  const cue = UI_CUES[eventKind];
  if (!cue) return { ok: false, reason: "unknown-ui-cue", eventKind };
  const gains = busGains(normalizeMixerSettings(settings));
  return { ok: true, eventKind, bus: cue.bus, asset: cue.asset,
    missing: cue.missing, playable: cue.asset !== null && flagOn,
    gain: flagOn ? gains.ui : 0, // busGains ui is master-scaled (AU-P04)
    muted: gains.muted === true,
    reason: !flagOn ? "cf.audio.uiSounds-off"
      : cue.asset === null ? cue.missing : null,
    playbackProof: "proof-blocked-runner (audio playback)" };
}
export function uiCueInventory(availableAssets = []) {
  const have = new Set(availableAssets);
  const rows = Object.entries(UI_CUES).map(([eventKind, cue]) => ({
    eventKind, asset: cue.asset,
    present: cue.asset !== null && have.has(cue.asset),
    missing: cue.asset === null ? cue.missing : null }));
  return { rows, total: rows.length,
    present: rows.filter((r) => r.present).length,
    missingCount: rows.filter((r) => !r.present).length };
}
