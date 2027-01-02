// server/lib/heartbeat-groups.js
//
// What each background job is for, so they can be switched on a group at a time.
// STATE.settings.heartbeatGroupsOff lists the groups that are off. Every registered job must be
// listed here (tests/job-clocks-boot.test.js boots the server and checks). A job that is not
// listed runs only when no group is off.

/** Switch-on order: the safest and most useful first. */
export const HEARTBEAT_GROUPS = {
  feeds: { label: "News and live data", jobs: `
    news-feed-warm news-compose-cycle realtime-feeds feed-manager-poll podcast-feed-refresh` },
  people: { label: "Reminders, scheduled posts and messages, alerts", jobs: `
    calendar-reminders event-reminder-sweep productivity-reminder-sweep message-scheduled-sweep scheduled-posts
    announcement-broadcaster coin-alert-sweep forecast-alert-sweep insurance-reminders envelope-days commission-nudges
    byo-budget-alert-cycle initiative-cycle project-continuation-cycle agent-trigger-runner ingest-drain-cycle
    federation-outbox-pump debug-uptime-monitors lfg-expiry-sweep presence-stale-sweep plan-horizon-cycle` },
  upkeep: { label: "Clean-up, pruning and health checks", jobs: `
    privacy-retention-sweep draft-gc-cycle trace-fabric-prune ingest-quality-prune compression-audit-prune
    player-signs-cleanup foundry-preview-cleanup world-markers-cleanup corpse-cleanup eco-expiry-sweep
    effects-decay-cycle hook-decay-sweep metrics-decay refusal-field-sweep faction-rep-cache-refresh
    dtu-lens-routing-sweep economy-anomaly-cycle usb-lease-renewal repair-cycle` },
  world: { label: "Concordia, the living world", jobs: `
    embodied-dream-cycle world-health-monitor world-kernel social-npc-bridge npc-knowledge-bridge fauna-spawner district-snapshot creature-flock-cycle affect-trace-cycle
    world-migration-cycle signal-propagation-cycle water-flow-cycle movement-recruitment-cycle chronicle-weave
    vacancy-recruit-cycle governance-cycle mount-care-cycle disease-tick-cycle plague-watch brawl-queue-cycle
    faction-strategy-cycle forward-sim-cycle npc-skill-evolve-cycle personal-beat-scheduler npc-routine-cycle
    consequence-apply-cycle npc-building-affinity-cycle npc-scheme-cycle scheme-overhear-cycle
    world-zone-hazard-cycle horror-dread-cycle npc-travel-cycle npc-vs-npc-combat npc-ambition-cycle
    mount-behavior-cycle capture-cycle tessera-parity kingdom-decree-cycle npc-perception-snapshot
    procgen-settlement-cycle npc-economy-cycle lattice-quest-cycle ecology-quest-cycle war-skirmish-cycle
    season-cycle district-governance-cycle goddess-broadcast-cycle viability-cycle realm-control-cycle
    kingdom-legitimacy-cycle nemesis-cycle ambient-chat-sweep festival-trigger-cycle factory-cycle farm-growth-cycle
    world-boss-cycle procedural-npc-spawner world-population-cycle combat-recovery-cycle npc-conversation-initiator
    sovereign-manifestation-cycle aerial-traffic-cycle gathering-broadcast-cycle environment-sensor environment-sense
    aging-cycle council-session-cycle underwater-threat-cycle cross-world-scheme-cycle population-migration-cycle` },
  thinking: { label: "AI research, dreams, agents and self-repair", jobs: `
    overnight-research lattice-drift-scan lattice-breakthrough-pass lattice-federation-poll
    constellation-observe-cycle culture-drift-pass forgetting-health-check predict-research-cycle
    mission-runtime-cycle pce-improvement-cycle repo-graph-cycle reflex-architectural-drift reflex-scaling-pressure
    reflex-dependency-entropy reflex-unsafe-expansion code-substrate-refresh detectors-sweep hypothesis-cycle
    cognitive-fingerprint-cycle literary-resonance-cycle literary-license-audit-cycle verify-gate-cycle
    brain-daily-refresh brain-outcome-resolver affect-tick qualia-persist agent-marathon-cycle agent-drift-watch
    fedmesh-sync-cycle corpus-ingest-cycle dtu-quality-backfill solver-research-cycle use-lens-cycle
    art-cycle music-cycle understanding-evolve` },
  money: { label: "Anything that moves coins or sparks", jobs: `
    wallet-schedule-sweep real-estate-rent-collection auction-settler mail-expiry-sweep maintenance-rollover-cycle
    pay-cycle career-cycle ration-floor-cycle land-claims-cycle civic-bond-cycle usb-lease-cycle mercy-fund
    npc-marketplace-cycle cross-world-economy-cycle daily-money-check` },
  // dtu-bridge-pump copies every DTU into two more tables, ready for a second database that isn't there yet.
  parked: { label: "Not useful yet", jobs: `
    dtu-bridge-pump` },
};

/** Never switched on by surprise: "all" leaves out parked, and coming back from a pause leaves out both. */
export const HEARTBEAT_GROUPS_HELD_BACK = ["money", "parked"];

export const HEARTBEAT_GROUP_NAMES = Object.keys(HEARTBEAT_GROUPS);

const GROUP_OF = new Map();
for (const [group, { jobs }] of Object.entries(HEARTBEAT_GROUPS)) {
  for (const id of jobs.trim().split(/\s+/)) GROUP_OF.set(id, group);
}

export function heartbeatGroupOf(id) { return GROUP_OF.get(id) || null; }

/** The groups that are off right now. Unknown names are ignored. */
export function heartbeatGroupsOff(settings) {
  const off = settings?.heartbeatGroupsOff;
  return new Set(Array.isArray(off) ? off.filter((g) => HEARTBEAT_GROUPS[g]) : []);
}

/** May work of this group run? The master switch is separate. */
export function heartbeatGroupOn(settings, group) { return !heartbeatGroupsOff(settings).has(group); }

/** Is this job held back because its group is off? */
export function heartbeatJobHeld(id, off) {
  if (!off.size) return false;
  const group = heartbeatGroupOf(id);
  return group ? off.has(group) : true;
}
