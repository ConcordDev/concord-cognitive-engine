/**
 * Lens account facts for the Chat analyst (Product Review 4 — Analytics F1).
 *
 * Finding F1: arriving in Chat with ?context=analytics used to give the
 * answering model a context LABEL and nothing else ("Current domain context:
 * analytics. Use domain-specific knowledge and terminology."), so it invented
 * account numbers ("About 43 DTUs") instead of reading the account. The spec
 * of record (analytics.md §8 Q2): account answers are composed from the lens's
 * own live values, citing the card/value they came from — or the analyst
 * declines with "the surface doesn't give me that". Never an estimate.
 *
 * This module is the seam: a per-domain provider map. Each provider reads the
 * SAME endpoints the lens's own surface renders, at send time (facts must be
 * current at ask time — the acceptance flows re-ask after in-pass creations),
 * and the builder formats them into a system-prompt block that:
 *   - states the values are live and OVERRIDE any examples or earlier numbers,
 *   - cites each fact's surface card + endpoint,
 *   - renders a present 0 as 0 (a real zero is a fact, never "missing"),
 *   - NAMES any source that could not be read (never zero-fills a failure),
 *   - instructs the model to answer only from these facts, else decline.
 *
 * R1 (re-review Addendum 4 — A19/A20): the provider's reads mirror the
 * surface cards' OWN calls and derivations verbatim (same helper, same
 * arguments, same fallback expression), because a paraphrased read can
 * land on a different store's number. A source counts as unreadable only
 * when its fetch fails (or returns a shape the surface itself could not
 * render); on a successful fetch the fact takes the card's displayed
 * value INCLUDING the card's own defaulting — the Overview paints 0 for
 * an absent summary, so 0 is the grounded fact, not a decline. The block
 * also disqualifies conversation-context DTU counts (retrieved/harvested
 * tallies injected by the chat pipeline) as account totals.
 * A domain with no provider yields an empty block: behaviour for that domain
 * is exactly what it was before this module existed.
 */

import { api, apiHelpers, lensRun } from '@/lib/api/client';
import { formatNumber } from '@/lib/utils';

export interface AccountFact {
  /** The surface card's name, as the user sees it. */
  label: string;
  /** Formatted value, exactly as grounded (0 stays "0"). */
  value: string;
  /** Where the value came from: card + endpoint. */
  source: string;
}

export interface LensFactsResult {
  facts: AccountFact[];
  /** Human-readable names of sources that could not be read. */
  unreadable: string[];
  /** Display name for the block heading (default 'Analytics'). */
  lensLabel?: string;
  /** The closing instruction (default: the Analytics decline rule). */
  rule?: string;
}

/** A finite number from an unknown payload field, or undefined. Never coerces. */
function num(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

interface ProfileShape {
  userId?: string;
  id?: string;
  stats?: { citationCount?: number; followerCount?: number };
}

async function fetchAnalyticsFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  // Profile first: it carries Citations and the userId the followers and
  // creator reads key off — the same order AnalyticsDeskPanel resolves them.
  let userId = '';
  let profileFollowerCount: number | undefined;
  try {
    const res = await api.get('/api/social/profile');
    // Mirror the card exactly (AnalyticsDeskPanel): the profile lives at
    // res.data.profile and the account key is its userId — no fallback to
    // a bare-body shape or a secondary id field. A profile without a
    // userId leaves the keyed reads (followers, creator) honestly
    // unreadable below rather than keying them off a guessed id
    // (deploy-lane flag GB-0083, "client userId fallback").
    const profile = res.data?.profile as ProfileShape | undefined;
    userId = profile?.userId || '';
    profileFollowerCount = num(profile?.stats?.followerCount);
    if (profile) {
      // The card renders `stats?.citationCount || 0`: on a successful fetch
      // an absent stat IS the displayed 0, so 0 is the grounded fact.
      const citations = num(profile.stats?.citationCount) ?? 0;
      facts.push({
        label: 'Citations',
        value: formatNumber(citations),
        source: 'Analytics Overview "Citations" card — GET /api/social/profile',
      });
    } else {
      unreadable.push('Citations (GET /api/social/profile)');
    }
  } catch {
    unreadable.push('Citations (GET /api/social/profile)');
  }

  try {
    // The card's verbatim call and derivation (AnalyticsDeskPanel):
    // myDtus({ limit: 100, offset: 0 }), then `data?.total || dtus.length`.
    // A limit-1 paraphrase of this read is how a grounded fact can land on
    // a different number than the card shows (A19) — never paraphrase it.
    const res = await apiHelpers.dtus.myDtus({ limit: 100, offset: 0 });
    const data = res.data as { total?: number; dtus?: unknown[] } | undefined;
    // The fetch succeeded, so the card paints a number: `total || dtus.length`
    // with the panel's [] default — the fact is that number, exactly.
    const total = num(data?.total) ||
      (Array.isArray(data?.dtus) ? data.dtus.length : 0);
    if (total !== undefined) {
      facts.push({
        label: 'Total DTUs',
        value: formatNumber(total),
        source: 'Analytics Overview "Total DTUs" card — GET /api/dtus/mine',
      });
    } else {
      unreadable.push('Total DTUs (GET /api/dtus/mine)');
    }
  } catch {
    unreadable.push('Total DTUs (GET /api/dtus/mine)');
  }

  try {
    const res = await api.get('/api/economy/transactions');
    // The card defaults an absent summary to { total: 0 } and paints 0 —
    // on a successful fetch that 0 is the grounded fact (A20's rule).
    const total = num(res.data?.summary?.total) ?? 0;
    if (total !== undefined) {
      facts.push({
        label: 'Total CC moved',
        value: formatNumber(total),
        source: 'Analytics Overview "Total CC" card — GET /api/economy/transactions',
      });
    } else {
      unreadable.push('Total CC (GET /api/economy/transactions)');
    }
  } catch {
    unreadable.push('Total CC (GET /api/economy/transactions)');
  }

  if (userId) {
    try {
      const res = await api.get(`/api/social/followers/${userId}`);
      // The card's chain: endpoint count, then the profile stat, then 0 —
      // on a successful fetch the fact is wherever that chain lands.
      const count = num(res.data?.count) ??
        (Array.isArray(res.data?.followers)
          ? res.data.followers.length
          : profileFollowerCount ?? 0);
      if (count !== undefined) {
        facts.push({
          label: 'Followers',
          value: formatNumber(count),
          source: 'Analytics Overview "Followers" card — GET /api/social/followers/:userId',
        });
      } else {
        unreadable.push('Followers (GET /api/social/followers/:userId)');
      }
    } catch {
      unreadable.push('Followers (GET /api/social/followers/:userId)');
    }

    try {
      const res = await api.get('/api/social/analytics/creator', {
        params: { userId },
      });
      const data = res.data as
        | {
            overview?: { totalReach?: number; engagementRate?: number };
            totalReach?: number;
            engagementRate?: number;
            totalPosts?: number;
          }
        | undefined;
      // FIX-analytics-005: the Overview "Posts" card reads totalPosts
      // flat off this same endpoint (AnalyticsDeskPanel) — ground it
      // too, or the analyst answers the posts question from elsewhere.
      const posts = num(data?.totalPosts) ?? 0;
      facts.push({
        label: 'Posts',
        value: formatNumber(posts),
        source: 'Analytics Overview "Posts" card — GET /api/social/analytics/creator',
      });
      // CreatorAnalytics renders this endpoint nested under `overview`;
      // the flat read is kept as a fallback for the endpoint's other shape.
      const reach = num(data?.overview?.totalReach) ?? num(data?.totalReach);
      if (reach !== undefined) {
        facts.push({
          label: 'Total Reach',
          value: formatNumber(reach),
          source: 'Analytics Overview "Total Reach" card — GET /api/social/analytics/creator',
        });
      } else {
        unreadable.push('Total Reach (GET /api/social/analytics/creator)');
      }
      const rate = num(data?.overview?.engagementRate) ?? num(data?.engagementRate);
      if (rate !== undefined) {
        facts.push({
          label: 'Engagement Rate',
          value: `${rate.toFixed(1)}%`,
          source: 'Analytics Overview "Engagement Rate" card — GET /api/social/analytics/creator',
        });
      } else {
        unreadable.push('Engagement Rate (GET /api/social/analytics/creator)');
      }
    } catch {
      unreadable.push('Posts (GET /api/social/analytics/creator)');
      unreadable.push('Total Reach (GET /api/social/analytics/creator)');
      unreadable.push('Engagement Rate (GET /api/social/analytics/creator)');
    }
  } else {
    unreadable.push('Followers (needs the signed-in profile)');
    unreadable.push('Posts (needs the signed-in profile)');
    unreadable.push('Total Reach (needs the signed-in profile)');
    unreadable.push('Engagement Rate (needs the signed-in profile)');
  }

  // Total DTUs leads: it is the account question the analyst got wrong.
  facts.sort((a, b) => {
    if (a.label === 'Total DTUs') return -1;
    if (b.label === 'Total DTUs') return 1;
    return 0;
  });

  return { facts, unreadable };
}

/**
 * ConKay (Review 3 F2 — the origin-labelling rule's sharpest instance):
 * arriving with ?context=conkay, the analyst denied the user's open study
 * existed and quoted an ENGINEERING frame DTU from the shared store as
 * "the most recent FEA result". The reads below mirror the workspace's
 * own calls (useConKayWorkspace.reload / the Models rail), so "current
 * model" and "most recent result" answer from the study itself.
 */
async function fetchConkayFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];
  const STUDY_SOURCE = 'ConKay workspace study — POST /api/lens/run engineering.beamStudy-get';

  try {
    const r = await lensRun<{ study: Record<string, unknown> | null }>('engineering', 'beamStudy-get', {});
    if (r.data?.ok === false) {
      unreadable.push('Current study (engineering.beamStudy-get)');
    } else {
      const s = r.data?.result?.study;
      if (!s) {
        facts.push({ label: 'Current study', value: 'No study has been solved or saved in this workspace yet.', source: STUDY_SOURCE });
      } else {
        const dims = (s.dims ?? {}) as Record<string, unknown>;
        const mat = (s.materialInfo ?? {}) as { label?: string };
        const sum = (s.summary ?? {}) as Record<string, unknown>;
        const dimLine = ['length', 'height', 'flangeWidth', 'flangeThickness', 'webThickness']
          .map((k) => num(dims[k])).filter((v) => v !== undefined);
        facts.push({
          label: 'Current study',
          value: `“${String(s.name || 'I-beam study')}” — ${dimLine.length === 5 ? `L ${dimLine[0]} mm, D ${dimLine[1]} mm, W ${dimLine[2]} mm, t_f ${dimLine[3]} mm, t_w ${dimLine[4]} mm, ` : ''}${String(s.support || '')}, point load ${num(s.loadN) !== undefined ? `${(num(s.loadN)! / 1000).toFixed(1)} kN` : '—'}, material ${mat.label || String(s.material || '')}`,
          source: STUDY_SOURCE,
        });
        const stress = num(sum.maxStressMPa), defl = num(sum.maxDeflectionMm), util = num(sum.utilization), sf = num(sum.safetyFactor);
        if (stress !== undefined && defl !== undefined && util !== undefined) {
          facts.push({
            label: 'Most recent FEA result',
            value: `max stress ${stress.toFixed(1)} MPa, deflection ${defl.toFixed(3)} mm, utilization ${(util * 100).toFixed(1)}%${sf !== undefined ? `, safety factor ${sf.toFixed(2)}` : ''}${typeof sum.pass === 'boolean' ? (sum.pass ? ', within yield' : ', EXCEEDS yield') : ''} (job ${String(s.jobId || '—')})`,
            source: STUDY_SOURCE,
          });
        }
        facts.push({
          label: 'Kept as a card',
          value: s.dtuId ? String(s.dtuId) : 'Not kept — the current study has not been kept as a DTU.',
          source: STUDY_SOURCE,
        });
      }
    }
  } catch {
    unreadable.push('Current study (engineering.beamStudy-get)');
  }

  try {
    const r = await lensRun<{ parts: Array<{ name?: string }> }>('engineering', 'listParts', {});
    if (r.data?.ok === false) {
      unreadable.push('Saved models (engineering.listParts)');
    } else {
      const parts = r.data?.result?.parts ?? [];
      const names = parts.slice(0, 5).map((p) => `“${String(p?.name || '')}”`).filter((n) => n !== '“”');
      facts.push({
        label: 'Saved models',
        value: parts.length === 0 ? 'None saved yet.' : `${parts.length} saved${names.length ? `: ${names.join(', ')}${parts.length > names.length ? ', …' : ''}` : ''}`,
        source: 'ConKay Models rail — POST /api/lens/run engineering.listParts',
      });
    }
  } catch {
    unreadable.push('Saved models (engineering.listParts)');
  }

  return {
    facts,
    unreadable,
    lensLabel: 'ConKay',
    rule:
      'Rule: the user\'s current model and most recent FEA result are the study facts above — answer those questions ONLY from them, and name the source you used. '
      + 'The DTU store is shared across lenses: a record found there (for example an Engineering frame or simulation) is NOT the user\'s ConKay study, even when it is the newest record. '
      + 'If you cite a store record, name the lens it came from. If a value is not listed above, say the surface doesn\'t give you that — never estimate or invent one.',
  };
}

async function fetchUxSuiteFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];
  const CATALOG_SOURCE = 'UX Suite Component Workbench catalog — POST /api/lens/run ux-suite.catalog';
  const FAVOURITES_SOURCE = 'UX Suite Component Workbench starred list — POST /api/lens/run ux-suite.favourites-list';

  // Mirror the workbench's own load (ComponentWorkbench): the same two
  // calls, the same success test (r.data?.ok && r.data.result), the same
  // fields it renders — the catalog's component/group counts and the
  // caller's starred names. Nothing else is quoted.
  try {
    const r = await lensRun<{
      components?: unknown[];
      groups?: Array<{ id?: string; label?: string; count?: number }>;
      source?: string;
    }>('ux-suite', 'catalog', {});
    if (r.data?.ok === false || !r.data?.result) {
      unreadable.push('Component catalog (ux-suite.catalog)');
    } else {
      const components = Array.isArray(r.data.result.components) ? r.data.result.components : [];
      const groups = Array.isArray(r.data.result.groups) ? r.data.result.groups : [];
      const groupLine = groups
        .map((g) => `${String(g?.label || g?.id || '')} ${num(g?.count) ?? 0}`)
        .filter((s) => s.trim() !== '')
        .join(', ');
      facts.push({
        label: 'Catalogued components',
        value: `${components.length} components across ${groups.length} groups${groupLine ? ` — ${groupLine}` : ''}`,
        source: CATALOG_SOURCE,
      });
      const source = typeof r.data.result.source === 'string' ? r.data.result.source : '';
      if (source) {
        facts.push({ label: 'Catalog source', value: source, source: CATALOG_SOURCE });
      }
    }
  } catch {
    unreadable.push('Component catalog (ux-suite.catalog)');
  }

  try {
    const r = await lensRun<{ favourites?: string[] }>('ux-suite', 'favourites-list', {});
    if (r.data?.ok === false || !r.data?.result) {
      unreadable.push('Starred components (ux-suite.favourites-list)');
    } else {
      const favourites = Array.isArray(r.data.result.favourites) ? r.data.result.favourites : [];
      const names = favourites.slice(0, 5).map((n) => `“${String(n)}”`);
      facts.push({
        label: 'Your starred components',
        value: favourites.length === 0
          ? 'None starred yet.'
          : `${favourites.length} starred${names.length ? `: ${names.join(', ')}${favourites.length > names.length ? ', …' : ''}` : ''}`,
        source: FAVOURITES_SOURCE,
      });
    }
  } catch {
    unreadable.push('Starred components (ux-suite.favourites-list)');
  }

  return {
    facts,
    unreadable,
    lensLabel: 'UX Suite',
    rule:
      'Rule: answer questions about this lens ONLY from the facts above, and name the source you used. ' +
      'The catalog is the workbench\'s live component directory — component counts, group counts, and the ' +
      'user\'s starred components are the figures above, exactly as stated. If a value is not listed above, ' +
      'say the surface doesn\'t give you that — never estimate or invent a number.',
  };
}

/**
 * Defense facts (FIX-defense-006) — the Ask from Defense answered with
 * generic web-search results because the analyst had a context label and
 * none of the lens's readiness inputs. The reads mirror the Defense
 * surface's own DashboardStats verbatim (the same four lensRun boards,
 * the same success test — data.ok with a result), which are exactly the
 * readiness inputs the ticket names.
 */
async function fetchDefenseFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  const [assetsR, threatsR, personnelR, supplyR] = await Promise.all([
    lensRun('defense', 'asset-rollup', {}).catch(() => null),
    lensRun('defense', 'threat-board', {}).catch(() => null),
    lensRun('defense', 'personnel-roster', {}).catch(() => null),
    lensRun('defense', 'supply-board', {}).catch(() => null),
  ]);

  const assets = assetsR?.data?.ok ? (assetsR.data.result as Record<string, unknown> | undefined) : undefined;
  const fleetReadiness = num(assets?.fleetReadiness);
  const inService = num(assets?.inService);
  const assetsTotal = num(assets?.total);
  if (fleetReadiness !== undefined && inService !== undefined && assetsTotal !== undefined) {
    const availability = num(assets?.availabilityPct);
    facts.push({
      label: 'Fleet readiness',
      value: `${formatNumber(fleetReadiness)}% across ${formatNumber(inService)} in-service assets (${formatNumber(assetsTotal)} total${availability !== undefined ? `, ${formatNumber(availability)}% available` : ''})`,
      source: 'Defense Dashboard stats — defense.asset-rollup',
    });
  } else unreadable.push('the asset rollup');

  const threats = threatsR?.data?.ok ? (threatsR.data.result as Record<string, unknown> | undefined) : undefined;
  const threatsTotal = num(threats?.total);
  if (threatsTotal !== undefined) {
    const highest = typeof threats?.highestSeverity === 'string' ? threats.highestSeverity : 'none';
    const activeWatch = num(threats?.activeWatch);
    facts.push({
      label: 'Threat picture',
      value: `${formatNumber(threatsTotal)} tracked threats — highest severity ${highest}${activeWatch !== undefined ? `, ${formatNumber(activeWatch)} on active watch` : ''}`,
      source: 'Defense Dashboard stats — defense.threat-board',
    });
  } else unreadable.push('the threat board');

  const personnel = personnelR?.data?.ok ? (personnelR.data.result as Record<string, unknown> | undefined) : undefined;
  const rosterTotal = num(personnel?.total);
  if (rosterTotal !== undefined) {
    const deployable = num(personnel?.deployable);
    facts.push({
      label: 'Personnel',
      value: `${formatNumber(rosterTotal)} on the roster${deployable !== undefined ? `, ${formatNumber(deployable)} available to deploy` : ''}`,
      source: 'Defense Dashboard stats — defense.personnel-roster',
    });
  } else unreadable.push('the personnel roster');

  const supply = supplyR?.data?.ok ? (supplyR.data.result as Record<string, unknown> | undefined) : undefined;
  const supplyTotal = num(supply?.total);
  if (supplyTotal !== undefined) {
    const openCount = num(supply?.openCount);
    const fulfillment = num(supply?.fulfillmentPct);
    facts.push({
      label: 'Supply',
      value: `${formatNumber(supplyTotal)} supply requests${openCount !== undefined ? ` — ${formatNumber(openCount)} open` : ''}${fulfillment !== undefined ? `, fulfillment ${formatNumber(fulfillment)}%` : ''}`,
      source: 'Defense Dashboard stats — defense.supply-board',
    });
  } else unreadable.push('the supply board');

  return {
    facts,
    unreadable,
    lensLabel: 'Defense',
    rule:
      'Rule: answer questions about Defense readiness ONLY from the facts above, and name the source you used. ' +
      'If a readiness input is not listed above, say the Defense surface doesn\'t give you that right now — never ' +
      'describe readiness, threats, personnel, or supply from general knowledge or web results.',
  };
}

/**
 * Attention facts (FIX-attention-005, grounding leg) — the Ask from
 * Attention punted ("Which lens are you looking at?") because the analyst
 * had a label and none of the lens's live state. The reads mirror the
 * Attention desks' own calls: the attention status (the Focus desk), and
 * the thread list (the Threads desk), read the way AttentionThreads
 * reads them.
 */
async function fetchAttentionFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  const statusR = await lensRun('attention', 'status', {}).catch(() => null);
  const status = statusR?.data?.ok ? (statusR.data.result as Record<string, unknown> | undefined) : undefined;
  if (status && typeof status === 'object') {
    const activeThreads = Array.isArray(status.activeThreads)
      ? status.activeThreads.length
      : num(status.activeThreads);
    const queue = num(status.queueLength) ?? num(status.queueDepth);
    const stats = status.stats as Record<string, unknown> | undefined;
    const completed = num(stats?.threadsCompleted) ?? num(status.totalCompleted);
    const focus = typeof status.focus === 'string' ? status.focus : undefined;
    if (activeThreads !== undefined || queue !== undefined) {
      facts.push({
        label: 'Attention state',
        value: `${formatNumber(activeThreads ?? 0)} active threads, ${formatNumber(queue ?? 0)} queued${focus ? ` — current focus: ${focus}` : ''}${completed !== undefined ? `, ${formatNumber(completed)} completed` : ''}`,
        source: 'Attention Focus desk — attention.status',
      });
    }
  }
  if (facts.length === 0) unreadable.push('the attention status');

  const threadsR = await lensRun('attention', 'list_threads', {}).catch(() => null);
  const threadsData = threadsR?.data?.ok ? threadsR.data.result : undefined;
  const threads = Array.isArray(threadsData)
    ? threadsData
    : ((threadsData as { threads?: unknown[] } | undefined)?.threads ?? []);
  const top = threads[0] as Record<string, unknown> | undefined;
  const topDesc = typeof top?.description === 'string' ? top.description : undefined;
  if (topDesc) {
    facts.push({
      label: 'Top thread',
      value: topDesc,
      source: 'Attention Threads desk — attention.list_threads',
    });
  }

  return {
    facts,
    unreadable,
    lensLabel: 'Attention',
    rule:
      'Rule: answer questions about the Attention lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Attention lens — never ask which lens the user means when the facts above are ' +
      'present. If a value is not listed above, say the Attention surface doesn\'t give you that right now.',
  };
}

/**
 * Grounding facts (finding 9, FIX-grounding-005) — the Ask from Grounding
 * answered about the wrong lens because the analyst had a label and none
 * of the lens's live state: no provider existed for grounding, so the
 * facts block was empty and the model answered from general knowledge.
 * The read mirrors the surface's own call: the Fact Grounding Workbench
 * reads auditTrail with { limit: 100 } for its verification audit trail.
 */
async function fetchGroundingFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  const trailR = await lensRun('grounding', 'auditTrail', { limit: 100 }).catch(() => null);
  const trail = trailR?.data?.ok ? (trailR.data.result as Record<string, unknown> | undefined) : undefined;
  if (trail && typeof trail === 'object') {
    const totalChecks = num(trail.totalChecks);
    const stats = trail.stats as Record<string, unknown> | undefined;
    const distribution = stats?.verdictDistribution as Record<string, number> | undefined;
    const avgProb = num(stats?.avgProbabilityTrue);
    const distText = distribution
      ? Object.entries(distribution).map(([v, n]) => `${v}: ${formatNumber(n)}`).join(', ')
      : undefined;
    if (totalChecks !== undefined || distText) {
      facts.push({
        label: 'Grounding checks',
        value: `${formatNumber(totalChecks ?? 0)} checks recorded${distText ? ` — verdicts: ${distText}` : ''}${avgProb !== undefined ? ` — average probability true: ${avgProb}` : ''}`,
        source: 'Grounding audit trail — grounding.auditTrail',
      });
    }
    const checks = Array.isArray(trail.checks) ? trail.checks : [];
    const latest = checks[0] as Record<string, unknown> | undefined;
    const latestClaim = typeof latest?.claim === 'string' ? latest.claim : undefined;
    const latestVerdict = typeof latest?.verdict === 'string' ? latest.verdict : undefined;
    if (latestClaim) {
      facts.push({
        label: 'Most recent check',
        value: `"${latestClaim}" — verdict: ${latestVerdict ?? 'unrecorded'}`,
        source: 'Grounding audit trail — grounding.auditTrail',
      });
    }
  }
  if (facts.length === 0) unreadable.push('the grounding audit trail');

  return {
    facts,
    unreadable,
    lensLabel: 'Grounding',
    rule:
      'Rule: answer questions about the Grounding lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Grounding lens — never ask which lens the user means when the facts above are ' +
      'present, and never answer about another lens. If a value is not listed above, say the Grounding surface doesn\'t give you that right now.',
  };
}

/**
 * Feed facts (FIX-feed-009, answer leg) — the Ask from Feed answered
 * about another lens because a reused thread's history was the only
 * context the analyst had: the facts block is built for the launch's
 * domain on every send, so these live values are the counterweight.
 * The reads mirror the Feed surface's own timeline hook (useFeedPosts):
 * the For You endpoint's first page, the scheduler's scheduled list,
 * and the caller's bookmark set.
 */
async function fetchFeedFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  try {
    const res = await api.get('/api/social/feed/foryou', { params: { limit: 20, offset: 0 } });
    const posts = (res.data as { posts?: unknown[] } | undefined)?.posts;
    if (Array.isArray(posts)) {
      facts.push({
        label: 'For You timeline',
        value: `${formatNumber(posts.length)} posts on the first page`,
        source: 'Feed timeline — GET /api/social/feed/foryou',
      });
    } else unreadable.push('the For You timeline');
  } catch {
    unreadable.push('the For You timeline');
  }

  try {
    const res = await api.get('/api/social/scheduled');
    const data = res.data as { scheduled?: unknown[]; posts?: unknown[] } | unknown[] | undefined;
    const rows = Array.isArray(data) ? data : (data?.scheduled ?? data?.posts);
    if (Array.isArray(rows)) {
      facts.push({
        label: 'Scheduled posts',
        value: `${formatNumber(rows.length)} scheduled`,
        source: 'Feed scheduler — GET /api/social/scheduled',
      });
    }
  } catch { /* the scheduled count is an extra; its absence is not a decline trigger */ }

  try {
    const res = await api.get('/api/social/bookmarks', { params: { limit: 500 } });
    const data = res.data as unknown[] | { bookmarks?: unknown[]; ids?: unknown[] } | undefined;
    const rows = Array.isArray(data) ? data : (data?.bookmarks ?? data?.ids);
    if (Array.isArray(rows)) {
      facts.push({
        label: 'Bookmarks',
        value: `${formatNumber(rows.length)} bookmarked posts`,
        source: 'Feed bookmarks — GET /api/social/bookmarks',
      });
    }
  } catch { /* as above */ }

  return {
    facts,
    unreadable,
    lensLabel: 'Feed',
    rule:
      'Rule: answer questions about the Feed lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Feed lens and the user\'s own feed state — never describe another lens\'s ' +
      'contents in its place. If a value is not listed above, say the Feed surface doesn\'t give you that right now.',
  };
}

/**
 * Hypothesis facts (FIX-hypothesis-006, answer leg) — the Ask from
 * Hypothesis answered about another lens for the same reason: no facts
 * for the launch's domain. The reads mirror HypothesisLab's own hyp()
 * calls verbatim (hypothesis list + metrics, read off data.result the
 * way the lab reads them), and the average confidence renders exactly
 * as the lab renders it ((avgConfidence * 100).toFixed(0) + '%').
 */
async function fetchHypothesisFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  const metricsR = await lensRun('hypothesis', 'metrics', {}).catch(() => null);
  const metrics = metricsR?.data?.ok ? (metricsR.data.result as Record<string, unknown> | undefined) : undefined;
  const total = num(metrics?.total);
  if (total !== undefined) {
    const byStatus = (metrics?.byStatus ?? {}) as Record<string, unknown>;
    const parts = ['proposed', 'testing', 'confirmed', 'rejected', 'refined', 'archived']
      .map((s) => ({ s, n: num(byStatus[s]) ?? 0 }))
      .filter((p) => p.n > 0)
      .map((p) => `${formatNumber(p.n)} ${p.s}`);
    const avg = num(metrics?.avgConfidence);
    facts.push({
      label: 'Hypotheses',
      value: `${formatNumber(total)} tracked${parts.length ? ` — ${parts.join(', ')}` : ''}${avg !== undefined ? `; average confidence ${(avg * 100).toFixed(0)}%` : ''}`,
      source: 'Hypothesis lab — hypothesis.metrics',
    });
    const factDtus = num(metrics?.factDTUsCreated);
    const rejectionDtus = num(metrics?.rejectionDTUsCreated);
    if (factDtus !== undefined && rejectionDtus !== undefined) {
      facts.push({
        label: 'Outcomes',
        value: `${formatNumber(factDtus)} fact DTUs created, ${formatNumber(rejectionDtus)} rejection DTUs`,
        source: 'Hypothesis lab — hypothesis.metrics',
      });
    }
  } else unreadable.push('the hypothesis metrics');

  const listR = await lensRun('hypothesis', 'list', {}).catch(() => null);
  const listData = listR?.data?.ok ? listR.data.result : undefined;
  const rows = Array.isArray(listData) ? listData : ((listData as { hypotheses?: unknown[] } | undefined)?.hypotheses ?? []);
  const first = rows[0] as { machine?: { hypothesis?: { statement?: unknown; status?: unknown } } } | undefined;
  const statement = typeof first?.machine?.hypothesis?.statement === 'string' ? first.machine.hypothesis.statement : undefined;
  if (statement) {
    facts.push({
      label: 'Most recent hypothesis',
      value: statement,
      source: 'Hypothesis lab — hypothesis.list',
    });
  }

  return {
    facts,
    unreadable,
    lensLabel: 'Hypothesis',
    rule:
      'Rule: answer questions about the Hypothesis lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Hypothesis lens — never describe another lens\'s contents in its place. ' +
      'If a value is not listed above, say the Hypothesis surface doesn\'t give you that right now.',
  };
}

/**
 * Physics facts (FIX-physics-006, answer leg) — the Ask from Physics
 * answered about the Materials lens for the same reason as hypothesis:
 * no facts for the launch's domain. The reads mirror PhysicsLab's own
 * calls verbatim (scene-list + curriculum-list, read off data.result
 * the way the lab reads them). A successful empty list is a real 0
 * fact — the lab itself renders "No saved scenes yet." for it.
 */
async function fetchPhysicsFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  const scenesR = await lensRun('physics', 'scene-list', {}).catch(() => null);
  const scenesData = scenesR?.data?.ok ? scenesR.data.result : undefined;
  const scenes = (scenesData as { scenes?: unknown[] } | undefined)?.scenes;
  if (Array.isArray(scenes)) {
    const names = scenes
      .map((s) => (s as { name?: unknown })?.name)
      .filter((n): n is string => typeof n === 'string' && n.length > 0);
    facts.push({
      label: 'Saved scenes',
      value: `${formatNumber(scenes.length)} saved${names.length ? ` — ${names.slice(0, 5).join(', ')}${names.length > 5 ? ', …' : ''}` : ''}`,
      source: 'Physics lab — physics.scene-list',
    });
  } else unreadable.push('the saved scenes');

  const modulesR = await lensRun('physics', 'curriculum-list', {}).catch(() => null);
  const modulesData = modulesR?.data?.ok ? modulesR.data.result : undefined;
  const modules = (modulesData as { modules?: unknown[] } | undefined)?.modules;
  if (Array.isArray(modules)) {
    const titles = modules
      .map((m) => (m as { title?: unknown })?.title)
      .filter((t): t is string => typeof t === 'string' && t.length > 0);
    facts.push({
      label: 'Curriculum modules',
      value: `${formatNumber(modules.length)} guided labs${titles.length ? ` — ${titles.slice(0, 5).join(', ')}${titles.length > 5 ? ', …' : ''}` : ''}`,
      source: 'Physics lab — physics.curriculum-list',
    });
  } else unreadable.push('the curriculum modules');

  return {
    facts,
    unreadable,
    lensLabel: 'Physics',
    rule:
      'Rule: answer questions about the Physics lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Physics lens — never describe another lens\'s contents in its place. ' +
      'If a value is not listed above, say the Physics surface doesn\'t give you that right now.',
  };
}

async function fetchDtusFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  // FIX-dtus-006: the DTU Browser's tier filter exposes FOUR tiers, but
  // Ask under dtus context had no grounded facts at all, so its tier
  // answer named Regular/MEGA/HYPER and omitted Shadow. The vocabulary
  // fact is the Browser's own (BrowserPanel's filter list + the store's
  // tier semantics), stated whole so a tier question can be answered
  // from the lens's own data.
  facts.push({
    label: 'DTU tiers',
    value:
      'Regular, MEGA, HYPER and Shadow — every tier the DTU Browser filter offers. ' +
      'Regular: a DTU as authored. MEGA: a compressed consolidation of Regular DTUs. ' +
      'HYPER: a consolidation of MEGAs. Shadow: working DTUs that start as shadows and ' +
      'promote through governance; they are held out of the vault/corpus lists.',
    source: 'DTU Browser tier filter — GET /api/dtus/paginated',
  });

  const TIERS = ['regular', 'mega', 'hyper', 'shadow'] as const;
  const counts: string[] = [];
  let countsReadable = true;
  for (const tier of TIERS) {
    // The Browser's own read (apiHelpers.dtus.paginated), one per tier.
    const res = await apiHelpers.dtus.paginated({ limit: 1, offset: 0, scope: 'mine', tier }).catch(() => null);
    const data = res?.data as { total?: number; pagination?: { total?: number } } | undefined;
    const total = num(data?.total) ?? num(data?.pagination?.total);
    if (total === undefined) { countsReadable = false; break; }
    counts.push(`${formatNumber(total)} ${tier}`);
  }
  if (countsReadable) {
    facts.push({
      label: 'Your DTUs by tier',
      value: counts.join(', '),
      source: 'DTU Browser — GET /api/dtus/paginated (scope mine, per tier)',
    });
  } else unreadable.push('the per-tier DTU counts');

  return {
    facts,
    unreadable,
    lensLabel: 'DTUs',
    rule:
      'Rule: answer questions about the DTUs lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the DTUs lens — never describe another lens\'s contents in its place. ' +
      'The tier list above is complete: never present a subset of the tiers as the whole set. ' +
      'If a value is not listed above, say the DTUs surface doesn\'t give you that right now.',
  };
}

/**
 * Goals facts (FIX-goals-001) — the Ask from Goals had no facts
 * provider at all, so with a goal saved and reload-verified in the
 * lens's own store, the assistant still answered the family default
 * "You don't have any goals saved yet". The read mirrors the Goals
 * list's own call verbatim (GoalsListPanel via useLensData:
 * GET /api/lens/goals?type=goal&limit=200), including its derivation
 * (goal fields live on item.data; the panel spreads data over the
 * item). A genuinely empty store yields the grounded fact "0" —
 * the assistant's empty answer is then true and cited, not default.
 */
async function fetchGoalsFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  try {
    const res = await api.get('/api/lens/goals?type=goal&limit=200');
    const items = (res.data?.artifacts ?? []) as Array<{
      title?: string;
      data?: { title?: string; status?: string; category?: string; targetDate?: string; progress?: number };
      meta?: { status?: string };
    }>;
    const goals = items.map((item) => ({
      title: item.data?.title || item.title || 'Untitled goal',
      status: item.data?.status || item.meta?.status || 'active',
      category: item.data?.category || '',
      targetDate: item.data?.targetDate || '',
      progress: typeof item.data?.progress === 'number' ? item.data.progress : undefined,
    }));
    const active = goals.filter((g) => g.status === 'active');
    const completed = goals.filter((g) => g.status === 'completed');
    facts.push({
      label: 'Goals saved',
      value: `${formatNumber(goals.length)} — ${formatNumber(active.length)} active, ${formatNumber(completed.length)} completed`,
      source: 'Goals list — GET /api/lens/goals?type=goal',
    });
    if (active.length > 0) {
      facts.push({
        label: 'Active goals',
        value: active
          .slice(0, 5)
          .map((g) => `${g.title}${g.category ? ` (${g.category}` : ''}${g.targetDate ? `${g.category ? ' · ' : ' ('}target ${g.targetDate}` : ''}${g.category || g.targetDate ? ')' : ''}${g.progress !== undefined ? ` — ${g.progress}%` : ''}`)
          .join('; '),
        source: 'Goals list — GET /api/lens/goals?type=goal',
      });
    }
  } catch {
    unreadable.push('the goals list (GET /api/lens/goals?type=goal)');
  }

  return {
    facts,
    unreadable,
    lensLabel: 'Goals',
    rule:
      'Rule: answer questions about the Goals lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Goals lens and the user\'s own saved goals — never describe another lens\'s ' +
      'contents in its place. If a value is not listed above, say the Goals surface doesn\'t give you that right now.',
  };
}

/**
 * Concord Link Frontier facts (FIX-concord-link-frontier-009) — the Ask
 * under this lens had no facts provider at all, so with the cross-world
 * feed and the royalty ledger both visible in the lens, the assistant
 * still answered that it could not confirm the feed contents and that
 * no royalty fields were returned. The reads mirror the CrossWorldFeed
 * surface's own calls verbatim (same endpoints, same limit/window, same
 * derivations — events/worlds, flows/totalRoyaltyCC with the surface's
 * cc() formatting), so the facts are the numbers the panels show. A
 * genuinely empty window yields the grounded fact "0" — the assistant's
 * empty answer is then true and cited, not a decline.
 */
async function fetchConcordLinkFrontierFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  // The surface's own cc() (CrossWorldFeed): rounds to cents, en-US.
  const cc = (n: number): string => (Math.round(n * 100) / 100).toLocaleString('en-US');
  const kindLabel = (kind: string): string => kind.replace(/:/g, ' · ').replace(/-/g, ' ');

  try {
    // The feed card's verbatim call (CrossWorldFeed): public, limit 30,
    // 24-hour window; derivation `events: Array.isArray(body.events) ?
    // body.events : [], worlds: body.worlds || 0`.
    const res = await fetch('/api/cross-world/feed?limit=30&sinceMs=86400000', { credentials: 'omit' });
    if (!res.ok) throw new Error(`feed answered ${res.status}`);
    const body = (await res.json().catch(() => null)) as
      | { ok?: boolean; events?: Array<{ kind?: string; worldId?: string; summary?: string }>; worlds?: number }
      | null;
    if (!body?.ok) throw new Error('feed did not answer ok');
    const events = Array.isArray(body.events) ? body.events : [];
    const worlds = body.worlds || 0;
    facts.push({
      label: 'Cross-world feed',
      value:
        events.length === 0
          ? `No cross-world events in the last 24 hours (${formatNumber(worlds)} world${worlds === 1 ? '' : 's'} in the window)`
          : `${formatNumber(events.length)} events across ${formatNumber(worlds)} world${worlds === 1 ? '' : 's'} in the last 24 hours: ` +
            events
              .map((e) => `${kindLabel(e.kind || '')} in ${e.worldId || 'unknown world'} — ${e.summary || ''}`)
              .join('; '),
      source: 'Concord Link Frontier "Cross-world feed" section — GET /api/cross-world/feed',
    });
  } catch {
    unreadable.push('the cross-world feed (GET /api/cross-world/feed)');
  }

  try {
    // The royalty card's verbatim call (CrossWorldFeed): signed-in,
    // limit 20, 24-hour window; derivation `flows: Array.isArray(
    // body.flows) ? body.flows : [], totalRoyaltyCC: body.totalRoyaltyCC
    // || 0`. A 401 is the surface's own signed-out state, not a zero.
    const res = await fetch('/api/cross-world/royalty-flow?limit=20&sinceMs=86400000', { credentials: 'include' });
    if (res.status === 401) {
      unreadable.push('Royalty flow — signed out (GET /api/cross-world/royalty-flow)');
    } else {
      if (!res.ok) throw new Error(`royalty-flow answered ${res.status}`);
      const body = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            flows?: Array<{
              citationId?: string;
              parentTitle?: string | null;
              parentDtuId?: string;
              parentWorldId?: string;
              childTitle?: string | null;
              childDtuId?: string;
              childWorldId?: string;
              amountCC?: number;
            }>;
            totalRoyaltyCC?: number;
          }
        | null;
      if (!body?.ok) throw new Error('royalty-flow did not answer ok');
      const flows = Array.isArray(body.flows) ? body.flows : [];
      const total = body.totalRoyaltyCC || 0;
      facts.push({
        label: 'Royalty flow',
        value:
          `${cc(total)} CC across ${formatNumber(flows.length)} cross-world citation${flows.length === 1 ? '' : 's'} in the last 24 hours` +
          (flows.length > 0
            ? ': ' +
              flows
                .map(
                  (f) =>
                    `${f.childTitle || f.childDtuId || 'unknown'} (${f.childWorldId || 'unknown world'}) cites ` +
                    `${f.parentTitle || f.parentDtuId || 'unknown'} (${f.parentWorldId || 'unknown world'}) — ${cc(f.amountCC || 0)} CC`,
                )
                .join('; ')
            : ''),
        source: 'Concord Link Frontier "Royalty flow" section — GET /api/cross-world/royalty-flow',
      });
    }
  } catch {
    unreadable.push('the royalty ledger (GET /api/cross-world/royalty-flow)');
  }

  return {
    facts,
    unreadable,
    lensLabel: 'Concord Link Frontier',
    rule:
      'Rule: answer questions about the Concord Link Frontier lens ONLY from the facts above, and name the source you used. ' +
      'You are answering about the Concord Link Frontier lens — never describe another lens\'s contents in its place. ' +
      'If a value is not listed above, say the Concord Link Frontier surface doesn\'t give you that right now.',
  };
}

/**
 * Lattice facts (FIX-lattice-004) — the Ask from Lattice had no facts
 * provider at all, so the answering model described the lens from the
 * bare label plus its system-category/drift-monitor vocabulary and
 * called it "Concord's coherence monitor — a system-health dashboard"
 * in both methods. The lens's own vocabulary is brain self-training
 * (page header: "Lattice — brain self-training / consent corpus
 * operator desk"; manifest: "the brain self-training dashboard").
 * The reads mirror the surface's own calls verbatim: corpus stats
 * (OverviewPanel), the viewer's own consent (ConsentPanel), per-brain
 * stats + active models (BrainsPanel), drift alerts (AuditAndDrift).
 * Corpus totals are platform-wide across every creator (FIX-lattice-010)
 * and are named so, never read as the viewer's own corpus.
 */
async function fetchLatticeFacts(): Promise<LensFactsResult> {
  const facts: AccountFact[] = [];
  const unreadable: string[] = [];

  try {
    const res = await api.get('/api/lattice/corpus/stats');
    const data = res.data as
      | { totals?: { total?: number; consented?: number; ratio?: number }; tables?: Array<{ name?: string }> }
      | undefined;
    const totals = data?.totals;
    const total = num(totals?.total);
    const consented = num(totals?.consented);
    const ratio = num(totals?.ratio);
    if (total === undefined || consented === undefined || ratio === undefined) {
      unreadable.push('the consent corpus totals (GET /api/lattice/corpus/stats)');
    } else {
      facts.push({
        label: 'Consent corpus — platform-wide totals',
        value:
          `${formatNumber(total)} rows, ${formatNumber(consented)} consented, ` +
          `${(ratio * 100).toFixed(1)}% consent ratio — platform-wide across every creator on this instance, not just your DTUs`,
        source: 'Consent corpus snapshot — GET /api/lattice/corpus/stats',
      });
    }
  } catch {
    unreadable.push('the consent corpus totals (GET /api/lattice/corpus/stats)');
  }

  try {
    const res = await api.get('/api/lattice/corpus/mine');
    const data = res.data as { total?: number; consented?: number; ratio?: number } | undefined;
    const total = num(data?.total);
    const consented = num(data?.consented);
    const ratio = num(data?.ratio);
    if (total === undefined || consented === undefined || ratio === undefined) {
      unreadable.push('your own consent state (GET /api/lattice/corpus/mine)');
    } else {
      facts.push({
        label: 'Your own consent state',
        value:
          `${formatNumber(consented)} of ${formatNumber(total)} of your DTUs consented, ` +
          `${(ratio * 100).toFixed(1)}% consent ratio`,
        source: 'Consent tab — GET /api/lattice/corpus/mine',
      });
    }
  } catch {
    unreadable.push('your own consent state (GET /api/lattice/corpus/mine)');
  }

  try {
    const res = await api.get('/api/brains/stats');
    const data = res.data as
      | { brains?: Array<{ brainId?: string; total?: number; positive?: number; consented?: number; pending?: number }> }
      | undefined;
    const brains = Array.isArray(data?.brains) ? data!.brains : null;
    if (!brains) {
      unreadable.push('the per-brain corpus stats (GET /api/brains/stats)');
    } else if (brains.length === 0) {
      facts.push({
        label: 'Brains in training',
        value: '0 — no brains report corpus stats right now',
        source: 'Brains panel — GET /api/brains/stats',
      });
    } else {
      facts.push({
        label: 'Brains in training',
        value: brains
          .map((b) => {
            const total = num(b.total);
            const consented = num(b.consented);
            return `${b.brainId || 'brain'}: ${total === undefined ? '?' : formatNumber(total)} rows` +
              `${consented === undefined ? '' : `, ${formatNumber(consented)} consented`}`;
          })
          .join('; '),
        source: 'Brains panel — GET /api/brains/stats',
      });
    }
  } catch {
    unreadable.push('the per-brain corpus stats (GET /api/brains/stats)');
  }

  try {
    const res = await api.get('/api/brains/active');
    const data = res.data as { active?: Array<{ brain_id?: string; model_name?: string; eval_score?: number }> } | undefined;
    const active = Array.isArray(data?.active) ? data!.active : null;
    if (!active) {
      unreadable.push('the active models (GET /api/brains/active)');
    } else if (active.length === 0) {
      facts.push({
        label: 'Active models',
        value: '0 — no active model right now',
        source: 'Brains panel — GET /api/brains/active',
      });
    } else {
      facts.push({
        label: 'Active models',
        value: active
          .map((m) => `${m.model_name || 'model'} (${m.brain_id || 'brain'})`)
          .join('; '),
        source: 'Brains panel — GET /api/brains/active',
      });
    }
  } catch {
    unreadable.push('the active models (GET /api/brains/active)');
  }

  try {
    const res = await api.get('/api/lattice/drift-alerts?limit=60');
    const data = res.data as { alerts?: Array<{ type?: string; severity?: string; message?: string; summary?: string }>; total?: number } | undefined;
    const alerts = Array.isArray(data?.alerts) ? data!.alerts : null;
    if (!alerts) {
      unreadable.push('the drift-monitor alerts (GET /api/lattice/drift-alerts)');
    } else if (alerts.length === 0) {
      facts.push({
        label: 'Drift-monitor alerts',
        value: '0 — no drift-monitor alerts right now',
        source: 'Audit & drift — GET /api/lattice/drift-alerts',
      });
    } else {
      facts.push({
        label: 'Drift-monitor alerts',
        value: `${formatNumber(alerts.length)} recent — ` +
          alerts.slice(0, 3).map((a) => a.message || a.summary || a.type || 'alert').join('; '),
        source: 'Audit & drift — GET /api/lattice/drift-alerts',
      });
    }
  } catch {
    unreadable.push('the drift-monitor alerts (GET /api/lattice/drift-alerts)');
  }

  return {
    facts,
    unreadable,
    lensLabel: 'Lattice',
    rule:
      'Rule: answer questions about the Lattice lens ONLY from the facts above, and name the source you used. ' +
      'Lattice is Concord\'s brain self-training lens — training runs, consent grants, eval curves, drift scans. ' +
      'Never describe it as a coherence monitor, a system-health dashboard, or any other lens. ' +
      'If a value is not listed above, say the Lattice surface doesn\'t give you that right now.',
  };
}

const PROVIDERS: Record<string, () => Promise<LensFactsResult>> = {
  analytics: fetchAnalyticsFacts,
  conkay: fetchConkayFacts,
  'ux-suite': fetchUxSuiteFacts,
  defense: fetchDefenseFacts,
  attention: fetchAttentionFacts,
  feed: fetchFeedFacts,
  hypothesis: fetchHypothesisFacts,
  dtus: fetchDtusFacts,
  goals: fetchGoalsFacts,
  physics: fetchPhysicsFacts,
  grounding: fetchGroundingFacts,
  'concord-link-frontier': fetchConcordLinkFrontierFacts,
  lattice: fetchLatticeFacts,
};

const DECLINE_RULE =
  'Rule: answer questions about this account ONLY from the facts above, and name the source you used. ' +
  'If a value is not listed above, say the surface doesn\'t give you that — never estimate, ' +
  'never round into an approximation, and never reuse an example or placeholder number. ' +
  'Counts of DTUs retrieved or harvested as conversation context are NOT account totals and must ' +
  'never be quoted as how many DTUs the user has — for that, the only citable figure is the ' +
  'Total DTUs fact above, exactly as stated; do not reconcile it against any other number.';

const CONTEXT_COUNT_RULE =
  'Counts of DTUs retrieved or harvested as conversation context are NOT account totals — ' +
  'never quote one as how many DTUs the user has.';

/**
 * Build the grounded-facts system-prompt block for a chat domain context.
 * Returns '' for domains without a provider (prior behaviour, unchanged).
 * Never throws: a failed read becomes a decline instruction, not a guess.
 */
export async function buildLensFactsBlock(domain: string): Promise<string> {
  const provider = domain ? PROVIDERS[domain] : undefined;
  if (!provider) return '';

  let result: LensFactsResult;
  try {
    result = await provider();
  } catch {
    result = { facts: [], unreadable: ['the lens account data'] };
  }

  const lensLabel = result.lensLabel || 'Analytics';
  if (result.facts.length === 0) {
    return [
      `ACCOUNT FACTS — ${lensLabel} could not be read just now (the live surface did not answer).`,
      'Rule: if the user asks about this account\'s values (DTU counts, citations, followers, reach, totals), ' +
        'say the surface doesn\'t give you that right now — never estimate or invent a number.',
      CONTEXT_COUNT_RULE,
    ].join('\n');
  }

  const lines = [
    `ACCOUNT FACTS — ${lensLabel}, read live from the ${lensLabel} surface just now. ` +
      'These are the account\'s real values; they override any examples, placeholders, ' +
      'or numbers mentioned earlier in this conversation:',
    ...result.facts.map((f) => `- ${f.label}: ${f.value} (source: ${f.source})`),
  ];
  if (result.unreadable.length > 0) {
    lines.push(
      `Not readable just now: ${result.unreadable.join('; ')}. ` +
        'If asked about those, say the surface doesn\'t give you that right now.',
    );
  }
  lines.push(result.rule || DECLINE_RULE);
  return lines.join('\n');
}
