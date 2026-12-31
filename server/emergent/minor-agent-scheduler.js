// server/emergent/minor-agent-scheduler.js
// Schedules per-emergent minor agents. Each agent ticks independently.
// One tick at a time per agent (mutex inside EmergentMinorAgent).
// Scheduler failures are isolated — one agent failing doesn't stop others.

import { EmergentMinorAgent, flushLastActive } from "./minor-agent.js";
import { trackFeedJob } from "./feed.js";
import { backgroundAiOpen } from "../lib/background-ai.js";
import { heartbeatGroupOn } from "../lib/heartbeat-groups.js";

export class MinorAgentScheduler {
  /**
   * @param {object} db - better-sqlite3
   * @param {Function} [realtimeEmit]
   * @param {number} [tickIntervalMs]
   */
  constructor(db, realtimeEmit, tickIntervalMs) {
    this.db = db;
    this.realtimeEmit = realtimeEmit;
    // Default 60s tick was starving A40 / 14B. Allow env override
    // (CONCORD_MINOR_AGENT_TICK_MS) so the user can dial NPC cadence
    // down when running on smaller GPU capacity.
    this.tickIntervalMs = Number(process.env.CONCORD_MINOR_AGENT_TICK_MS) || (tickIntervalMs ?? 60000);
    this.agents = new Map(); // emergentId → EmergentMinorAgent
    this._timer = null;
    this._stopped = false;
    // Bumped 5 → 32 for 32GB / RTX PRO 4500 deployments. The previous
    // 5-concurrent default left agents queueing behind each other even
    // though the GPU and CPU cores were idle. Override via env if you
    // run on smaller hardware.
    this._maxConcurrent = Number(process.env.CONCORD_AGENT_TICK_CONCURRENT) || 32;
  }

  /**
   * Initialize agents for all emergents already in STATE.
   * @param {Map} emergentsMap - STATE.__emergent.emergents
   */
  async initialize(emergentsMap) {
    if (!emergentsMap) return;
    for (const [id, emergentObj] of emergentsMap) {
      await this.addEmergent(id, emergentObj).catch(err =>
        console.error(`[scheduler] init failed for ${id}:`, err?.message)
      );
    }
  }

  /** Register a new emergent with its own minor agent. */
  async addEmergent(emergentId, emergentStateObject = {}) {
    if (this.agents.has(emergentId)) return this.agents.get(emergentId);
    const agent = new EmergentMinorAgent(emergentId, this.db, this.realtimeEmit);
    await agent.initialize(emergentStateObject);
    this.agents.set(emergentId, agent);
    return agent;
  }

  /** Remove an emergent's minor agent (retirement). */
  removeEmergent(emergentId) {
    this.agents.delete(emergentId);
  }

  /** Tick all agents in batches to avoid GPU/CPU pile-up. */
  async tickAll() {
    // No demand (lib/background-ai.js): claim no tasks, write nothing.
    if (!backgroundAiOpen() || !heartbeatGroupOn(globalThis._concordSTATE?.settings, "thinking")) { this.flushLastActive(); return; }
    // One round at a time: a round with many citizens can take longer than the interval.
    if (this._ticking) return;
    this._ticking = true;
    try { await this._tickRound(); } finally { this._ticking = false; }
  }

  async _tickRound() {
    const entries = [...this.agents.entries()];
    for (let i = 0; i < entries.length; i += this._maxConcurrent) {
      const batch = entries.slice(i, i + this._maxConcurrent);
      await Promise.allSettled(
        batch.map(([id, agent]) =>
          agent.tick().catch(err =>
            console.error(`[scheduler] agent ${id} tick threw:`, err?.message)
          )
        )
      );
    }
    this.flushLastActive();
  }

  /** One transaction for every agent's queued last_active_at (see minor-agent.js). */
  flushLastActive() {
    return flushLastActive(this.db, this.agents.values());
  }

  /** Start the periodic tick loop. Timer is unreferenced to allow process exit in tests. */
  start() {
    if (this._timer) return;
    this._stopped = false;
    this._timer = setInterval(() => {
      if (this._stopped) return;
      // trackFeedJob lets shutdown wait for this tick's emitFeedEvent
      // before the database handle is closed.
      trackFeedJob(this.tickAll()).catch((err) =>
        console.error("[scheduler] tickAll threw:", err?.message)
      );
    }, this.tickIntervalMs);
    this._timer.unref?.();
  }

  stop() {
    this._stopped = true;
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
    this.flushLastActive(); // best-effort: don't lose the last tick's timestamps
  }

  /** Number of active agents. */
  get size() { return this.agents.size; }

  /** Get agent by emergent ID. */
  getAgent(emergentId) { return this.agents.get(emergentId) || null; }
}

// Singleton — created once at server startup and imported by server.js
export const minorAgentScheduler = new MinorAgentScheduler(null, null);
