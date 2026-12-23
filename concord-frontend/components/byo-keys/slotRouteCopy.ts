/**
 * Honest copy for the five brain slots and the High Power confirm.
 *
 * Where the shared brains run depends on the deployment, so this copy never
 * names a machine or promises that messages stay on one. Model names come from
 * `/api/brain/status` — this module never invents one.
 */

export const HIGH_POWER_OUTSIDE_PROVIDERS = ['Google Gemini', 'Mistral', 'Groq'] as const;

export const SLOT_LABELS: Record<string, string> = {
  conscious: 'Conscious',
  subconscious: 'Subconscious',
  utility: 'Utility',
  repair: 'Repair',
  vision: 'Vision',
};

export interface PodBrain {
  model?: string | null;
  role?: string | null;
  enabled?: boolean;
}

export function brainRecordForSlot(
  brains: Record<string, PodBrain> | null | undefined,
  slot: string,
): PodBrain | undefined {
  if (!brains) return undefined;
  if (slot === 'vision') return brains.vision || brains.multimodal;
  return brains[slot];
}

export function slotRouteCopy(slot: string, brain: PodBrain | undefined, statusLoaded: boolean): string {
  const name = SLOT_LABELS[slot] || slot;
  if (!statusLoaded) return `Concord's shared AI · ${name} brain`;
  const model = typeof brain?.model === 'string' ? brain.model.trim() : '';
  if (!model) {
    return `Concord's shared AI · ${name} brain. It did not report a model name.`;
  }
  return `Concord's shared AI · ${name} · ${model}`;
}

export function highPowerConfirmCopy(): string {
  const [gemini, mistral, groq] = HIGH_POWER_OUTSIDE_PROVIDERS;
  return `High Power sends what you type to ${gemini}, ${mistral}, and ${groq}. ${gemini} and ${mistral} may use those messages to train their models. ${groq} does not.`;
}
