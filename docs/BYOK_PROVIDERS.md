# Bring your own key: providers, safety rules, browser-direct design

This covers how a user's own model key is saved, checked and routed. The behaviour is pinned by `server/tests/byok-any-provider.test.js`.

## Providers (server-side, built)

| Provider id | Endpoint | Key | Notes |
|---|---|---|---|
| `openai` | `api.openai.com/v1/chat/completions` | Bearer | |
| `anthropic` | `api.anthropic.com/v1/messages` | `x-api-key` | |
| `google` | Gemini `generateContent` | `x-goog-api-key` header (after #2767) | |
| `xai` | `api.x.ai/v1/chat/completions` | Bearer | |
| `mistral` | `api.mistral.ai/v1/chat/completions` | Bearer | |
| `groq` | `api.groq.com/openai/v1/chat/completions` | Bearer | |
| `openrouter` | `openrouter.ai/api/v1/chat/completions` | Bearer | |
| `together` | `api.together.xyz/v1/chat/completions` | Bearer | |
| `deepseek` | `api.deepseek.com/chat/completions` | Bearer | |
| `cohere` | `api.cohere.ai/compatibility/v1/chat/completions` | Bearer | Cohere's OpenAI-compatible API |
| `azure_openai` | `<resource>/openai/v1/chat/completions` | `api-key` | Base URL must be an Azure host. The model is your deployment name. |
| `custom_openai` | `<base URL>/chat/completions` | Bearer | Any OpenAI-compatible server. |
| `local_openai` | `<base URL>/chat/completions` | optional | Your own Ollama or LM Studio server, **reachable on the public internet over https**. |

The request shapes follow each provider's published API. None of these providers was called with a real key from this repository's tests, which use a network stub. Before telling users a provider "works", test it once with a real key.

## Rules

- **Checked before saving.** One small real completion runs with the exact key, model and endpoint being saved. If it fails, nothing is stored and the slot keeps its old key. The error returned is only `<provider>_<status>`, never the provider's response body, which can echo the key.
- **A key only goes where it was saved for.** Changing the provider or the base URL needs the key pasted again. Changing only the model keeps the key.
- **Rotate and delete.**
  - `byo_keys.rotate` replaces the key. The new key is checked first; if it fails, the old key stays.
  - `byo_keys.remove` deletes the row.
- **Masked preview.** A saved key is never returned. The settings page shows the first four and last four characters, and `•••` for a short key.
- **Per user, per slot.** Each brain slot (conscious, subconscious, utility, repair, vision) has its own provider, key and endpoint.
  - Keys are encrypted under a per-user derived key, so a row's ciphertext can't be opened as another user, even if it is copied into that user's row.
  - Routing only ever reads the caller's own rows.
- **Failure fallback.** If a user's key fails (rejected, revoked, provider down, or unreadable after a master-key change), the call falls back **only** to Concord's free conscious brain, which has the daily cap. It never falls back to the operator-paid platform providers or the shared free-cloud quota. The result carries `byoFallback: { provider, error }` so the UI can say the key failed.
- **SSRF guard on base URLs** (`azure_openai`, `custom_openai`, `local_openai`), checked when the key is saved and again on every call:
  - https only;
  - no username, password, query or fragment in the URL;
  - every DNS answer must be a public address. Loopback, private ranges, link-local, CGNAT, cloud metadata and IPv6 local are refused;
  - the connection is pinned to the checked address;
  - redirects are re-checked and credentials never cross origins (`lib/ssrf-guard.js`).

## Browser-direct design (not built)

A model server on the user's own machine or LAN (Ollama on `localhost:11434`, LM Studio on `localhost:1234`) can't be reached from Concord's server, and the SSRF guard is there to make sure it never is. The only way to use one is to call it **from the user's browser**.

**Design.** A per-slot setting `mode: "browser"`:
- The key stays in the browser (in memory, or in IndexedDB encrypted with a non-extractable WebCrypto key) and is never sent to Concord.
- The page calls the provider directly and sends Concord only the resulting text, marked as client-produced.
- Server-side features that need the brain without the user present (citizens, heartbeats, background jobs) can't use a browser-only slot. They use the free brain as usual.

**CORS: what each provider needs.**

| Provider | Browser-direct status | What it needs |
|---|---|---|
| Anthropic | **Preflight checked 2026-12-03** (`Access-Control-Allow-Origin: *`) | The request must send `anthropic-dangerous-direct-browser-access: true`. |
| Ollama (local) | Not verified here | Start Ollama with `OLLAMA_ORIGINS=<Concord origin>`. |
| LM Studio (local) | Not verified here | Turn on CORS in LM Studio's server settings. |
| Others | Not verified | Do not offer browser-direct for a provider until a real preflight **and** a real call have been checked from a browser. |

The provider catalog (`byo_keys.available_providers`) carries `browserDirect: "preflight_ok" | "not_verified"` for each provider, so the UI can refuse to promise it.

**Mixed content.** An https page can't call plain `http://localhost` in every browser. Chrome and Firefox treat `localhost` as potentially trustworthy; Safari's behaviour should be checked before relying on it.
