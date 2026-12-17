'use client';

/**
 * useDepthBadge — read the manifest's dataTier for a lens.
 *
 * Phase 1 of the 10-dimension UX completeness sprint. Wires the
 * IntegrationRegistry (Phase 2) → manifest → in-header chip so a user
 * always knows whether they're looking at live data, free open data,
 * a high-fidelity simulation, or honest demo data.
 *
 * Returns { tier, label, tone } where tone is the colour family the
 * DepthBadge component renders.
 */

import { useMemo, useSyncExternalStore } from 'react';
import { getLensManifest } from '@/lib/lenses/manifest';
import type { DataTier } from '@/lib/lenses/manifest';

export interface DepthBadgeInfo {
  tier: DataTier;
  label: string;
  /** Short caption shown on hover. */
  caption: string;
  /** Tone family the DepthBadge maps to a colour. */
  tone: 'live' | 'free' | 'sim' | 'demo';
}

const TIER_INFO: Record<DataTier, DepthBadgeInfo> = {
  REAL_LIVE: {
    tier: 'REAL_LIVE',
    label: 'Live',
    caption: 'Real, polled live from an external source.',
    tone: 'live',
  },
  REAL_FREE: {
    tier: 'REAL_FREE',
    label: 'Real',
    caption: 'Real but static / open-access dataset.',
    tone: 'free',
  },
  REAL_WORKSPACE: {
    tier: 'REAL_WORKSPACE',
    label: 'Workspace',
    caption: 'Your own live records, saved in your workspace on Concord’s backend.',
    tone: 'live',
  },
  SIM_GRADE_A: {
    tier: 'SIM_GRADE_A',
    label: 'Simulated',
    caption: 'High-fidelity simulation grounded against a domain schema. Not real data.',
    tone: 'sim',
  },
  DEMO: {
    tier: 'DEMO',
    label: 'Demo',
    caption: 'Synthetic. This domain requires paywalled feeds we haven’t licensed yet.',
    tone: 'demo',
  },
};

/**
 * Game profile XP, quests, and achievements are the user's own activity.
 * The generic SIM_GRADE_A line ("Not real data") is false for those. The
 * chip names the two surfaces that actually are simulations.
 */
const LENS_DEPTH_OVERRIDE: Record<string, Pick<DepthBadgeInfo, 'label' | 'caption'>> = {
  /**
   * News (FIX-news-001): the headlines action polls the GDELT Project and
   * vetted RSS feeds, but arrival is variable — the action reports
   * fresh | stale | unavailable and the Situation Room shows that status
   * (including its degraded chip). REAL_LIVE's generic label ("Live") and
   * caption ("Real, polled live from an external source") assert that live
   * data is arriving even when the latest pull is stale or nothing is
   * cached yet. The chip names the sources and points at the room's own
   * freshness status instead of asserting arrival.
   */
  news: {
    label: 'External feed',
    caption: 'Headlines polled from the GDELT Project and vetted RSS feeds. Arrival varies — the room’s status shows whether the latest pull is fresh, stale, or unavailable.',
  },
  'event-timeline': {
    label: 'Live',
    // Event-Timeline reads the platform's OWN substrate event log
    // (server/domains/event-timeline.js over event_timeline_log) — real
    // events streamed as they occur, not an external feed, so REAL_LIVE's
    // generic "polled live from an external source" caption would
    // misdescribe the source. Declared REAL_LIVE in the registry under
    // both spellings; the manifest entry now carries the tier.
    caption: 'Live — the platform’s own substrate event log, streamed as events occur.',
  },
  /**
   * Expedition-Journal (S-EJ-1): the canon-world expeditions are simulated,
   * but SIM_GRADE_A's generic "Not real data" caption would misdescribe the
   * other two things on the page — the traveller's own server-kept progress
   * and journal, and the base-camp almanac's real sunrise-sunset data.
   */
  'expedition-journal': {
    label: 'Simulated',
    caption: 'Simulated canon-world expeditions. Your stage progress and journal entries are your own records, kept on the server; the base-camp almanac is real sunrise-sunset data.',
  },
  /**
   * Supply Chain's workspace records (shipments, the saved network,
   * scenarios, team records) are the account's own persisted data — the
   * substrate writes and persists live, so REAL_FREE's generic "static /
   * open-access dataset" caption misdescribes it (Review 5's re-pass F1
   * remainder on #2182). The override names the workspace as it is; the
   * lens's two-layer truth (a simulation layer beside the real dataset)
   * is disclosed standing in the lens's own header note.
   */
  supplychain: {
    label: 'Real',
    caption: 'Your supply chain workspace: shipments, network, scenarios and team records you enter, saved to your account.',
  },
  'collab': {
    label: 'Live',
    // Collab's rooms are the caller's OWN records (title + note kept on
    // the account, dual-stored server-side) and its sessions are live
    // when collaborators join — not an external feed, so REAL_LIVE's
    // generic "polled live from an external source" caption would
    // misdescribe the source. Declared REAL_LIVE in the registry.
    caption: 'Live — your rooms and sessions, kept on your account.',
  },
  'creatures': {
    label: 'Live',
    // Creatures' roster is the world's live creature population (world
    // state, persisted server-side) — not an external feed, so REAL_LIVE's
    // generic "polled live from an external source" caption would
    // misdescribe the source. The codex half is the authored taxonomy, and
    // the caption says so. Declared REAL_LIVE in the manifest (Pair-4 F1:
    // this lens's entry missed the 2026-11-08 declaration flip entirely).
    caption: 'Live — the world’s creature populations, read from live world state. The species codex is the authored taxonomy; creatures you breed or publish are kept as real records.',
  },
  /**
   * Urban Planning's workspace records (parcels, scenarios, projects,
   * comments) are the account's own persisted data, and its County Data
   * tab pulls live US Census ACS + HUD figures for its six preset metro
   * counties — neither half is simulation (Review 5's Step-0a finding:
   * the lens shipped a Simulated banner over a live-data surface). The
   * generic REAL_LIVE caption names only the external half, so the
   * override names both.
   */
  'urban-planning': {
    label: 'Live',
    caption: 'Live: your own parcels, scenarios, projects and comments, saved as you work — plus live US Census ACS and HUD figures for the six preset metro counties in County Data.',
  },
  /**
   * Ghost Tracker's residues are the world's real drift events, read
   * live from the world's drift_alerts state — not an external feed, so
   * the generic REAL_LIVE caption ("polled live from an external
   * source") is false here. The caption answers the question this lens
   * most needs answered (Review 4's compilation): whether an empty
   * plane means a healthy world, an unconnected tracker, or a
   * simulation.
   */
  'ghost-tracker': {
    label: 'Live',
    caption: 'Live: residues are the world\'s real drift events, read from live world state as they occur — an empty plane means the world is quiet right now, not a simulation or a dead feed. Your hunts, dossiers and confront history are your own records.',
  },
  /**
   * Reflection holds two systems: the member's own journal (entries,
   * insights, analytics computed from those records) and the engine's
   * self-critique log. Nothing is polled from an external source — the
   * generic REAL_LIVE caption would be false here; the only outside data
   * is Studio weather, fetched live when a place is pinned.
   */
  reflection: {
    label: 'Live',
    caption: 'Entries, insights and analytics here are computed live from your own journal records in the platform store; the Self-Critique Log holds the engine\'s own evaluation records. The only outside data is Studio weather, fetched live when you pin a place.',
  },
  /**
   * Inference's knowledge bases are the member's own persisted records
   * and its engines (the desk's syllogism/forward chain, the Rule
   * Engine's Prolog) run in-process — REAL_LIVE's generic "polled from
   * an external source" caption would be false for this lens.
   */
  inference: {
    label: 'Live',
    caption:
      'Facts, rules and derivations here are your own records in the platform store, reasoned over by engines that run in-process. Nothing is polled from an external source; the only live outside data is the Frameworks view\'s GitHub reads, labelled there.',
  },
  /**
   * Cognition (branch (b)): a personal question log — the member's own
   * entries in the platform store. REAL_LIVE's generic "polled from an
   * external source" caption would be false for this lens.
   */
  cognition: {
    label: 'Live',
    caption:
      'Your question log lives here — your own entries, kept in the platform store until you mark them answered. Nothing is polled from an external source; the platform\'s emergent entities are system content, labelled separately on this page.',
  },
  /**
   * The lens presents as Moments — the member's own moment journal
   * (Lead ruling 2026-11-01: the rename path). Its records are the
   * member's own dated notes, persisted server-side; the generic
   * REAL_LIVE caption ("polled from an external source") would be
   * false here, and any replay framing would be falser.
   */
  'cognitive-replay': {
    label: 'Live',
    caption: 'Live: your moment journal — the moments you add are your own records, kept with their dates and saved server-side. Nothing here is recorded from your sessions or replayed.',
  },
  /**
   * Invariant: monitors and violations are the member's own records in
   * the platform store, evaluated in-process. REAL_LIVE's generic
   * "polled from an external source" caption would be false here.
   */
  invariant: {
    label: 'Live',
    caption:
      'Monitors, violations and checks here are your own records in the platform store, evaluated by engines that run in-process. Nothing is polled from an external source.',
  },
  /**
   * Meditation's data is the member's own practice record — the
   * generic REAL_LIVE caption ("polled from an external source")
   * would be false here. The caption states the lens's one rule:
   * only performed time counts.
   */
  meditation: {
    label: 'Live',
    caption: 'Live: your own practice record — the sessions you sit and the check-ins you make, kept on your account. Only performed time counts toward your minutes and streak.',
  },
  /**
   * UX Suite: the catalogue and the member's saved prop overrides live
   * in the platform store. REAL_LIVE's generic "polled from an external
   * source" caption would be false here (the GitHub browser inside the
   * lens is the labelled exception).
   */
  'ux-suite': {
    label: 'Live',
    caption:
      'The component catalogue and your saved prop overrides live here, in the platform store. Nothing is polled from an external source; the GitHub browser inside the lens reads live from GitHub, labelled there.',
  },
  /**
   * Codex's canon is first-party authored lore — hand-written files
   * served exactly as recorded. REAL_FREE's generic "open-access
   * dataset" caption would misdescribe it in both directions (it is
   * neither external nor open-access), so the caption names the truth.
   */
  codex: {
    label: 'Real',
    caption: 'The authored Concordia canon: hand-written lore, served exactly as recorded — nothing here is generated or polled.',
  },
  /**
   * World-Observatory reads live simulation state from the platform's
   * own world stores (the worldstate macros) — REAL_LIVE's generic
   * "polled from an external source" caption would be false, and the
   * caption must answer the pass's standing question: what kind of
   * numbers these are.
   */
  'world-observatory': {
    label: 'Live',
    caption:
      'Simulation state here is read live from the platform\'s own world stores — population, factions, realms and districts as the simulation currently holds them. A young realm\'s figures may still sit at the values it was seeded with; that is its current state, not a placeholder. Worlds named as test or harness data are badged TEST wherever they appear.',
  },
  /**
   * Understanding's substrate is the account's own notes plus an
   * in-process engine over its own tables — REAL_LIVE's generic
   * "polled live from an external source" caption would be false.
   */
  understanding: {
    label: 'Live',
    caption:
      'Your notes, outline, review queue and graph live here, in the platform store, and the compose / evolve pipeline runs in-process over them. Nothing is polled from an external source.',
  },
  /**
   * Plumbing's field-service records are the account's own shop data,
   * persisted server-side — the Simulated declaration was false on its own
   * terms (Review 4's determination: real execution). REAL_LIVE's generic
   * "polled from an external source" caption would be its own falsehood.
   */
  plumbing: {
    label: 'Live',
    caption: 'Your own live shop records: technicians, jobs, invoices, parts and inspections are your account\'s real data, saved as you work.',
  },
  /**
   * A minted move is a real DTU in the canonical store (a move_recipe
   * DTU) — not demo data and not a lens-local fixture — so the generic
   * REAL_LIVE caption ("polled live from an external source") would
   * misdescribe both the store and the act (Review 4's gate record:
   * the undeclared act here is a mint).
   */
  'move-builder': {
    label: 'Live',
    caption: 'Live: a minted move is a real DTU (a move_recipe DTU in the canonical store) in your library. Compose and preview derive from the same deterministic resolver the server stamps at mint time.',
  },
  /**
   * Carpentry's trade records are the account's own shop data, persisted
   * server-side (Review 5's determination: PROBE-LIVE — a fixture job
   * survived reloads), and its species lookups read live from Wikipedia —
   * the Simulated declaration was false on its own terms.
   */
  carpentry: {
    label: 'Live',
    caption: 'Your own live shop records: schedule, crew, time, invoices and photo logs are your account\'s real data, saved as you work. Species lookups pull live reference data from Wikipedia.',
  },
  /**
   * Genesis observes the platform's own emergent substrate — identities,
   * observations, communications and activity recorded by the live
   * emergent system in its own tables. The Simulated declaration was
   * false for this lens (the serving reads the real tables; R3's gate
   * determination 2026-10-30, B2's premise 2026-11-05), and REAL_LIVE's
   * generic "polled from an external source" caption would be its own
   * falsehood: nothing here is external.
   */
  genesis: {
    label: 'Live',
    caption: 'Live: the emergent identities, their observations, communications and activity are the platform’s own recorded substrate, served from its live tables — not a simulation and not an external feed.',
  },
  /**
   * Translation runs on this server's own local model — the generic
   * REAL_LIVE caption ("polled from an external source") would be
   * exactly backwards for the lens whose pitch is that text never
   * leaves the server.
   */
  translation: {
    label: 'Live',
    caption: 'Live: translation runs on this server\'s local model — your text never leaves your server. Saved translations and glossaries are your own records.',
  },
  /**
   * Close-out A5 — the declaration flip's scoped captions. These lenses
   * flipped to REAL_WORKSPACE (their write layers persist per-account);
   * each caption names the second half its surface also carries, which
   * the generic Workspace line alone would blur.
   */
  creative: {
    label: 'Workspace',
    caption: 'Your own production records — boards, call sheets and deliverables are saved in your workspace. The bench’s template generators and the corpus library are not your data; the panels say which is which.',
  },
  mentorship: {
    label: 'Workspace',
    caption: 'Your own records: your mentor profile, goals and sessions are saved in your workspace. The directory’s listed mentors are a public dataset, not Concord members.',
  },
  hvac: {
    label: 'Workspace',
    caption: 'Your own business records: clients, jobs, invoices and inspections are saved in your workspace. The code and materials references are published tables, not live feeds.',
  },
  physics: {
    label: 'Workspace',
    caption: 'Your own bench: experiments and notes are saved in your workspace. The reference data is drawn from arXiv and Wikipedia.',
  },
  /**
   * Paper: the library, manuscripts and bibliography are the member's
   * own records in the platform store. REAL_LIVE's generic "polled
   * from an external source" caption would be false as a blanket line
   * — discovery reads (arXiv / CrossRef / Open Library) are labelled
   * at their own surfaces.
   */
  paper: {
    label: 'Live',
    caption:
      'Your library, manuscripts and bibliography live here — your own records in the platform store, not polled from an external source. Discovery searches read live from arXiv, CrossRef and Open Library, labelled at their panels.',
  },
  game: {
    label: 'Lab & arcade sim',
    caption: 'Simulated: Design Lab forecasts and mini-game practice XP. Profile XP, quests, and achievements are your real activity.',
  },
  /**
   * Database connections are workspace copies held by Concord — no
   * remote server is contacted, so the generic REAL_LIVE line ("polled
   * live from an external source") is false for this lens (F14).
   */
  database: {
    label: 'Workspace',
    caption: 'Your workspace store: connections and datasets live in Concord’s workspace, not on a remote database server.',
  },
  /**
   * Bounties board data is live user data — bounties posted, worked and paid
   * by Concord users — so the generic REAL_LIVE line ("polled live from an
   * external source") is false for this lens in the same way as database's.
   */
  bounties: {
    label: 'Live',
    caption: 'Real bounties posted, worked and paid by Concord users — live user data, not a simulation or an external feed.',
  },
  /**
   * Construction's substrate is the user's own project record — jobs,
   * RFIs, submittals, logs and budgets persist server-side per account
   * (PROBE-LIVE in Review 5's full first pass) and the bench tools
   * compute over the user's own inputs. The generic REAL_LIVE line
   * ("polled live from an external source") is false for this lens;
   * its one external surface (federal datasets) links out and claims
   * no feed (F1/F4).
   */
  construction: {
    label: 'Live',
    caption: 'Your project records: jobs, RFIs, submittals, logs and budgets are your real workspace data, and the bench tools compute over your inputs. Federal datasets open on catalog.data.gov — no external feed is polled.',
  },
  /**
   * Aviation's records are the user's own, saved server-side, and its
   * weather/feed surfaces poll real external sources (NOAA METAR/TAF,
   * NOTAMs, the OpenSky network). The generic REAL_FREE line ("static /
   * open-access dataset") was false for this lens in both directions
   * (gate record G1/G2); the caption states what is live.
   */
  aviation: {
    label: 'Live',
    caption: 'Live: your aircraft, logbook and plans are saved in your own workspace, with live METAR/TAF, NOTAMs and OpenSky traffic.',
  },
  /**
   * Telecommunications records (sites, spectrum, outages, drive tests) are
   * the user's own live workspace data, and the planning figures are
   * computed over them — but nothing here is carrier telemetry, so the
   * generic REAL_LIVE line ("polled live from an external source") would
   * overclaim in the other direction (G1/F1).
   */
  telecommunications: {
    label: 'Workspace',
    caption: 'Your workspace planning data: sites, spectrum, outages and drive tests are your live records; coverage, capacity and SLA figures are computed over them — not live carrier-network data.',
  },
  /**
   * Electrical's substrate is the user's own trade record — panels,
   * estimates, invoices, checklists and diagrams persist server-side
   * per account (PROBE-LIVE in Review 5's full first pass) and the NEC
   * bench computes over the user's own inputs. The generic REAL_LIVE
   * line ("polled live from an external source") is false for this
   * lens; no external source is polled (F1).
   */
  electrical: {
    label: 'Live',
    caption: 'Your trade records: panels, estimates, invoices, checklists and diagrams are your real workspace data, and the NEC bench tools compute over your inputs. No external feed is polled.',
  },
  /**
   * The world vehicle fleet (spawn/mine/inspector) is a real persistent DB
   * store, not a feed polled from an external source (F1) — so the generic
   * REAL_LIVE caption is false here.
   */
  garage: {
    label: 'Live',
    caption: 'Real account + world state: vehicles you spawn are persisted and shared with the 3D world, not demo data.',
  },
  /**
   * Sub-Worlds mixes three content kinds on one surface (the compilation's
   * census flag for this lens): spawned worlds are users' own records in
   * the platform store — not demo data, and not polled from anywhere —
   * while the Repos view is a live GitHub search, labelled in that view.
   * The generic REAL_LIVE caption ("polled live from an external source")
   * is true of the Repos view only, so the declaration carries the
   * distinction in its own text: ONE lens declaration, kinds named.
   */
  'sub-worlds': {
    label: 'Live',
    caption: 'Worlds here are real records in the platform store — yours and other creators’ public worlds, spawned, hosted and visited in Concord. The Repos view is a live GitHub search, labelled there; the worlds themselves are not polled from an external source.',
  },
  /**
   * Deities is the census's badge-only pole: the Explore panel carries a
   * "wikipedia REST · live" SOURCE badge for its feed, which is not a
   * lens declaration (the gate record's own census rule). The pantheon
   * itself is player-composed religion — other players' creations, kept
   * as live records in the platform store — so over this content the
   * declaration is a trust statement: not authored content, not
   * simulation, and not polled from Wikipedia either; only the Explore
   * panel reads from there. The generic REAL_LIVE caption would blur
   * exactly that distinction, so the caption carries it.
   */
  deities: {
    label: 'Live',
    caption: 'Deities here are composed by players and kept as live records in the platform store — the pantheon is other players’ creations, not authored or simulated content. The Explore panel reads live from Wikipedia, badged there.',
  },
  /**
   * Goddess is the family row whose declaration is written AGAINST a
   * determination (the compilation joins S1 to A1): the composer
   * (server/lib/goddess-broadcaster.js) is real composition — the
   * tone bands on the world's ecosystem score, the body varies with
   * refusal-field strength and drift kind, all three inputs read from
   * live world machinery and persisted with each dispatch. The flat
   * archive of record is that composer faithfully reporting a
   * dead-flat world, not a constant emitter — so the tier is
   * REAL_LIVE (the integration registry already reads it so), and
   * the caption states the consequence a reader needs: a quiet
   * world reads quiet. No cadence is asserted here; the "composed
   * hourly" reconciliation (A2) is the pass's live leg.
   */
  goddess: {
    label: 'Live',
    caption: 'Broadcasts are composed live from this world’s own signals — ecosystem score, refusal-field strength, and drift events — and each dispatch is recorded with the inputs it was composed from. A quiet world reads quiet: identical dispatches mean the signals have not moved, not that the feed is simulated.',
  },
  /**
   * World Creator's declaration follows its DETERMINATION (the
   * compilation's form — S1 priced on the determination's result):
   * the authoring execution is real (drafts persist in the platform
   * store with the full editor verb set; playtest mints a real world
   * via /api/worlds and routes the creator into it), so the old
   * Simulated banner was a taxonomy error. The cross-lens seam (A3)
   * is bridged by register B15: Sub-Worlds' discovery unions this
   * lens's published drafts and the playtest-minted worlds at the
   * read, so a published draft surfaces there as the same object.
   * The caption states both halves in the open.
   */
  'world-creator': {
    label: 'Live',
    caption: 'Drafts here are your real records — sculpted scenes, props, spawn points, zones, NPCs and factions persist, and playtest mints a real world you enter in the World lens. Published drafts are discoverable in this lens and in Sub-Worlds’ discovery.',
  },
  /**
   * Retail's store is the account's own live store — products, orders and
   * stock are the merchant's real records. The generic REAL_FREE line
   * ("static / open-access dataset") was false about the machinery in both
   * directions, and REAL_LIVE's generic caption ("polled live from an
   * external source") would be false too: nothing here is polled.
   */
  retail: {
    label: 'Live',
    caption: 'Your own live store: products, orders and stock are your account’s real records, updated as you sell.',
  },
  /**
   * Hypothesis' registry is the platform's hypothesis engine — the
   * generic REAL_LIVE line ("polled live from an external source") was
   * false about it: nothing is polled. Facts promoted on confirmation
   * land in the canonical DTU store (F2 fix).
   */
  hypothesis: {
    label: 'Live',
    caption:
      "Hypotheses here are live records in the platform's hypothesis engine — proposed, evidenced, tested, and promoted to Facts retrievable in the Global Library. Statistics run in-process; the only outside data is the arXiv feed, labelled at its panel.",
  },
  /**
   * Emergency Services' registry is the user's own live substrate —
   * units, incidents and agency records persist per account on
   * Concord's backend — so the generic REAL_FREE line ("static /
   * open-access dataset") was false for this lens (F1). The seismic
   * half is a live USGS feed; the caption names both halves.
   */
  'emergency-services': {
    label: 'Live',
    caption: 'Live: units, incidents and agency records are your own data, stored on Concord’s backend and persisted per account. Seismic data is a live USGS feed.',
  },
  /**
   * Masonry's calculators execute for real against published spec tables
   * and the contractor suite's records persist server-side — the generic
   * REAL_LIVE line ("polled live from an external source") would claim a
   * feed this lens does not poll (F1 flip, Review 4 determination
   * 2026-11-01: real execution under a Simulated banner).
   */
  masonry: {
    label: 'Live',
    caption: 'Real execution: the calculators run against published masonry spec tables and your suite records are saved in your own workspace. No external feed is polled.',
  },
  /**
   * Environment is two halves under one tier: per-user records (sites,
   * samples, the GHG inventory) kept live in the workspace, plus live
   * open data (Open-Meteo air quality, USGS, GBIF). The generic REAL_LIVE
   * line ("polled live from an external source") describes only the
   * second half, so the caption names both.
   */
  environment: {
    label: 'Live workspace + open data',
    caption: 'Your sites, samples and GHG inventory, kept live in your workspace — plus live open data: Open-Meteo air quality, USGS water and GBIF species records.',
  },
  /**
   * ConKay's member path is live (determination probe 2026-10-31: solves
   * derive from member inputs, edits re-solve, saves persist); the generic
   * REAL_FREE line describes only its reference/showcase corpus. The
   * declaration is scoped to both halves (F1).
   */
  conkay: {
    label: 'Live · Real data',
    caption: 'Your studies are live: solves run on your inputs and saves persist. The reference materials and precomputed showcase designs are a real, static open-access dataset.',
  },
  /**
   * Cooking's member path (recipes, meal plan, pantry, shopping lists) is
   * the member's own live server state; the REAL_LIVE tier must not let
   * that claim swallow the reference layer, which is static open data.
   */
  cooking: {
    label: 'Live',
    caption: 'Live: your recipes, meal plan, pantry and shopping lists are your own data, saved as you work. The reference datasets (USDA FoodData Central, TheMealDB recipe feed) are real but static open-access data.',
  },
  /**
   * Real Estate declared REAL_FREE ("Real but static / open-access")
   * over a live, writable, persistent listing store — Review 5's
   * first pass reclassed it as a mis-scoped declaration (F1). The
   * listings are the member's own live records; the one external
   * feed is the US Census Bureau's ACS, named here and at the feed
   * surface itself.
   */
  realestate: {
    label: 'Live',
    caption: 'Live workspace: your listings, tours and notes are your real persistent records in Concord, and the tools work on them. The home-value feed is real too — US Census Bureau American Community Survey data, named at the feed.',
  },
  /**
   * Legal's matters, time, trust accounts and documents are the user's
   * own, saved server-side, and its case-law search queries the real
   * CourtListener API. The generic REAL_FREE line ("static / open-access
   * dataset") was false for this lens (gate record G1; the determination
   * probe persisted its matter across reload) — the caption states what
   * is live.
   */
  legal: {
    label: 'Live',
    caption: 'Live: your matters, time, trust accounts and documents are saved in your own workspace, and case law searches CourtListener.',
  },
  /**
   * Housing's substrate is the member's own persistent world state —
   * land claims and houses live in the platform database, owner-gated
   * in the lib (PROBE-BLOCKED at the then-missing claim surface in
   * Review 3's first pass; the claim path is wired in the full build).
   * The generic REAL_LIVE line ("polled live from an external source")
   * is false for this lens; no external source is polled (S-HO-3).
   */
  housing: {
    label: 'Live',
    caption: 'Your world records: land claims and houses are your real persistent state in Concord’s worlds, and the tools work on your own plots and buildings. No external feed is polled.',
  },
  /**
   * Experience's portfolio and research records are the account's own,
   * kept in the platform store and computed in-process; published
   * portfolios surface in the Directory for peer endorsement. The
   * generic REAL_LIVE line ("polled live from an external source") is
   * false for that substrate — the one live outside read is the Atlas's
   * GitHub pull, named here and labelled at its panel.
   */
  experience: {
    label: 'Live',
    caption: 'Your portfolio and research records live here, in the platform store; published portfolios appear in the Directory for peers to endorse. The Atlas reads live from GitHub, labelled there.',
  },
  /**
   * Forum is one shared board held in the platform store — topics,
   * replies, categories and communities are every member's records on
   * the same board; subscriptions, saves and notifications are per-user;
   * flags land in a moderator-gated queue. The generic REAL_LIVE line
   * ("polled live from an external source") is false for this lens.
   */
  forum: {
    label: 'Live',
    caption: 'One shared board: topics, replies, categories and communities are live records in the platform store, and flags go to a moderator-gated queue. Nothing is polled from an external source.',
  },
  /**
   * Social's records are the platform's own social graph — posts,
   * follows, reactions and drafts live in Concord's store, written and
   * read by the people here. The generic REAL_LIVE line ("polled live
   * from an external source") is false for this lens; nothing external
   * is polled.
   */
  social: {
    label: 'Live',
    caption: 'The social graph lives here: posts, follows, reactions and drafts are real records in the platform store, written by the people on this instance. Nothing is polled from an external source.',
  },
  /**
   * Daily's journal lives in two of the platform's own stores (the
   * Today panel's artifacts and the Studio's domain store) and the
   * lens's read-back — timeline, dashboard, streaks, the Daily Actions
   * and the journal export — computes over the union of both. The
   * generic REAL_LIVE line ("polled live from an external source") is
   * false for the journal; only the Inspiration/feed quotes are
   * external, and they are labelled at their panels.
   */
  daily: {
    label: 'Live',
    caption: 'Your journal lives here, in the platform store — Today and Studio read the same days from both of its stores, and the summaries, streaks and exports are computed from those records. Inspiration quotes and the quote feed are read live from ZenQuotes, labelled at their panels.',
  },
  /**
   * LFG rows are the players' own live requests in the platform's
   * lfg_requests store — the board itself is the source, not an external
   * poll. The caption names that and reads an empty board truthfully.
   */
  lfg: {
    label: 'Live',
    caption: 'Live group requests posted by players across Concord’s worlds, read from the board itself — an empty board means nobody is looking right now.',
  },
  /**
   * Personas are authored by users on the platform and traded in its own
   * marketplace — the store is the source, not an external poll. Chat
   * replies carry their own basis labels in the chat itself.
   */
  personas: {
    label: 'Live',
    caption: 'Personas authored by you and other authors, read live from the platform’s own store — an empty marketplace means nobody has published one yet.',
  },
  /**
   * Nonprofit's own records (campaigns, donors, volunteers, pages, events)
   * are live per-user workspace data; the 990 research data is ProPublica's
   * open-access IRS dataset — real, but static reference data. The generic
   * REAL_LIVE line would blur that split, so the caption names both halves.
   */
  nonprofit: {
    label: 'Workspace',
    caption: 'Your workspace data: campaigns, donors, volunteers and pages are your live records; 990 research data is ProPublica’s open-access IRS dataset.',
  },
  /**
   * Insurance's book — clients, policies, claims and certificates — is
   * the account's own data, persisted server-side, and its tools compute
   * over that book (Review 5's first pass: PROBE-LIVE over a live store;
   * the re-pass on PR #2210 failed F1 alone — a Simulated banner beside
   * the LIVE badge). The generic REAL_LIVE line ("polled live from an
   * external source") would claim a carrier feed this lens does not
   * poll — Quote Shopping refuses to invent quotes precisely because
   * there is none — so the caption names the actual substrate.
   */
  insurance: {
    label: 'Live',
    caption: 'Live: your clients, policies, claims and certificates are your own records, saved in your workspace as you work, and the tools compute over your book. Carrier reference data is static, and no live carrier quotes are polled.',
  },
  /**
   * Government declared REAL_FREE ("Real but static / open-access
   * dataset") over a live write layer — the probe CourtCase persisted
   * and moved the Caseload counts (Review 2's first pass, F1: the
   * declaration contradicted itself four ways). The lens's own records
   * are per-user workspace records on this server; its external reads
   * (Congress.gov bills and members, USAspending, data.gov, NWS) are
   * live public sources. Nothing in the lens files with any authority,
   * and the caption says so — the S2 half of the declaration.
   */
  government: {
    label: 'Live',
    caption: 'Live: your caseload, permits, records and FOIA drafts are your own workspace records on this server, and bills, members, spending, datasets and alerts are read live from Congress.gov, USAspending, data.gov and NWS. Nothing here is an official government service, and nothing you enter is filed with any authority.',
  },
  /**
   * Dreams' records are real and persisted, but they are composed by the
   * dream engine from the member's substrate activity — not written by the
   * member, and not a live feed (determination PROBE-STATIC, 2026-11-01;
   * the Lead's disposition rules the lens an engine-corpus surface,
   * S-DRM-1). The generic REAL_FREE line ("static / open-access dataset")
   * would misdescribe whose records these are in both directions, so the
   * caption states the engine character the census carries.
   */
  dreams: {
    label: 'Engine corpus',
    caption: 'Real records composed by Concord’s dream engine from your substrate activity while you were away — written by the engine, not by you. You can read them and add your own tags.',
  },
  /**
   * Announcements are Concord's OWN operator record — published by admins
   * into the platform's announcements table and read live from it. The
   * generic REAL_LIVE line ('polled live from an external source') is
   * false here; the caption names the source and reads an empty feed
   * truthfully (nothing published yet, not a broken surface).
   */
  announcements: {
    label: 'Live',
    caption: 'Concord’s own operator announcements, read live from the platform’s record — an empty feed means nothing has been published yet.',
  },
  /**
   * Feed's timeline is the platform's own social store — posts by the
   * people on this instance — and its tools state (lists, polls, folders,
   * saved searches, threads, controls) persists per account on Concord's
   * backend. The generic REAL_LIVE line ("polled live from an external
   * source") is false for this lens; the one external surface is the HN
   * view, labelled there.
   */
  feed: {
    label: 'Live',
    caption: 'The timeline is this instance’s own social store: posts by the people here, and your lists, polls, folders and saved searches persist on Concord’s backend. Nothing here is polled from an external source; the HN view is the one external feed and says so.',
  },
  /**
   * Mail is two mailboxes under one lens: player mail is this instance's
   * own persistent store (messages, items and Concord Coin move between
   * accounts here), while the Gmail side is the user's own Google
   * account, connected by them and revocable. The generic REAL_LIVE
   * line ("polled live from an external source") blurs that split, so
   * the caption names both halves (F1).
   */
  mail: {
    label: 'Live',
    caption: 'Player mail is real: messages, items and Concord Coin move between accounts on this instance and persist on Concord’s backend. The Gmail side is your own Google account, connected by you and revocable; until you connect it, that side shows its connect wall and holds nothing.',
  },
  /**
   * Household (FIX-household-001): the manifest tier is REAL_FREE for
   * the lens's reference content (seasonal checklists, maintenance
   * schedules), but the generic caption — "Real but static /
   * open-access dataset" — hangs over the member's own household
   * records (members, meal plans, chores, budgets), which are private
   * per-account data. The override names both halves so nobody reads
   * the badge as describing their own records.
   */
  household: {
    label: 'Real',
    caption: 'Reference content (seasonal checklists, maintenance schedules) is real, from open sources. Your household’s own records — members, meal plans, chores and budgets — are yours alone, saved privately on your account.',
  },
  /**
   * Manufacturing is the user's own shop-floor workspace — machines, work
   * orders, lots and readings they enter, persisted per account (Review 5
   * re-pass 2026-11-05, S1 remainder) — so the generic REAL_FREE line
   * ("static / open-access dataset") is false for this lens.
   */
  manufacturing: {
    label: 'Real',
    caption: 'Your shop-floor workspace: machines, work orders and readings you enter, saved to your account.',
  },
  /**
   * Landscaping (Pair 2 draw 2): the lens declared Simulated over a
   * probe-live substrate — per-user beds/jobs/invoices persist, and
   * plant/climate data is fetched live. The caption names the two
   * plant-data providers separately (Trefle search, GBIF feed) so
   * the surfaces stop crediting one for the other.
   */
  landscaping: {
    label: 'Live',
    caption: 'Your beds, jobs and business records are your own, saved to your account. Plant data is fetched live: species search from Trefle, the species feed from GBIF, climate from Open-Meteo.',
  },
};

/**
 * Runtime override: a lens whose tier claim depends on live state (e.g. the
 * Literary corpus is "Real" only once works have been ingested) can replace
 * its chip's label/caption while that state holds. Opt-in per lens id and
 * cleared on unmount — no other lens is affected.
 */
type RuntimeOverride = Pick<DepthBadgeInfo, 'label' | 'caption'>;
const runtimeOverrides = new Map<string, RuntimeOverride>();
const runtimeListeners = new Set<() => void>();
let runtimeVersion = 0;

export function setDepthBadgeRuntimeOverride(lensId: string, override: RuntimeOverride | null): void {
  const had = runtimeOverrides.get(lensId);
  if (!override && !had) return;
  if (override && had && had.label === override.label && had.caption === override.caption) return;
  if (override) runtimeOverrides.set(lensId, override); else runtimeOverrides.delete(lensId);
  runtimeVersion += 1;
  runtimeListeners.forEach((l) => l());
}

function subscribeRuntime(cb: () => void) {
  runtimeListeners.add(cb);
  return () => { runtimeListeners.delete(cb); };
}
const getRuntimeVersion = () => runtimeVersion;

export function useDepthBadge(lensId: string): DepthBadgeInfo | null {
  const rtVersion = useSyncExternalStore(subscribeRuntime, getRuntimeVersion, getRuntimeVersion);
  return useMemo(() => {
    if (!lensId) return null;
    const manifest = getLensManifest(lensId);
    if (!manifest?.dataTier) return null;
    const info = TIER_INFO[manifest.dataTier];
    if (!info) return null;
    const override = runtimeOverrides.get(lensId) ?? LENS_DEPTH_OVERRIDE[lensId];
    return override ? { ...info, ...override } : info;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rtVersion invalidates on runtime override changes
  }, [lensId, rtVersion]);
}

export { TIER_INFO };
