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
  "world-people": { label: "Concordia: the characters, what they remember and how they age", jobs: `
    consequence-apply-cycle npc-routine-cycle npc-building-affinity-cycle aging-cycle world-population-cycle
    procedural-npc-spawner vacancy-recruit-cycle combat-recovery-cycle npc-perception-snapshot
    npc-conversation-initiator npc-skill-evolve-cycle npc-ambition-cycle npc-knowledge-bridge social-npc-bridge
    affect-trace-cycle world-kernel world-health-monitor district-snapshot` },
  "world-nature": { label: "Concordia: animals, seasons, weather and sickness", jobs: `
    fauna-spawner creature-flock-cycle signal-propagation-cycle water-flow-cycle season-cycle ecology-quest-cycle
    farm-growth-cycle mount-care-cycle mount-behavior-cycle capture-cycle environment-sensor environment-sense
    world-zone-hazard-cycle disease-tick-cycle plague-watch underwater-threat-cycle viability-cycle aerial-traffic-cycle` },
  "world-play": { label: "Concordia: what goes on around the players", jobs: `
    brawl-queue-cycle personal-beat-scheduler gathering-broadcast-cycle ambient-chat-sweep festival-trigger-cycle
    world-boss-cycle factory-cycle movement-recruitment-cycle horror-dread-cycle chronicle-weave tessera-parity` },
  "world-realms": { label: "Concordia: factions, realms, schemes, wars and people who move away", jobs: `
    faction-strategy-cycle kingdom-decree-cycle kingdom-legitimacy-cycle realm-control-cycle governance-cycle
    district-governance-cycle council-session-cycle npc-scheme-cycle scheme-overhear-cycle cross-world-scheme-cycle
    npc-economy-cycle npc-travel-cycle world-migration-cycle population-migration-cycle procgen-settlement-cycle
    war-skirmish-cycle npc-vs-npc-combat nemesis-cycle` },
  "world-minds": { label: "Concordia: dreams, forecasts and quests the world makes up", jobs: `
    embodied-dream-cycle forward-sim-cycle lattice-quest-cycle goddess-broadcast-cycle sovereign-manifestation-cycle` },
  thinking: { label: "AI research, dreams, agents and self-repair", jobs: `
    overnight-research lattice-drift-scan lattice-breakthrough-pass lattice-federation-poll
    constellation-observe-cycle culture-drift-pass forgetting-health-check predict-research-cycle
    mission-runtime-cycle pce-improvement-cycle repo-graph-cycle reflex-architectural-drift reflex-scaling-pressure
    reflex-dependency-entropy reflex-unsafe-expansion code-substrate-refresh detectors-sweep hypothesis-cycle
    cognitive-fingerprint-cycle literary-resonance-cycle literary-license-audit-cycle verify-gate-cycle
    brain-daily-refresh brain-outcome-resolver affect-tick qualia-persist agent-marathon-cycle agent-drift-watch
    fedmesh-sync-cycle corpus-ingest-cycle dtu-quality-backfill solver-research-cycle use-lens-cycle
    art-cycle music-cycle` },
  money: { label: "Anything that moves coins or sparks", jobs: `
    wallet-schedule-sweep real-estate-rent-collection auction-settler mail-expiry-sweep maintenance-rollover-cycle
    pay-cycle career-cycle ration-floor-cycle land-claims-cycle civic-bond-cycle usb-lease-cycle mercy-fund
    npc-marketplace-cycle cross-world-economy-cycle` },
  // dtu-bridge-pump copies every DTU into two more tables, ready for a second database that isn't there yet.
  parked: { label: "Not useful yet", jobs: `
    dtu-bridge-pump` },
};

/**
 * "world" still means all of Concordia, so a setting saved before it was split, or an order that says so, keeps meaning
 * what it did. Turn them on in the order above, a day apart: each later one leans on the ones before it.
 */
export const HEARTBEAT_GROUP_SETS = { world: Object.keys(HEARTBEAT_GROUPS).filter((g) => g.startsWith("world-")) };
export const expandHeartbeatGroups = (names) => [...new Set(names.flatMap((g) => HEARTBEAT_GROUP_SETS[g] || [g]))];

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
  return new Set(Array.isArray(off) ? expandHeartbeatGroups(off).filter((g) => HEARTBEAT_GROUPS[g]) : []);
}

/** May work of this group run? The master switch is separate. */
export function heartbeatGroupOn(settings, group) { return !heartbeatGroupsOff(settings).has(group); }

/** Is this job held back because its group is off? */
export function heartbeatJobHeld(id, off) {
  if (!off.size) return false;
  const group = heartbeatGroupOf(id);
  return group ? off.has(group) : true;
}
