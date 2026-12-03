// Builds the byo_keys.set input from the keys-page form, and words the
// server's refusals. Pure, so it is tested without rendering the page.
import { apiKeyError } from '@/lib/form-guards';

export interface ProviderFlags {
  id: string;
  name?: string;
  needsBaseUrl?: boolean;
  needsModel?: boolean;
  keyOptional?: boolean;
}

export interface SaveForm {
  provider: string;
  modelId: string;
  apiKey: string;
  baseUrl: string;
}

export interface ExistingRow {
  provider: string;
  base_url?: string | null;
}

const DEFAULT_PATH = new Set(['concord_default', 'ollama']);

/** Either the macro input, or a message to show inline. */
export function buildSaveRequest(
  slot: string,
  form: SaveForm,
  provider: ProviderFlags | undefined,
  existing: ExistingRow | undefined,
): { ok: true; input: Record<string, unknown> } | { ok: false, error: string } {
  if (DEFAULT_PATH.has(form.provider)) {
    return { ok: true, input: { slot, provider: form.provider, modelId: null, apiKey: null } };
  }
  const baseUrl = form.baseUrl.trim();
  if (provider?.needsBaseUrl) {
    if (!baseUrl) return { ok: false, error: 'Enter the endpoint URL (https://…).' };
    if (!/^https:\/\//i.test(baseUrl)) return { ok: false, error: 'The endpoint URL must start with https://.' };
  }
  const modelId = form.modelId.trim();
  if (provider?.needsModel && !modelId) {
    return { ok: false, error: 'Enter the model or deployment name for this endpoint.' };
  }
  // A blank key is fine when the provider needs none, or when only the model
  // changes on the same provider and endpoint (the server keeps the key).
  const sameDestination = !!existing
    && existing.provider === form.provider
    && (!provider?.needsBaseUrl || (existing.base_url || '') === baseUrl.replace(/\/+$/, ''));
  const keyProblem = apiKeyError(form.apiKey, { allowBlank: !!provider?.keyOptional || sameDestination });
  if (keyProblem) return { ok: false, error: keyProblem };
  const apiKey = form.apiKey.trim();
  return {
    ok: true,
    input: {
      slot,
      provider: form.provider,
      modelId: modelId || null,
      apiKey: apiKey || null,
      ...(provider?.needsBaseUrl ? { baseUrl } : {}),
    },
  };
}

const REASONS: Record<string, string> = {
  key_validation_failed: 'The provider did not accept this key, so it was not saved.',
  api_key_required: 'Paste the key again: a saved key is only sent to the provider and endpoint it was saved for.',
  model_required: 'Enter the model or deployment name for this endpoint.',
  base_url_required: 'Enter the endpoint URL (https://…).',
  base_url_must_be_https: 'The endpoint URL must start with https://.',
  base_url_has_credentials: 'Remove the username or password from the endpoint URL.',
  base_url_has_query: 'Remove the ?query or #fragment from the endpoint URL.',
  base_url_not_azure: 'Azure OpenAI needs your resource URL, e.g. https://<resource>.openai.azure.com.',
  base_url_blocked: 'That endpoint is not reachable from Concord: it must be a public https address (not localhost or a private network).',
  base_url_invalid: 'That endpoint URL is not valid.',
  missing_or_short_api_key: 'API key must be at least 8 characters.',
  encryption_failed: 'The server cannot store keys right now. Nothing was saved.',
};

/** Words for a failed byo_keys.set result. */
export function saveFailureMessage(r: { reason?: string; error?: string } | null | undefined): string {
  const words = r?.reason ? REASONS[r.reason] : undefined;
  if (words) return r?.reason === 'key_validation_failed' && r.error ? `${words} (${r.error.replace(/_/g, ' ')})` : words;
  return `Save failed: ${String(r?.error || r?.reason || 'unknown').replace(/_/g, ' ')}`;
}
