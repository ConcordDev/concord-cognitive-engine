// server/lib/lens-record-store.js
//
// CB-1507 item 6 — record-by-record persistence for lens stores.
//
// Today every lens store (LENS_STATE_KEYS, 293 stores) saves only as
// part of the ONE whole-state snapshot: a store's smallest save unit
// is the entire snapshot, so two writing processes overwrite each
// other's stores whole (the two-writer conflict target, scenario 1).
// This module is the migration machinery: a store can be flipped to
// RECORD-BACKED, after which it persists as individual records in the
// lens_records table — one record per entry of a Map-valued field of
// an object store (record id m:[field,key], with an mf:<field> marker),
// one per other top-level field (f:<field>), one per entry of a
// root-Map store (e:<key>) — each carrying a version and an updated_at.
// Stores written before per-entry splitting hold whole-field f: records
// for their Map fields; they still load, and the first sync replaces
// them with per-entry records under the same version checks.
//
// The diff is THREE-WAY: a saver presents its current store, its own
// last-synced store, and the versions it holds. Only records the
// saver itself changed since its last sync are candidate writes —
// records it never touched are never presented, so a second writer's
// edits to them cannot be overwritten by a stale whole-store save.
// Every candidate write is version-checked against the saver's base.
// A record whose table version has moved since is a CONFLICT: it is
// NOT overwritten, and the conflict is returned to the caller, which
// logs it at error level. There is
// no silent data loss in this layer by construction: the worst case
// is a loud conflict and a stale record, never a quiet overwrite.
// A conflict is reported on the save where it is detected; the
// writer's base then re-anchors to the table's version, so its next
// save converges — the loss, if the operator lets it happen, was
// announced first, at error level, with both versions named.
//
// Which stores are record-backed is RECORD_BACKED_LENS_KEYS below.
// It starts EMPTY — the core changes no behaviour — and batches flip
// stores in small groups, each with a restart-survival test. A store
// not in the set never touches this module. Root Set stores and
// scalar stores persist as a single whole-store record (named bound
// of the core). A Map-valued field of an object store splits per
// entry (see the record id scheme above); a field that is not a Map
// stays one record.

/** Stores flipped to record-backed persistence, batch by batch. */
export const RECORD_BACKED_LENS_KEYS = new Set([
  // Batch 1 (CB-1507 item 6): three object stores whose fields are all
  // Map<userId, X> — calendar, research, message. Non-money, no secret
  // scrubbing. Survival: server/tests/lens-record-batch1.test.js.
  "calendarLens",
  "researchLens",
  "messageLens",
  // Batch 2 (CB-1507 item 6): four more Map-field object stores —
  // fitness, food, eco, thread. Survival:
  // server/tests/lens-record-batch2.test.js. Whiteboard stays on the
  // snapshot: its values carry nested Sets the snapshot round-trips
  // as arrays, which the batch proof cannot cover in the same form.
  "fitnessLens",
  "foodLens",
  "ecoLens",
  "threadLens",
  // Batch 3 (CB-1507 item 6): six more Map-field object stores —
  // agriculture, bio, chat, education, projects, science. Survival:
  // server/tests/lens-record-batch3.test.js.
  "agricultureLens",
  "bioLens",
  "chatLens",
  "educationLens",
  "projectsLens",
  "scienceLens",
  // Batch 4 (CB-1507 item 6): six more Map-field object stores —
  // srs, hypothesis, pets, board, travel, astronomy. Survival:
  // server/tests/lens-record-batch4.test.js.
  "srsLens",
  "hypothesisLens",
  "petsLens",
  "boardLens",
  "travelLens",
  "astronomyLens",
  // Batch 5 (CB-1507 item 6): six more Map-field object stores —
  // cooking, ocean, meditation, philosophy, geology, history.
  // Survival: server/tests/lens-record-batch5.test.js.
  "cookingLens",
  "oceanLens",
  "meditationLens",
  "philosophyLens",
  "geologyLens",
  "historyLens",
  // Batch 6 (CB-1507 item 6): six more stores — photography, poetry,
  // sports, forum (the first mixed-field store: Maps plus one array
  // field), gallery, linguistics. Survival:
  // server/tests/lens-record-batch6.test.js.
  "photographyLens",
  "poetryLens",
  "sportsLens",
  "forumLens",
  "galleryLens",
  "linguisticsLens",
  // Batch 7 (CB-1507 item 6): six more Map-field object stores —
  // animation, goals, household, debate, mining, sync. Survival:
  // server/tests/lens-record-batch7.test.js. (logisticsLens is
  // deferred: its fields are created lazily under scattered string
  // keys, so its field census comes from call sites first.)
  "animationLens",
  "goalsLens",
  "householdLens",
  "debateLens",
  "miningLens",
  "syncLens",
  // Batch 8 (CB-1507 item 6): five more Map-field object stores —
  // wellness, parenting, forestry, landscaping, carpentry. Survival:
  // server/tests/lens-record-batch8.test.js. (veterinaryLens joins
  // logisticsLens on the deferred list: lazy call-site collections.)
  "wellnessLens",
  "parentingLens",
  "forestryLens",
  "landscapingLens",
  "carpentryLens",
  // Batch 9 (CB-1507 item 6): the trades group — masonry, plumbing,
  // electrical (mixed-field: Maps plus a scalar seq), welding, hvac,
  // automotive. Their invoices/payments fields are users' own
  // business records, not Concord money. Survival:
  // server/tests/lens-record-batch9.test.js.
  "masonryLens",
  "plumbingLens",
  "electricalLens",
  "weldingLens",
  "hvacLens",
  "automotiveLens",
  // Batch 10 (CB-1507 item 6): aviation, atlas, energy, answers
  // (Sets as Map values), emergencyServices (a Set as a store
  // field). Survival: server/tests/lens-record-batch10.test.js.
  "aviationLens",
  "atlasLens",
  "energyLens",
  "answersLens",
  "emergencyServicesLens",
  // Batch 11 (CB-1507 item 6): code, physics, creator (its revenue
  // fields are the creator's own off-platform records), graph
  // (mixed-field: Maps plus a scalar error string), engineering,
  // analytics. Survival: server/tests/lens-record-batch11.test.js.
  "codeLens",
  "physicsLens",
  "creatorLens",
  "graphLens",
  "engineeringLens",
  "analyticsLens",
  // Batch 12 (CB-1507 item 6): defense, ml, metalearning, debug,
  // lock, disputes (mixed-field: Maps plus a scalar seq). None is
  // in SNAPSHOT_STORE_CAPS or MONEY_SNAPSHOT_KEYS; the record layer
  // splits the post-cap, post-scrub serialized envelope. Survival:
  // server/tests/lens-record-batch12.test.js.
  "defenseLens",
  "mlLens",
  "metalearningLens",
  "debugLens",
  "lockLens",
  "disputesLens",
  // Batch 13 (CB-1507 item 6): classroom, hr, marketing, diy,
  // events. Survival: server/tests/lens-record-batch13.test.js.
  // (nonprofitLens and homeImprovementLens join the lazy deferred
  // group: dynamic key helpers, call-site field sets.)
  "classroomLens",
  "hrLens",
  "marketingLens",
  "diyLens",
  "eventsLens",
  // Batch 14 (CB-1507 item 6): feed, timeline (mixed-field: Maps
  // plus a reports array), news, podcast, voice. Survival:
  // server/tests/lens-record-batch14.test.js. (socialLens deferred:
  // its posts map aliases a canonical layer outside the store.)
  "feedLens",
  "timelineLens",
  "newsLens",
  "podcastLens",
  "voiceLens",
  // Batch 15 (CB-1507 item 6): realestate, studio, art, fashion
  // (mixed-field: Maps plus a communityPosts array), music,
  // gameDesign. Survival: server/tests/lens-record-batch15.test.js.
  "realestateLens",
  "studioLens",
  "artLens",
  "fashionLens",
  "musicLens",
  "gameDesignLens",
  // Batch 16 (CB-1507 item 6): legal (its trust fields are the
  // user's own practice ledger records), law, mentalHealth,
  // pharmacy, gov, health. Survival:
  // server/tests/lens-record-batch16.test.js.
  "legalLens",
  "lawLens",
  "mentalHealthLens",
  "pharmacyLens",
  "govLens",
  "healthLens",
  // Batch 17 (CB-1507 item 6): ins (its payments are the user's
  // own agency records; the money store inheritPacts is a separate
  // root key, not part of insLens), privacy, admin (mixed-field:
  // Maps plus a logBuffer array), audit, security. Survival:
  // server/tests/lens-record-batch17.test.js.
  "insLens",
  "privacyLens",
  "adminLens",
  "auditLens",
  "securityLens",
  // Batch 18 (CB-1507 item 6): commandCenter, attention,
  // grounding, invariant. Survival:
  // server/tests/lens-record-batch18.test.js.
  "commandCenterLens",
  "attentionLens",
  "groundingLens",
  "invariantLens",
  // Batch 19 (CB-1507 item 6): collab, repos, docs, database,
  // ops. Survival: server/tests/lens-record-batch19.test.js.
  "collabLens",
  "reposLens",
  "docsLens",
  "databaseLens",
  "opsLens",
  // Batch 20 (CB-1507 item 6): forge, fork (mixed-field: a Map
  // plus a Set held as a store field), lab, legacy, fractal.
  // Survival: server/tests/lens-record-batch20.test.js.
  "forgeLens",
  "forkLens",
  "labLens",
  "legacyLens",
  "fractalLens",
  // Batch 21 (CB-1507 item 6): daily, meta, platform,
  // productivity, reasoning, reflection. Survival:
  // server/tests/lens-record-batch21.test.js.
  "dailyLens",
  "metaLens",
  "platformLens",
  "productivityLens",
  "reasoningLens",
  "reflectionLens",
  // Batch 22 (CB-1507 item 6): root, saved, schema, sensor, sim,
  // space. Survival: server/tests/lens-record-batch22.test.js.
  "rootLens",
  "savedLens",
  "schemaLens",
  "sensorLens",
  "simLens",
  "spaceLens",
  // Batch 23 (CB-1507 item 6): temporal, tools, trades,
  // understanding, urbanPlanning, vote. Survival:
  // server/tests/lens-record-batch23.test.js.
  "temporalLens",
  "toolsLens",
  "tradesLens",
  "understandingLens",
  "urbanPlanningLens",
  "voteLens",
  // Batch 24 (CB-1507 item 6): world, system (mixed-field: Maps
  // plus array fields), tick, queue, observe. Survival:
  // server/tests/lens-record-batch24.test.js.
  "worldLens",
  "systemLens",
  "tickLens",
  "queueLens",
  "observeLens",
  // Batch 25 (CB-1507 item 6): cognition, council (mixed-field:
  // Maps plus an array field), creative, custom, ethics
  // (mixed-field: Maps plus a scalar). Survival:
  // server/tests/lens-record-batch25.test.js.
  "cognitionLens",
  "councilLens",
  "creativeLens",
  "customLens",
  "ethicsLens",
  // Batch 26 (CB-1507 item 6): neuro, organ, paper, quantum,
  // robotics, resonance. Survival:
  // server/tests/lens-record-batch26.test.js.
  "neuroLens",
  "organLens",
  "paperLens",
  "quantumLens",
  "roboticsLens",
  "resonanceLens",
  // Batch 27 (CB-1507 item 6): self, sandbox, supplychain,
  // tournaments, transfer, worldmodel. Survival:
  // server/tests/lens-record-batch27.test.js.
  "selfLens",
  "sandboxLens",
  "supplychainLens",
  "tournamentsLens",
  "transferLens",
  "worldmodelLens",
  // Batch 28 (CB-1507 item 6): agents, alliance (mixed-field:
  // Maps plus a scalar), anon, appMaker, ar, artistry. Survival:
  // server/tests/lens-record-batch28.test.js.
  "agentsLens",
  "allianceLens",
  "anonLens",
  "appMakerLens",
  "arLens",
  "artistryLens",
  // Batch 29 (CB-1507 item 6): bridge (mixed-field: Maps plus a
  // scalar), commonsense, cri, deities, desert, dtus. Survival:
  // server/tests/lens-record-batch29.test.js.
  "bridgeLens",
  "commonsenseLens",
  "criLens",
  "deitiesLens",
  "desertLens",
  "dtusLens",
  // Batch 30 (CB-1507 item 6): experience, goddess, kingdoms,
  // manufacturing, materials, mentorship. Survival:
  // server/tests/lens-record-batch30.test.js.
  "experienceLens",
  "goddessLens",
  "kingdomsLens",
  "manufacturingLens",
  "materialsLens",
  "mentorshipLens",
  // Batch 31 (CB-1507 item 6): metacognition, offline, psyops,
  // suffering, ingest, integrations. Survival:
  // server/tests/lens-record-batch31.test.js.
  "metacognitionLens",
  "offlineLens",
  "psyopsLens",
  "sufferingLens",
  "ingestLens",
  "integrationsLens",
  // Batch 32 (CB-1507 item 6): all, affectMood, con (construction),
  // writing (creative writing), wellnessTherapy. Survival:
  // server/tests/lens-record-batch32.test.js.
  "allLens",
  "affectMood",
  "conLens",
  "writingLens",
  "wellnessTherapy",
  // Batch 33 (CB-1507 item 6): the lazy-census group — field sets
  // censused from call sites (see the batch-33 premise note):
  // logistics, veterinary, consulting, nonprofit,
  // homeImprovement, environment, government. Survival:
  // server/tests/lens-record-batch33.test.js.
  "logisticsLens",
  "veterinaryLens",
  "consultingLens",
  "nonprofitLens",
  "homeImprovementLens",
  "environmentLens",
  "governmentLens",
  // Batch 34 (CB-1507 item 6): the stores whose initializers
  // never surfaced in the sweeps, each verified first-hand —
  // dxPlatform, eventTimeline, expeditionJournal, expertMode,
  // export, film, filmX, import, inference, subWorlds, uxSuite,
  // worldCreator. Survival: server/tests/lens-record-batch34.test.js.
  "dxPlatformLens",
  "eventTimelineLens",
  "expeditionJournalLens",
  "expertModeLens",
  "exportLens",
  "filmLens",
  "filmLensX",
  "importLens",
  "inferenceLens",
  "subWorldsLens",
  "uxSuite",
  "worldCreatorLens",
  // Batch 35 (CB-1507 item 6): whiteboardLens — Sets nested in
  // plain record objects proven through the envelope; the pin is
  // coercion-aware (record path deep-equal to the envelope path).
  // Survival: server/tests/lens-record-batch35.test.js.
  "whiteboardLens",
  // Batch 36 (CB-1507 item 6): root-shape keys, first group —
  // sentinel, crisis, mesh, ghost, companion, seasonal, cobuild
  // root Maps (+ the companion seq scalar), each verified in its
  // domain's state getter. Survival:
  // server/tests/lens-record-batch36.test.js.
  "sentinelCases",
  "sentinelMonitors",
  "sentinelTimeline",
  "sentinelScanConfig",
  "sentinelQueries",
  "sentinelAlerts",
  "crisisPlaybookProgress",
  "crisisTeams",
  "crisisTimelines",
  "crisisAlertAcks",
  "crisisResources",
  "meshNodes",
  "meshMessages",
  "meshQueue",
  "meshSeq",
  "ghostHunts",
  "ghostHistory",
  "ghostRank",
  "companionNotifications",
  "companionPushPrefs",
  "_companionNotifSeq",
  "seasonalChallenges",
  "seasonalCompetitions",
  "cobuildSessions",
  "cobuildTasks",
  "cobuildAnnotations",
  // Batch 37 (CB-1507 item 6): root Maps, second group —
  // crafting, profile roots, mathCAS, genesis, digitalTwins,
  // district, notary, esign, chem, society, standards, dreams,
  // global. Survival: server/tests/lens-record-batch37.test.js.
  "craftingGrids",
  "craftingQueue",
  "craftingHistory",
  "craftingDiscoveries",
  "craftingFavorites",
  "playerProfiles",
  "profileVisitors",
  "_profileVisitorSeq",
  "mathCAS",
  "genesisSavedSearches",
  "digitalTwins",
  "districtSnapshots",
  "notaryRecords",
  "esignLinks",
  "chemStructures",
  "chemLabNotebook",
  "societyCharts",
  "standardsSaved",
  "dreamTags",
  "dreamInterpretations",
  "globalSavedViews",
  // Batch 38 (CB-1507 item 6): the root plain objects — settings,
  // personas, lawEnforcement, game, cognitiveReplay, newsParity,
  // federation (actorKeys omitted upstream in
  // preparePersistedState), telecom, codeQuality. Survival:
  // server/tests/lens-record-batch38.test.js.
  "_settings",
  "_personas",
  "_lawEnforcement",
  "game",
  "cognitiveReplay",
  "newsParity",
  "federation",
  "telecom",
  "codeQuality",
  // Batch 39 (CB-1507 item 6): the money-adjacent lens stores —
  // business records, personal tracking, market/order records;
  // the DB ledger (user_wallets + economy_ledger) is the only
  // balance authority and is untouched (audit Tier M). Survival:
  // server/tests/lens-record-batch39.test.js.
  "accountingLens",
  "cryptoLens",
  "financeLens",
  "marketsLens",
  "marketplaceLens",
  "retailLens",
  "billingLens",
  "blackMarketLens",
  "bountiesLens",
  "marketLens",
  "questmarketLens",
  "servicesLens",
  "sponsorshipLens",
  "walletLens",
  // Batch 40 (CB-1507 item 6): the root money keys + inheritance
  // pair — the MONEY_SNAPSHOT_KEYS stores (secret-scrubbed inside
  // serializeLensState before the split) and the bequest pair.
  // The DB ledger remains the only balance authority (Tier M).
  // Survival: server/tests/lens-record-batch40.test.js.
  "predictionMarkets",
  "inheritPacts",
  "insAms",
  "serviceListings",
  "serviceOrders",
  "inheritanceEstates",
  "inheritanceNotices",
]);

const META_RECORD = "$meta";

/**
 * Split a SERIALIZED store (the shape serializeLensState produces)
 * into records: Map<recordId, dataString>. Record ids carry their
 * shape: "m:[field,key]" for an entry of an object store's Map field
 * (plus an "mf:<field>" marker), "f:<field>" for other object-store
 * fields, "e:<jsonKey>" for root-Map entries, "$root" for a
 * whole-store record (root Set or scalar).
 */
export function splitSerializedStore(serialized) {
  const out = new Map();
  if (serialized === undefined || serialized === null) return out;
  if (typeof serialized === "object" && serialized.__type === "Map" && Array.isArray(serialized.entries)) {
    for (const [k, v] of serialized.entries) {
      out.set(`e:${JSON.stringify(k)}`, JSON.stringify(v));
    }
    return out;
  }
  if (typeof serialized === "object" && !Array.isArray(serialized)) {
    for (const [field, val] of Object.entries(serialized)) {
      // A Map-valued field (the common Map<userId, X> shape) splits one
      // record per entry, so two writers touching different entries of
      // the same field never meet on one record (two-writer scenario 1).
      // The mf: marker keeps an emptied Map field a Map on rejoin.
      if (isSerializedMap(val)) {
        out.set(`mf:${field}`, MAP_FIELD_MARKER);
        for (const [k, v] of val.entries) {
          out.set(`m:${JSON.stringify([field, k])}`, JSON.stringify(v));
        }
        continue;
      }
      out.set(`f:${field}`, JSON.stringify(val));
    }
    return out;
  }
  out.set("$root", JSON.stringify(serialized));
  return out;
}

const MAP_FIELD_MARKER = JSON.stringify({ __type: "Map" });

function isSerializedMap(val) {
  return !!val && typeof val === "object" && val.__type === "Map" && Array.isArray(val.entries);
}

/** The shape a serialized store had, recorded in its $meta row so an
 * EMPTY store rejoins as what it was (an empty root Map must not come
 * back as a plain object — domains hold real Map instances). */
export function serializedStoreShape(serialized) {
  if (serialized && typeof serialized === "object" && serialized.__type === "Map") return "map";
  if (serialized && typeof serialized === "object" && !Array.isArray(serialized)
      && serialized.__type !== "Set") return "object";
  return "root";
}

/** Inverse of splitSerializedStore, guided by the recorded shape. */
export function joinSerializedStore(records, shape = "object") {
  if (records && records.has("$root")) return JSON.parse(records.get("$root"));
  if (shape === "map") {
    const entries = [];
    for (const [id, data] of records || []) {
      if (id.startsWith("e:")) entries.push([JSON.parse(id.slice(2)), JSON.parse(data)]);
    }
    return { __type: "Map", entries };
  }
  const out = {};
  const mapFields = new Map(); // field -> entries, for per-entry Map fields
  for (const [id, data] of records || []) {
    if (id.startsWith("f:")) out[id.slice(2)] = JSON.parse(data);
    else if (id.startsWith("mf:")) {
      const field = id.slice(3);
      if (!mapFields.has(field)) mapFields.set(field, []);
    } else if (id.startsWith("m:")) {
      const [field, key] = JSON.parse(id.slice(2));
      if (!mapFields.has(field)) mapFields.set(field, []);
      mapFields.get(field).push([key, JSON.parse(data)]);
    }
  }
  // Per-entry records win over a legacy whole-field f: record for the
  // same field (a store written before per-entry splitting).
  for (const [field, entries] of mapFields) out[field] = { __type: "Map", entries };
  return out;
}

/**
 * Build the record store over a better-sqlite3-shaped db handle
 * (prepare/run/get/all + exec). Returns null when no db exists — the
 * caller then leaves every store on the snapshot.
 */
export function createLensRecordStore(db, { now = () => new Date().toISOString() } = {}) {
  if (!db) return null;
  db.exec(`
    CREATE TABLE IF NOT EXISTS lens_records (
      store_key TEXT NOT NULL,
      record_id TEXT NOT NULL,
      data TEXT NOT NULL,
      version INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (store_key, record_id)
    );
  `);
  const qRows = db.prepare("SELECT record_id, data, version FROM lens_records WHERE store_key = ?");
  const qInsert = db.prepare("INSERT INTO lens_records (store_key, record_id, data, version, updated_at) VALUES (?, ?, ?, 1, ?)");
  const qUpdate = db.prepare("UPDATE lens_records SET data = ?, version = version + 1, updated_at = ? WHERE store_key = ? AND record_id = ? AND version = ?");
  const qDelete = db.prepare("DELETE FROM lens_records WHERE store_key = ? AND record_id = ? AND version = ?");
  const qMeta = db.prepare("INSERT INTO lens_records (store_key, record_id, data, version, updated_at) VALUES (?, ?, ?, 1, ?) ON CONFLICT(store_key, record_id) DO UPDATE SET data = excluded.data, version = version + 1, updated_at = excluded.updated_at");

  /**
   * Load a store's records + versions, or null when the store has
   * never been record-synced (no $meta row) — the caller then keeps
   * the snapshot copy, which the first sync imports.
   */
  function loadStore(storeKey) {
    const rows = qRows.all(storeKey);
    let meta = null;
    const records = new Map();
    const versions = new Map();
    for (const row of rows) {
      versions.set(row.record_id, row.version);
      if (row.record_id === META_RECORD) {
        try { meta = JSON.parse(row.data); } catch (_e) { meta = {}; }
        continue;
      }
      records.set(row.record_id, row.data);
    }
    if (!meta) return null;
    return { records, versions, shape: typeof meta.shape === "string" ? meta.shape : "object" };
  }

  /**
   * Three-way sync of a serialized store. `base` is the saver's own
   * last-synced state ({ records, versions } — from loadStore or a
   * previous sync's return; an empty base for a first sync). Only
   * records that differ from the saver's own base are candidates;
   * each candidate is version-checked. Returns the new base plus
   * every conflict encountered. Conflicts are never written over.
   */
  function syncStore(storeKey, serialized, base = { records: new Map(), versions: new Map() }) {
    const desired = splitSerializedStore(serialized);
    const baseRecords = base.records || new Map();
    const baseVersions = base.versions || new Map();
    const rows = qRows.all(storeKey);
    const current = new Map(rows.map((r) => [r.record_id, r]));
    const conflicts = [];
    const newRecords = new Map();
    const newVersions = new Map();
    let written = 0;
    let deleted = 0;
    const at = now();

    // Adopt the table's truth for every record the saver did not
    // itself change — including records a foreign writer changed,
    // which this saver must never overwrite from its stale copy.
    for (const [recordId, row] of current) {
      if (recordId === META_RECORD) continue;
      const saverChanged = desired.has(recordId)
        ? baseRecords.get(recordId) !== desired.get(recordId)
        : baseRecords.has(recordId);
      if (!saverChanged) {
        newRecords.set(recordId, row.data);
        newVersions.set(recordId, row.version);
      }
    }

    // Candidate writes: records the saver changed or added.
    for (const [recordId, data] of desired) {
      if (baseRecords.get(recordId) === data) continue; // unchanged by this saver
      const row = current.get(recordId);
      if (!row) {
        if (baseVersions.has(recordId)) {
          conflicts.push({ recordId, baseVersion: baseVersions.get(recordId), foundVersion: null });
          continue;
        }
        qInsert.run(storeKey, recordId, data, at);
        newRecords.set(recordId, data);
        newVersions.set(recordId, 1);
        written++;
        continue;
      }
      const baseV = baseVersions.get(recordId);
      // The table already holds exactly this value (another writer
      // wrote the same thing): adopt it, nothing to write or report.
      if (row.data === data) {
        newRecords.set(recordId, row.data);
        newVersions.set(recordId, row.version);
        continue;
      }
      if (baseV === undefined || baseV !== row.version) {
        conflicts.push({ recordId, baseVersion: baseV ?? null, foundVersion: row.version });
        // Base re-anchors to the table; the saver's divergent value
        // stays a candidate next sync (see the header's rule).
        newRecords.set(recordId, row.data);
        newVersions.set(recordId, row.version);
        continue;
      }
      const res = qUpdate.run(data, at, storeKey, recordId, baseV);
      if (Number(res?.changes || 0) !== 1) {
        conflicts.push({ recordId, baseVersion: baseV, foundVersion: row.version });
        newRecords.set(recordId, row.data);
        newVersions.set(recordId, row.version);
        continue;
      }
      newRecords.set(recordId, data);
      newVersions.set(recordId, baseV + 1);
      written++;
    }

    // Candidate deletes: records in the saver's base, gone from its
    // current store, version-checked like writes.
    for (const recordId of baseRecords.keys()) {
      if (desired.has(recordId)) continue;
      const row = current.get(recordId);
      if (!row) continue; // already gone — nothing to do
      const baseV = baseVersions.get(recordId);
      if (baseV === undefined || baseV !== row.version) {
        conflicts.push({ recordId, baseVersion: baseV ?? null, foundVersion: row.version });
        newRecords.set(recordId, row.data);
        newVersions.set(recordId, row.version);
        continue;
      }
      const res = qDelete.run(storeKey, recordId, baseV);
      if (Number(res?.changes || 0) === 1) deleted++;
      else {
        newRecords.set(recordId, row.data);
        newVersions.set(recordId, row.version);
      }
    }

    qMeta.run(storeKey, META_RECORD, JSON.stringify({ records: desired.size, shape: serializedStoreShape(serialized), at }), at);
    const metaRow = current.get(META_RECORD);
    newVersions.set(META_RECORD, (metaRow?.version || 0) + 1);
    return { written, deleted, conflicts, base: { records: newRecords, versions: newVersions } };
  }

  return { loadStore, syncStore };
}
