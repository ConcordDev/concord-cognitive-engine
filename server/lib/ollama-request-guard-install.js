// server/lib/ollama-request-guard-install.js
//
// Side-effect import for worker threads / child processes. A worker has its
// own globalThis, so the guard server.js installs never sees a worker's
// fetch — workers/cognitive-worker.js called the subconscious model with no
// num_ctx at all, and Ollama picked its own window, reloading the model every
// 30 s (see lib/ollama-request-guard.js). Import this FIRST in any entry that
// can reach a brain.
import { BRAIN_CONFIG } from "./brain-config.js";
import { workerData } from "node:worker_threads";
import { installOllamaRequestGuard } from "./ollama-request-guard.js";
import { configureAiAllowance } from "./ai-allowance.js";
import { installAirgapFetchGuard } from "./airgap.js";

// Air-gap (census): worker threads/processes have their own fetch —
// install the zero-egress guard here too, so a worker can only reach
// local/internal endpoints (the local Ollama) under CONCORD_AIRGAP=1.
try { installAirgapFetchGuard(); } catch { /* never block a worker on this */ }

try { installOllamaRequestGuard(BRAIN_CONFIG); } catch { /* never block a worker on this */ }
// Model calls made in this thread draw on the same daily allowance (lib/ai-allowance.js).
configureAiAllowance({ dbPath: workerData?.dbPath || process.env.CONCORD_ALLOWANCE_DB || process.env.DB_PATH || null });
