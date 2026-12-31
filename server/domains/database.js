// server/domains/database.js
import { guardAnonWrites } from "../lib/lens-authz.js";
import { encryptKeySync, decryptKeySync } from "../lib/byo-crypto.js";
import { testRemotePostgres, runRemoteQuery } from "../lib/db-dial.js";
import { runSelectInChild } from "../lib/sql-copy-runner.js";
export default function registerDatabaseActions(registerLensAction) {
  registerLensAction = guardAnonWrites(registerLensAction); // anonymous callers can read, not write (lib/lens-authz.js)
  // The analysis quartet reads its input from the artifact when one is
  // attached, or from params.input when a panel calls it directly (S8) —
  // same pure functions, two honest input paths.
  registerLensAction("database", "schemaAnalysis", (ctx, artifact, _params) => {
    const tables = (artifact?.data || _params?.input || {}).tables ?? [];
    if (!Array.isArray(tables) || tables.some((t) => !t || typeof t !== "object" || Array.isArray(t)
      || (t.name != null && typeof t.name !== "string")
      || (t.columns != null && !Array.isArray(t.columns))
      || (Array.isArray(t.columns) && t.columns.some((c) => !c || typeof c !== "object" || Array.isArray(c)
        || (c.name != null && typeof c.name !== "string")
        || ["primaryKey", "pk", "foreignKey", "fk", "indexed", "index", "nullable"].some((k) => c[k] != null && typeof c[k] !== "boolean")
        || (c.references != null && typeof c.references !== "string"))))) {
      return { ok: false, error: "tables must be a list of tables with column lists" };
    }
    if (tables.length === 0) return { ok: true, result: { message: "Add tables with columns to analyze schema." } };
    const analyzed = tables.map(t => {
      const cols = t.columns || [];
      const hasPK = cols.some(c => c.primaryKey || c.pk);
      const hasFK = cols.some(c => c.foreignKey || c.fk || c.references);
      const indexed = cols.filter(c => c.indexed || c.index).length;
      return { table: dbScrubText(t.name || ""), columns: cols.length, hasPrimaryKey: hasPK, hasForeignKeys: hasFK, indexedColumns: indexed, nullableColumns: cols.filter(c => c.nullable !== false).length, issues: (!hasPK ? ["Missing primary key"] : []).concat(indexed === 0 && cols.length > 3 ? ["No indexes on large table"] : []) };
    });
    const totalIssues = analyzed.reduce((s, t) => s + t.issues.length, 0);
    return { ok: true, result: { tables: analyzed, totalTables: tables.length, totalColumns: analyzed.reduce((s, t) => s + t.columns, 0), totalIssues, healthScore: Math.max(0, 100 - totalIssues * 15), healthScoreBasis: "heuristic estimate: 100 − 15 per issue, not a measured grade", normalizationTip: tables.length > 10 ? "Consider denormalization for read-heavy tables" : "Schema size is manageable" } };
  });
  registerLensAction("database", "queryOptimize", (ctx, artifact, _params) => {
    const qoInput = artifact?.data || _params?.input || {};
    if (!qoInput || typeof qoInput !== "object" || Array.isArray(qoInput)) {
      return { ok: false, error: "input must be an object with a query" };
    }
    const queryRaw = qoInput.query ?? "";
    if (typeof queryRaw !== "string") return { ok: false, error: "query must be text" };
    const query = queryRaw;
    if (!query) return { ok: true, result: { message: "Provide a SQL query to analyze." } };
    const upper = query.toUpperCase();
    const issues = [];
    if (upper.includes("SELECT *")) issues.push({ issue: "SELECT * usage", fix: "Specify needed columns explicitly", severity: "medium" });
    if (!upper.includes("WHERE") && (upper.includes("UPDATE") || upper.includes("DELETE"))) issues.push({ issue: "UPDATE/DELETE without WHERE", fix: "Add WHERE clause to prevent full-table modification", severity: "critical" });
    if (upper.includes("LIKE '%") || upper.includes("LIKE \"%")) issues.push({ issue: "Leading wildcard in LIKE", fix: "Use full-text search instead — leading wildcards prevent index usage", severity: "high" });
    if ((upper.match(/JOIN/g) || []).length > 3) issues.push({ issue: "Multiple JOINs (>3)", fix: "Consider breaking into subqueries or using CTEs", severity: "medium" });
    if (!upper.includes("LIMIT") && upper.includes("SELECT")) issues.push({ issue: "No LIMIT clause", fix: "Add LIMIT to prevent unbounded result sets", severity: "low" });
    if (upper.includes("ORDER BY") && !upper.includes("INDEX")) issues.push({ issue: "ORDER BY may lack index", fix: "Ensure ORDER BY columns are indexed", severity: "medium" });
    return { ok: true, result: { query: dbScrubText(query).slice(0, 200), gradeBasis: "heuristic estimate from syntax checks, not a measured plan", issues, issueCount: issues.length, grade: issues.length === 0 ? "A" : issues.some(i => i.severity === "critical") ? "F" : issues.length <= 2 ? "B" : "C" } };
  });
  registerLensAction("database", "migrationPlan", (ctx, artifact, _params) => {
    const changes = (artifact?.data || _params?.input || {}).changes ?? [];
    if (!Array.isArray(changes) || changes.some((c) => !c || typeof c !== "object" || Array.isArray(c)
      || ["type", "table", "column", "description"].some((k) => c[k] != null && typeof c[k] !== "string"))) {
      return { ok: false, error: "changes must be a list of change objects with text fields" };
    }
    if (changes.length === 0) return { ok: true, result: { message: "Describe schema changes to generate migration plan." } };
    const steps = changes.map((c, i) => {
      const type = (c.type || "alter").toLowerCase();
      const risk = type === "drop" ? "high" : type === "rename" ? "medium" : type === "add" ? "low" : "medium";
      return { step: i + 1, operation: dbScrubText(type), table: dbScrubText(c.table || ""), column: dbScrubText(c.column || ""), description: dbScrubText(c.description || `${type} ${c.column || ""} on ${c.table}`), risk, reversible: type !== "drop", rollback: type === "add" ? `DROP COLUMN ${dbIdent(c.column, 64)}` : type === "drop" ? "Restore from backup" : `Reverse ${dbScrubText(type)}` };
    });
    const highRisk = steps.filter(s => s.risk === "high").length;
    return { ok: true, result: { steps, totalChanges: steps.length, highRiskChanges: highRisk, recommendation: highRisk > 0 ? "Take backup before migrating — contains destructive changes" : "Migration is safe to proceed", estimatedDowntime: highRisk > 0 ? "1-5 minutes (bench estimate, not measured)" : "Zero (online migration, bench estimate, not measured)" } };
  });
  registerLensAction("database", "indexRecommendation", (ctx, artifact, _params) => {
    const tables = (artifact?.data || _params?.input || {}).tables ?? [];
    const queries = (artifact?.data || _params?.input || {}).queries ?? [];
    if (!Array.isArray(tables) || !Array.isArray(queries)
      || tables.some((x) => !x || typeof x !== "object" || Array.isArray(x))
      || queries.some((q) => !(typeof q === "string" || (q && typeof q === "object" && !Array.isArray(q) && typeof q.query === "string")))) {
      return { ok: false, error: "tables and queries must be lists of tables and query text" };
    }
    const recommendations = [];
    for (const q of queries) {
      const upper = (typeof q === "string" ? q : q.query).toUpperCase();
      const whereMatch = upper.match(/WHERE\s+(\w+)/);
      const orderMatch = upper.match(/ORDER BY\s+(\w+)/);
      const joinMatch = upper.match(/JOIN\s+\w+\s+ON\s+\w+\.(\w+)/);
      if (whereMatch) recommendations.push({ column: whereMatch[1].toLowerCase(), reason: "Used in WHERE clause", type: "B-tree" });
      if (orderMatch) recommendations.push({ column: orderMatch[1].toLowerCase(), reason: "Used in ORDER BY", type: "B-tree" });
      if (joinMatch) recommendations.push({ column: joinMatch[1].toLowerCase(), reason: "Used in JOIN condition", type: "B-tree" });
    }
    const unique = [...new Map(recommendations.map(r => [r.column, r])).values()];
    return { ok: true, result: { recommendations: unique, queriesAnalyzed: queries.length, suggestedIndexes: unique.length, estimatedSpeedup: unique.length > 0 ? `${unique.length * 20}-${unique.length * 50}% faster queries (heuristic estimate, not measured)` : "No index suggested by these queries (heuristic estimate)" } };
  });

  // ─── dbdiagram.io / DrawSQL-shape schema designer (per-user) ─────────

  function getDatabaseState() {
    const STATE = globalThis._concordSTATE;
    if (!STATE) return null;
    if (!STATE.databaseLens) STATE.databaseLens = {};
    if (!(STATE.databaseLens.schemas instanceof Map)) STATE.databaseLens.schemas = new Map(); // userId -> Array
    return STATE.databaseLens;
  }
  function saveDatabase() {
    if (typeof globalThis._concordSaveStateDebounced === "function") {
      try { globalThis._concordSaveStateDebounced(); } catch (_e) { /* best effort */ }
    }
  }
  const dbId = (p) => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const dbActor = (ctx) => ctx?.actor?.userId || ctx?.userId || "anon";
  // Anonymous callers never reach a per-user bucket: the legacy "anon"
  // bucket is unreachable, guests may only read the platform dtus table.
  const dbIsAnon = (ctx) => {
    const id = ctx?.actor?.userId || ctx?.userId;
    if (id == null) return true;
    const s = String(id).trim().toLowerCase();
    return s === "" || ["anon", "anonymous", "guest"].includes(s);
  };
  // Strict string input: non-strings and over-long values refuse, never
  // coerce or truncate silently.
  function dbStrictStr(v, max, label) {
    if (v == null) return { value: "" };
    if (typeof v !== "string") return { error: `${label} must be text` };
    const t = v.trim();
    if (t.length > max) return { error: `${label} is too long (max ${max} characters)` };
    return { value: t };
  }
  // Vendor shapes consume the whole secret body, never just the
  // prefix: a prefix-only match would mask `sk_live_` and file the
  // tail clear.
  // Canonical bare hash / key-block / webhook shapes (pass 3):
  // bcrypt, argon2, unix crypt ($1/$5/$6/$y), AGE secret key,
  // PGP private-key block header, Slack webhook, Telegram bot,
  // Notion/Linear prefixes — each with a length floor so short
  // look-alikes in prose keep. Pass 4 adds the canonical SaaS set
  // (Google OAuth/refresh, Docker, Vault, Grafana, Doppler,
  // Tailscale, Databricks, Replicate, Groq, Discord webhook, AWS
  // key-id prefixes, Slack rotation, GitLab token prefixes, Sonar,
  // LaunchDarkly, Airtable/HubSpot/Atlassian PATs, PlanetScale,
  // Render, Supabase, Netlify, Buildkite, Axiom, New Relic, Riot,
  // extended private keys, and close canonical kin). Pass 5 adds
  // Square EAAA, PayPal access-token$, DigitalOcean do.o1_,
  // Resend re_, Pinecone pcsk_, LangSmith lsv2_pt_, Fireworks
  // fw_, 1Password ops_, Matrix syt_, Nostr nsec1, Facebook
  // EAAC, Twitter/X bearer AAAA…%3D, Twitch oauth:, PubNub
  // sec-c-, MessageBird live_, Stytch secret-token-, WorkOS
  // sk_, and the Discord bot three-part shape — the same set
  // masks export (dbMaskCell) and bench (dbScrubText), so RSA
  // PEM / Discord / bare JWT agree on both sides. Pass 6 adds
  // Tavily tvly-, Firecrawl fc-, Voyage pa-, Jina jina_, Figma
  // figd_, Dropbox sl., WooCommerce ck_/cs_, Brevo xkeysib-,
  // Instagram IGQVJ, Pinterest pina_, TikTok act., Mapbox
  // sk.eyJ, Contentful CFPAT-, dbt dbtc_, Prefect pnu_, Inngest
  // signkey-prod-, Bitbucket ATBB, Terraform atlasv1, Pulumi
  // pul-, Salesforce 00D…! session, LinkedIn AQV, Stellar
  // S-seed (56), Tezos edsk, Cardano ed25519_sk1, Covalent
  // cqt_, Modal as-, Deno ddp_, OpenAI realtime ek_, Evernote
  // dev token, Matrix mct_, htpasswd $apr1$/{SHA} — length
  // floors keep short fc-/as- shapes and public npub/Stellar-G/
  // tezos-edpk shapes clean. Pass 7 adds PostHog phx_, ClickUp
  // pk_ (publishable pk_live_/pk_test_ and Mapbox pk.eyJ keep),
  // HubSpot pat-na1- (widened body), Razorpay rzp_live_/test_,
  // Fly fo1_, Heroku HRKU- (widened body), Apify apify_api_,
  // Brave BSA, reCAPTCHA 6L, Turnstile 0x4AAAA, Sui
  // suiprivkey1, Infisical st., DeepL :fx suffix, Telnyx KEY,
  // Amazon amzn.mws./Atza|, Statsig secret- — length floors
  // keep short pk_/secret- shapes clean. Pass 8 adds Grafana
  // glc_, LaunchDarkly api-, Typeform tfp_, Trello ATTA, Okta
  // 00…, Ethereum 0x private key (64-char floor; the 40-char
  // address keeps), Aptos ed25519-priv-, NEAR ed25519:, Litecoin
  // Ltpv, XRP s-seed, Cloudflare cfut_, Databricks dapi (widened
  // body), Infisical st2., Trigger tr_dev_/tr_prod_ — length
  // floors keep short glc_/api-/tr_dev_ shapes clean. Pass 9 adds
  // Neon npg_, Cloudflare cfat_, Modal ak-, Flagsmith ser.,
  // Unleash default:production., 1Password A3- secret key,
  // Bitcoin uprv/vprv + WIF 5…/K…, Tezos p2sk, Litecoin Mtpv,
  // minisign RWS-, Infracost ico-, Runway key_, Luma luma- —
  // length floors keep short npg_/ak-/key_/luma- shapes clean.
  // Pass 10 adds GitLab glft-/gloas-, Dynatrace dt0c01./dt0s16.,
  // Alibaba LTAI, Tencent AKID, Scaleway SCWSECRET-, NuGet oy2,
  // AWS session FQoGZXIv, Upstash AX, Checkly cu_, UptimeRobot
  // u<id>-, Asana 1/<id>:, Elastic ApiKey, Grafana eyJrIjoi,
  // Sumo su, W&B wandb_v1_, Appwrite standard_, Apollo
  // service:<app>:, GraphQL Hive hive_, Xata xau_, Fauna
  // fnAE/fnAF, Convex prod:<dep>|, Doppler dp.admin., Vault
  // hvp., Clarifai Key, Ghost <id>:<hex>, PayPal A21AA, Adyen
  // AQEx, Zoho 1000., Salesforce 3MVG, Imagga acc_ — length
  // floors keep short shapes of each class clean. Pass 11 adds
  // Plaid access-production-, Cal cal_live_, Gemini account-,
  // RunPod rpa_, Portainer ptr_, Backblaze K00, Hedera DER,
  // Solana 88-char base58 secret, Coinbase CDP organizations/
  // .../apiKeys/..., TrueNAS 1-, Axiom xapt-, JFrog AKCp,
  // Opsgenie GenieKey, Honeycomb hcmk_, WordPress app-password
  // grouped 4x6, eBay v^1.1#i^1#, Bedrock ABSK, Volcengine
  // AKLT, Cloudflare Origin CA v1.0-, GoDaddy sso-key,
  // Porkbun pk1_/sk1_, OpenVPN static key, Descope K2 —
  // publishable pk_sbox_ keeps like pk_live_, length floors
  // keep short shapes of each class clean. Pass 12 adds
  // DigitalOcean Spaces DO00, Baidu ALTAK-, PayPal E21AA,
  // Braintree access_token$production$, Alpaca PK, Mandrill
  // md-, Postman PMAK-, GitBook gb_api_, ReadMe rdme_, Asana
  // 2/ — Radar prj_test_pk_/prj_live_pk_ publishable keys and
  // the Turnstile 0x4AAAAAAA sitekey keep (the 0x4AAAA secret
  // shape still masks), length floors keep short shapes clean.
  // Pass 13 adds PubNub pub-c- publish key (sub-c- subscribe
  // keeps), Ably keyName:keySecret, Infura/QuickNode/Ankr
  // URL-path keys, WhatsApp EAA token — AWS AIPA/ANPA/AROA
  // principal ids are identifiers, not key material, and keep
  // like the sub-c-/API-id/G-/GTM- kin. Pass 14 adds Flutterwave
  // FLWSECK secret (FLWPUBK public keeps), Figma figu_, Plane
  // plane_api_, YouTrack perm:, Mintlify mint_, FCM
  // AAAA...:APA91b server key, ConfigCat configcat-sdk — length
  // floors keep short shapes + phc_/app_id/AC-sid kin clean;
  // OpenWeather appid rides the sensitive query-param rule.
  // Pass 15 adds Polar polar_oat_ org access token, Dub dub_
  // API key (dub_link_ link ids keep) and Instagram IGQV
  // (widening the IGQVJ kin) — length floors keep short shapes
  // + polar_org_/dub_link_/pk_test_ kin clean. Pass 16 adds
  // Xendit xnd_production_/xnd_development_, Midtrans
  // SB-Mid-server-/Mid-server-, MercadoPago APP_USR-/TEST-
  // access tokens — length floors keep short shapes +
  // xnd_public_/SB-Mid-client- kin clean, and the Razorpay
  // floor rises so a short rzp_test key-id keeps while the
  // long secret shape still masks. Pass 17 adds Worldpay
  // T_S_/T_P_ service keys, Adyen AQEv (AQEx kin) and the
  // single-segment Braintree access_token$production$ shape —
  // length floors keep short shapes clean and the conekta
  // key_public / resend re_public publishable forms keep.
  // Pass 18 adds Rapyd rak_, Turbopuffer tpuf_, GoCardless
  // sandbox_, Increase increase_, Cerebras csk- and Cartesia
  // sk_car_ — length floors keep short shapes clean and the
  // rak_public / tpuf_public / csk-public / sk_car_public
  // publishable forms keep (the generic sk-/sk_ shapes carry
  // the same public carve-out). Pass 19 adds E2B e2b_, Daytona
  // dtn_/daytona_, Browserbase bb_live_/browserbase_, fal
  // fal_, DevCycle dvc_, Exa exa_, Serper serper_, ZenRows
  // zenrows_, Steel steel_, Hyperbrowser hyperbrowser_ and
  // StackAI stackai_ — length floors keep short shapes clean
  // and the e2b_public / fal_public / exa_public / dvc_public
  // publishable forms keep. Pass 20 adds Modal modal_, Baseten
  // baseten_, Beam beam_, Banana banana_, Vast.ai vastai_,
  // Lambda lambda_, CoreWeave coreweave_, Crusoe crusoe_,
  // Together together_, Anyscale anyscale_, RunPod runpod_,
  // DeepInfra deepinfra_ and Novita novita_ — length floors
  // keep short shapes clean and the modal_public /
  // baseten_public / beam_public / banana_public publishable
  // forms keep. Pass 21 adds SambaNova sambanova_, Hyperbolic
  // hyperbolic_, Akash akash_, Salad salad_, Paperspace
  // paperspace_, Shadeform shadeform_, LambdaLabs lambdalabs_,
  // VoltagePark voltagepark_, Oblivus oblivus_, PrimeIntellect
  // primeintellect_ and Exolabs exolabs_ — length floors keep
  // short shapes clean and the sambanova_public /
  // hyperbolic_public / akash_public / salad_public publishable
  // forms keep.
  // SaaS prefix tail beyond this canonical set stays named residue.
  const DB_SECRET_VALUE = /((?:sk|rk)_(?:live|test)_[A-Za-z0-9_-]{4,}|whsec_[A-Za-z0-9_-]{4,}|shp(?:at|ca|pa|ss)_[A-Za-z0-9]{8,}|sq0(?:atp|csp)-[A-Za-z0-9_-]{8,}|sk-proj-[A-Za-z0-9_-]{8,}|sk-ant-[A-Za-z0-9_-]{8,}|sk-or-[A-Za-z0-9_-]{16,}|sk-(?!public)[A-Za-z0-9_-]{20,}|(?:AKIA|ASIA|ABIA|ACCA|AGPA|AIDA|ANVA|ASCA)[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|ghr_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|gl(?:soat|rt|dt|agent|cbt|imt|wt|ft|oas)-[A-Za-z0-9_-]{16,}|xoxe\.xox[bp]-[A-Za-z0-9-]{10,}|xox[baprs]-[A-Za-z0-9-]{10,}|xapp-[A-Za-z0-9-]{10,}|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|hf_[A-Za-z0-9]{20,}|npm_[A-Za-z0-9]{16,}|pypi-[A-Za-z0-9_-]{16,}|do[prs]_v1_[A-Za-z0-9]{16,}|AIza[A-Za-z0-9_-]{20,}|ya29\.[A-Za-z0-9_-]{16,}|GOCSPX-[A-Za-z0-9_-]{16,}|1\/\/[A-Za-z0-9_-]{16,}|dckr_pat_[A-Za-z0-9_-]{16,}|hv[sbrp]\.[A-Za-z0-9_-]{16,}|glsa_[A-Za-z0-9_-]{16,}|dp\.(?:st|pt|ct|sa|scim|audit|admin)\.[A-Za-z0-9_.-]{12,}|tskey-(?:api|auth|client)-[A-Za-z0-9_-]{16,}|dapi[0-9a-f]{32,}|r8_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|pplx-[A-Za-z0-9_-]{20,}|xai-[A-Za-z0-9_-]{20,}|https:\/\/discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]{16,}|sq[aup]_[A-Za-z0-9]{20,}|(?:sdk|api|mob)-[0-9a-f]{32,}|pat[A-Za-z0-9]{10,}\.[A-Za-z0-9]{32,}|pat-(?:na|eu|ap)\d-[A-Za-z0-9_-]{16,}|AT(?:ATT|CTT)[A-Za-z0-9_=-]{20,}|pscale_(?:tkn|pw|oauth)_[A-Za-z0-9_-]{16,}|rnd_[A-Za-z0-9]{16,}|sbp_[A-Za-z0-9]{20,}|sb_secret_[A-Za-z0-9_-]{16,}|nfp_[A-Za-z0-9_-]{20,}|bkua_[A-Za-z0-9]{20,}|xaat-[A-Za-z0-9_-]{16,}|NR(?:AK|AA|AL|JS)-[A-Za-z0-9]{16,}|RGAPI-[0-9a-f-]{20,}|[xyzt]prv[A-Za-z0-9]{20,}|key-[0-9a-f]{32,}|[0-9a-f]{32}-us\d{1,2}\b|SK[0-9a-f]{32,}|HRKU-[A-Za-z0-9_-]{16,}|FlyV1\s+[A-Za-z0-9_-]{16,}|CCIPAT_[A-Za-z0-9_-]{16,}|sntrys_[A-Za-z0-9_-]{16,}|hca(?:ik|mk)_[A-Za-z0-9_-]{16,}|-----BEGIN (?:[A-Z ]*PRIVATE KEY(?: BLOCK)?|OpenVPN Static key V1)-----|\$2[aby]\$\d{2}\$[./A-Za-z0-9]{20,}|\$argon2(?:id|i|d)\$[A-Za-z0-9+/=$,]{16,}|\$(?:1|5|6|y|apr1)\$(?:rounds=\d+\$)?[./A-Za-z0-9]{4,}\$[./A-Za-z0-9]{16,}|AGE-SECRET-KEY-1[0-9A-Z]{20,}|https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{16,}|\b\d{8,10}:AA[A-Za-z0-9_-]{28,}|secret_[A-Za-z0-9]{20,}|ntn_[A-Za-z0-9]{20,}|lin_api_[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}|EAAA[A-Za-z0-9_-]{16,}|EAAC[A-Za-z0-9_-]{16,}|access-token\$(?:production|sandbox)\$[A-Za-z0-9_-]{8,}(?:\$[A-Za-z0-9_-]{8,})?|do\.o1_[A-Za-z0-9_-]{16,}|re_(?!public)[A-Za-z0-9_-]{20,}|pcsk_[A-Za-z0-9_-]{16,}|lsv2_(?:pt|sk)_[A-Za-z0-9_-]{16,}|fw_[A-Za-z0-9_-]{20,}|ops_[A-Za-z0-9_-]{16,}|syt_[A-Za-z0-9_-]{16,}|nsec1[0-9A-Za-z]{20,}|A{10,}[A-Za-z0-9_-]{10,}%3[Dd][A-Za-z0-9_-]{8,}|oauth:[A-Za-z0-9_-]{16,}|sec-c-[A-Za-z0-9_-]{16,}|(?<![A-Za-z0-9_])live_[A-Za-z0-9_-]{20,}|secret-token-(?:live|test)-[A-Za-z0-9_-]{8,}|sk_(?!(?:car_)?public)[A-Za-z0-9_-]{20,}|mfa\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{24,30}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{20,}|tvly-(?:prod-)?[A-Za-z0-9_-]{16,}|fc-[A-Za-z0-9_-]{20,}|pa-[A-Za-z0-9_-]{20,}|jina_[A-Za-z0-9_-]{16,}|figd_[A-Za-z0-9_-]{16,}|sl\.[A-Za-z0-9_-]{20,}|c[ks]_[A-Za-z0-9_-]{20,}|xkeysib-[A-Za-z0-9_-]{16,}|IGQVJ[A-Za-z0-9_-]{20,}|pina_[A-Za-z0-9_-]{16,}|act\.[A-Za-z0-9_-]{20,}|sk\.eyJ[A-Za-z0-9_-]{16,}|CFPAT-[A-Za-z0-9_-]{16,}|dbtc_[A-Za-z0-9_-]{16,}|pnu_[A-Za-z0-9_-]{16,}|signkey-(?:prod|test)-[A-Za-z0-9_-]{12,}|ATBB[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]{8,}\.atlasv1\.[A-Za-z0-9_-]{16,}|pul-[A-Za-z0-9_-]{16,}|00D[A-Za-z0-9]{12,}![A-Za-z0-9._-]{16,}|AQV[A-Za-z0-9_-]{20,}|\bS[A-Z2-7]{55}\b|edsk[A-Za-z0-9]{20,}|ed25519_sk1[A-Za-z0-9]{20,}|cqt_[A-Za-z0-9_-]{16,}|as-[A-Za-z0-9_-]{20,}|ddp_[A-Za-z0-9_-]{16,}|ek_[A-Za-z0-9_-]{20,}|mct_[A-Za-z0-9_-]{16,}|S=s\d+:U=[^:\s]+:E=[^:\s]+:C=[^:\s]+:P=[^:\s]+:A=[^:\s]+:V=\d+:H=[0-9a-fA-F]{16,}|\{SHA\}[A-Za-z0-9+/=]{20,}|phx_[A-Za-z0-9_-]{16,}|(?<!prj_(?:test|live)_)pk_(?!(?:live|test|sbox|sandbox)_)[A-Za-z0-9_-]{20,}|rzp_(?:live|test)_[A-Za-z0-9_-]{16,}|pdl_(?:live|test)_(?:apikey_)?[A-Za-z0-9_-]{16,}|fo1_[A-Za-z0-9_-]{16,}|apify_api_[A-Za-z0-9_-]{16,}|\bBSA[A-Za-z0-9_-]{20,}|\b6L[A-Za-z0-9_-]{30,}|0x4AAAA(?!AA)[A-Za-z0-9_-]{16,}|suiprivkey1[A-Za-z0-9]{20,}|\bst\.[A-Za-z0-9_-]{16,}|[A-Za-z0-9_-]{20,}:fx\b|\bKEY[A-Za-z0-9_-]{20,}|amzn\.mws\.[A-Za-z0-9_-]{16,}|Atz[ar]\|[A-Za-z0-9_-]{16,}|secret-[A-Za-z0-9_-]{20,}|glc_[A-Za-z0-9_-]{16,}|api-[A-Za-z0-9_-]{20,}|tfp_[A-Za-z0-9_-]{16,}|ATTA[A-Za-z0-9_-]{16,}|(?<![A-Za-z0-9])00[A-Za-z0-9_-]{20,}|0x[A-Za-z0-9]{64,}|ed25519-priv-[A-Za-z0-9_-]{16,}|ed25519:[A-Za-z0-9_-]{16,}|Ltpv[A-Za-z0-9]{20,}|\bs[1-9A-HJ-NP-Za-km-z]{28,}\b|cfut_[A-Za-z0-9_-]{16,}|dapi[A-Za-z0-9_-]{20,}|st2\.[A-Za-z0-9_-]{16,}|tr_(?:dev|prod)_[A-Za-z0-9_-]{16,}|npg_[A-Za-z0-9_-]{16,}|cfat_[A-Za-z0-9_-]{16,}|ak-[A-Za-z0-9_-]{20,}|\bser\.[A-Za-z0-9_-]{20,}|[A-Za-z0-9_-]+:(?:production|development)\.[A-Za-z0-9_-]{16,}|A3-[A-Za-z0-9]{6,}-[A-Za-z0-9-]{16,}|[uv]prv[A-Za-z0-9]{20,}|(?:spsk|p2sk)[A-Za-z0-9]{20,}|Mtpv[A-Za-z0-9]{20,}|\b[5KL][1-9A-HJ-NP-Za-km-z]{40,}\b|RWS-[A-Za-z0-9+/=_-]{16,}|ico-[A-Za-z0-9_-]{16,}|key_(?!public)[A-Za-z0-9_-]{20,}|luma-[A-Za-z0-9_-]{20,}|dt0[cs]\d{2}\.[A-Za-z0-9_-]{16,}(?:\.[A-Za-z0-9_-]{8,})?|LTAI[A-Za-z0-9]{12,}|AKID[A-Za-z0-9]{12,}|SCWSECRET-[A-Za-z0-9_-]{12,}|oy2[A-Za-z0-9]{20,}|FQoGZXIv[A-Za-z0-9+/=_-]{16,}|\bAX[A-Za-z0-9_-]{24,}|cu_[A-Za-z0-9_-]{16,}|\bu\d{5,}-[A-Za-z0-9_-]{16,}|1\/\d{10,}:[A-Za-z0-9_-]{16,}|\bApiKey\s+[A-Za-z0-9_=:+-]{16,}|eyJrIjoi[A-Za-z0-9_-]{16,}|\bsu[A-Za-z0-9]{24,}\b|wandb_v1_[A-Za-z0-9_-]{16,}|standard_[A-Za-z0-9]{20,}|service:[A-Za-z0-9_-]+:[A-Za-z0-9_-]{16,}|hive_[A-Za-z0-9_-]{16,}|xau_[A-Za-z0-9_-]{16,}|fnA[EF][A-Za-z0-9_-]{16,}|(?:prod|dev):[A-Za-z0-9_-]+\|[A-Za-z0-9_-]{16,}|\bKey\s+[A-Za-z0-9_-]{20,}|[0-9a-f]{24}:[0-9a-f]{32,}|A21AA[A-Za-z0-9_-]{16,}|AQEx[A-Za-z0-9_-]{16,}|1000\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|3MVG[A-Za-z0-9_.-]{16,}|acc_[A-Za-z0-9_-]{16,}|access-(?:production|sandbox|development)-[A-Za-z0-9_-]{16,}|cal_(?:live|test)_[A-Za-z0-9_-]{16,}|account-[A-Za-z0-9_-]{16,}|rpa_[A-Za-z0-9_-]{16,}|ptr_[A-Za-z0-9_-]{16,}|K00[A-Za-z0-9_-]{16,}|302[eE]020100300506032[bB]657004220420[A-Za-z0-9]{16,}|\b[1-9A-HJ-NP-Za-km-z]{87,88}\b|organizations\/[A-Za-z0-9_-]{8,}\/apiKeys\/[A-Za-z0-9_-]{8,}|\b1-[A-Za-z0-9_-]{20,}|xapt-[A-Za-z0-9_-]{16,}|AKCp[A-Za-z0-9_-]{16,}|GenieKey\s+[A-Za-z0-9_-]{16,}|hcmk_[A-Za-z0-9_-]{16,}|\b(?=[A-Za-z0-9]{4}(?: [A-Za-z0-9]{4}){5}\b)(?=[A-Za-z0-9 ]*[A-Z])(?=[A-Za-z0-9 ]*[a-z])(?:[A-Za-z0-9]{4} ){5}[A-Za-z0-9]{4}\b|v\^1\.1#i\^1#[A-Za-z0-9#^_-]{8,}|ABSK[A-Za-z0-9_-]{16,}|AKLT[A-Za-z0-9_-]{16,}|v1\.0-[A-Za-z0-9_-]{16,}|sso-key\s+[A-Za-z0-9_-]{8,}:[A-Za-z0-9_-]{8,}|[ps]k1_[A-Za-z0-9_-]{16,}|K2[A-Za-z0-9]{20,}|DO00[A-Za-z0-9]{16,}|ALTAK-[A-Za-z0-9_-]{16,}|E21AA[A-Za-z0-9_-]{16,}|access_token\$(?:production|sandbox)\$[A-Za-z0-9_-]{8,}(?:\$[A-Za-z0-9_-]{8,})?|\bPK[A-Za-z0-9]{16,}|md-[A-Za-z0-9_-]{16,}|PMAK-[A-Za-z0-9_-]{16,}|gb_api_[A-Za-z0-9_-]{16,}|rdme_[A-Za-z0-9_-]{16,}|2\/[A-Za-z0-9_-]{16,}|pub-c-[A-Za-z0-9_-]{16,}|[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}:[A-Za-z0-9_-]{16,}|infura\.io\/v\d+\/[A-Za-z0-9_-]{16,}|[A-Za-z0-9-]+\.quiknode\.pro\/[A-Za-z0-9_-]{16,}|rpc\.ankr\.com\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]{16,}|EAA[A-Za-z0-9_-]{16,}|FLWSECK_(?:TEST|LIVE)-[A-Za-z0-9_-]{12,}|figu_[A-Za-z0-9_-]{16,}|plane_api_[A-Za-z0-9_-]{16,}|perm:[A-Za-z0-9_-]{16,}(?:\.[A-Za-z0-9_-]{8,})?|mint_[A-Za-z0-9_-]{16,}|AAAA[A-Za-z0-9_-]{8,}:APA91b[A-Za-z0-9_-]{16,}|configcat-sdk-\d+\/[A-Za-z0-9_-]{8,}\/[A-Za-z0-9_-]{8,}|polar_oat_[A-Za-z0-9_-]{16,}|dub_(?!(?:link|org|domain|project)_)[A-Za-z0-9_-]{16,}|IGQV[A-Za-z0-9_-]{16,}|xnd_(?:production|development)_[A-Za-z0-9_-]{16,}|(?:SB-)?Mid-server-[A-Za-z0-9_-]{16,}|(?<![A-Za-z0-9_])APP_USR-[A-Za-z0-9_-]{16,}|(?<![A-Za-z0-9_])TEST-[A-Za-z0-9_-]{16,}-[A-Za-z0-9_-]{4,}|T_[SP]_[A-Za-z0-9_-]{16,}|AQEv[A-Za-z0-9_-]{16,}|rak_(?!public)[A-Za-z0-9_-]{16,}|tpuf_(?!public)[A-Za-z0-9_-]{16,}|sandbox_[A-Za-z0-9]{16,}|increase_[A-Za-z0-9]{16,}|csk-(?!public)[A-Za-z0-9_-]{16,}|sk_car_(?!public)[A-Za-z0-9_-]{16,}|e2b_(?!public)[A-Za-z0-9_-]{16,}|dtn_(?!public)[A-Za-z0-9_-]{16,}|bb_(?:live|test)_[A-Za-z0-9_-]{16,}|fal_(?!public)[A-Za-z0-9_-]{16,}|dvc_(?!public)[A-Za-z0-9_-]{16,}|exa_(?!public)[A-Za-z0-9_-]{16,}|serper_(?!public)[A-Za-z0-9_-]{16,}|zenrows_(?!public)[A-Za-z0-9_-]{16,}|browserbase_(?!public)[A-Za-z0-9_-]{16,}|steel_(?!public)[A-Za-z0-9_-]{16,}|hyperbrowser_(?!public)[A-Za-z0-9_-]{16,}|daytona_(?!public)[A-Za-z0-9_-]{16,}|stackai_(?!public)[A-Za-z0-9_-]{16,}|modal_(?!public)[A-Za-z0-9_-]{16,}|baseten_(?!public)[A-Za-z0-9_-]{16,}|beam_(?!public)[A-Za-z0-9_-]{16,}|banana_(?!public)[A-Za-z0-9_-]{16,}|vastai_(?!public)[A-Za-z0-9_-]{16,}|lambda_(?!public)[A-Za-z0-9_-]{16,}|coreweave_(?!public)[A-Za-z0-9_-]{16,}|crusoe_(?!public)[A-Za-z0-9_-]{16,}|together_(?!public)[A-Za-z0-9_-]{16,}|anyscale_(?!public)[A-Za-z0-9_-]{16,}|runpod_(?!public)[A-Za-z0-9_-]{16,}|deepinfra_(?!public)[A-Za-z0-9_-]{16,}|novita_(?!public)[A-Za-z0-9_-]{16,}|sambanova_(?!public)[A-Za-z0-9_-]{16,}|hyperbolic_(?!public)[A-Za-z0-9_-]{16,}|akash_(?!public)[A-Za-z0-9_-]{16,}|salad_(?!public)[A-Za-z0-9_-]{16,}|paperspace_(?!public)[A-Za-z0-9_-]{16,}|shadeform_(?!public)[A-Za-z0-9_-]{16,}|lambdalabs_(?!public)[A-Za-z0-9_-]{16,}|voltagepark_(?!public)[A-Za-z0-9_-]{16,}|oblivus_(?!public)[A-Za-z0-9_-]{16,}|primeintellect_(?!public)[A-Za-z0-9_-]{16,}|exolabs_(?!public)[A-Za-z0-9_-]{16,})/;
  // One tokenized sensitive-label classifier, shared by scrub, mask,
  // explain detail and error paths. Labels split on camelCase humps,
  // acronym boundaries and snake/kebab/space/dot separators, so
  // userPassword, auth_token, client-secret and apiKey classify the
  // same way — while author, secretary and note stay benign.
  function dbLabelTokens(label) {
    return String(label == null ? "" : label)
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
      .split(/[^A-Za-z0-9]+/)
      .filter(Boolean)
      .map((x) => x.toLowerCase());
  }
  const DB_SENSITIVE_TOKENS = new Set([
    "password", "passwd", "pwd", "passphrase", "secret", "secrets",
    "token", "credential", "credentials", "auth", "authentication",
    "authorization", "session", "cookie", "ssn", "iban", "passport",
    "cvv", "apikey", "accesstoken", "authtoken", "clientsecret",
    "passwordhash", "privatekey", "accesskey", "secretkey",
    // Credential codes: otp/totp/mfa/pin are tokens, not substrings,
    // so pincode (postal), spinning and pinboard stay benign, and
    // bare `code` (zipCode, codeReview) is not sensitive alone.
    "otp", "totp", "mfa", "pin", "passcode", "2fa", "pgpassword",
    "otpcode", "totpcode", "mfacode", "verificationcode", "resetcode",
    "authcode", "securitycode", "confirmationcode", "recoverycode",
    // Abbreviations / ordinary credential heads (pass 3): creds
    // stems to cred, authz, bearer, csrf, keystore, seed.
    "cred", "authz", "authn", "bearer", "csrf", "xsrf", "keystore",
    "truststore", "seed", "smscode", "emailcode", "recoverykey",
    "seedphrase", "securityquestion", "privateseed",
    // Connection / token-format heads (pass 4): a DSN, JWT or PSK
    // value is a credential by shape; SNMP community strings and
    // concatenated key/connection compounds classify whole.
    "dsn", "jwt", "psk", "snmp", "jdbc", "passkey", "keymaterial",
    "connectionstring", "connstring", "connstr", "databaseurl",
    "redisurl", "dburl", "connectionurl", "sharedaccesssignature",
    "snmpcommunity", "backupphrase", "recoveryphrase", "ntlm",
    // Pass 5: connect-string + entry-code concatenated compounds,
    // and tool credential heads (redis requirepass/masterauth,
    // keytool storepass/keypass) classify whole.
    "connectstring", "connecturl", "connecturi", "activationcode",
    "doorcode", "unlockcode", "entrycode", "gatecode",
    "requirepass", "masterauth", "storepass", "keypass",
    // Pass 6: assertion/combination heads, webhook (a webhook
    // URL is a credential), concatenated pairing/device/garage
    // codes, session-id params, SSHPASS env head.
    "assertion", "combination", "webhook", "pairingcode",
    "devicecode", "garagecode", "jsessionid", "phpsessid",
    "sessionid", "sshpass",
    // Pass 7: emergency/invite/keypad/vault code + SAML
    // response concatenated compounds, nmap smbpass head.
    "emergencycode", "invitecode", "keypadcode", "vaultcode",
    "samlresponse", "smbpass",
    // Pass 8: panic/duress/override/supervisor/till/locker/puk
    // code + credential-file contents concatenated compounds.
    "paniccode", "duresscode", "overridecode", "supervisorcode",
    "tillcode", "lockercode", "pukcode", "keytabcontents",
    "pgpasscontents", "netrccontents", "kubeconfigcontents",
    // Pass 9: disarm/keybox/lockbox/mailbox/parcel/pickup/guest/
    // visitor/master/engineer/technician/installer/maintenance/
    // setup code + dockerconfig/npmrc/pypirc contents
    // concatenated compounds.
    "disarmcode", "keyboxcode", "lockboxcode", "mailboxcode",
    "parcelcode", "pickupcode", "guestcode", "visitorcode",
    "mastercode", "engineercode", "techniciancode", "installercode",
    "maintenancecode", "setupcode", "dockerconfigcontents",
    "npmrccontents", "pypirccontents",
    // Pass 10: building/staff code + credential-file contents
    // concatenated compounds.
    "elevatorcode", "turnstilecode", "barriercode", "shuttercode",
    "storeroomcode", "janitorcode", "cleanercode", "conciergecode",
    "doormancode", "caretakercode", "superintendentcode",
    "landlordcode", "envfilecontents", "dotenvcontents",
    "vaultfilecontents", "walletfilecontents",
    // Pass 11: building/staff code + credential-file contents
    // concatenated compounds.
    "lobbycode", "foyercode", "stairwellcode", "basementcode",
    "rooftopcode", "utilitycode", "boilercode", "housekeepingcode",
    "portercode", "valetcode", "receptioncode", "frontdeskcode",
    "htpasswdcontents", "shadowfilecontents", "sshconfigcontents",
    "pemfilecontents", "pfxfilecontents", "jksfilecontents",
    "sopsfilecontents",
    // Pass 12: building/staff code + credential-file contents
    // concatenated compounds.
    "atriumcode", "mezzaninecode", "penthousecode", "terracecode",
    "balconycode", "parkingcode", "loadingdockcode", "freightcode",
    "custodiancode", "bellhopcode", "groundskeepercode", "poolcode",
    "spacode", "gymcode", "saunacode", "gatehousecode",
    "guardhousecode", "watchmancode", "patrolcode", "clubhousecode",
    "winecellarcode", "storageunitcode", "terraformstatecontents",
    "ansiblevaultcontents", "wireguardconfigcontents",
    "openvpnconfigcontents", "azureprofilecontents",
    // Pass 13: place code + config/profile contents concatenated
    // compounds, Paytm checksum-hash and verifier/user-code
    // params classify whole.
    "concoursecode", "courtyardcode", "drivewaycode", "carportcode",
    "atticcode", "porchcode", "pantrycode", "laundrycode",
    "workshopcode", "greenhousecode", "cabanacode", "gazebocode",
    "pavilioncode", "marinacode", "hangarcode", "stablecode",
    "barncode", "shedcode", "cottagecode", "loftcode",
    "openrccontents", "saslconfigcontents", "ldapconfigcontents",
    "radiusconfigcontents", "tacacsconfigcontents",
    "wificonfigcontents", "vpnprofilecontents",
    "proxyconfigcontents", "bluetoothconfigcontents",
    "checksumhash", "usercode", "codeverifier", "oauthverifier",
    // Pass 14: place code + service config contents concatenated
    // compounds, Braintree/Adyen/CCAvenue signature compounds
    // classify whole.
    "conservatorycode", "sunroomcode", "mudroomcode",
    "vestibulecode", "alcovecode", "cellarcode", "boathousecode",
    "lighthousecode", "treehousecode", "guesthousecode",
    "poolhousecode", "carriagehousecode", "summerhousecode",
    "orangerycode", "loggiacode", "porticocode", "pergolacode",
    "patiocode", "verandacode", "breezewaycode",
    "kerberosconfigcontents", "dhcpconfigcontents",
    "dnsconfigcontents", "smtpconfigcontents",
    "imapconfigcontents", "pop3configcontents",
    "ftpconfigcontents", "ipsecconfigcontents",
    "l2tpconfigcontents", "pptpconfigcontents",
    "sstpconfigcontents", "openconnectconfigcontents",
    "ikev2configcontents", "btsignature", "hmacsignature",
    "encresp", "encreq",
    // Pass 15: place code + service config contents concatenated
    // compounds; bbb-conf setsecret and Thread pskc heads
    // classify whole.
    "rotundacode", "cupolacode", "belvederecode", "dovecotecode",
    "icehousecode", "bothycode", "follycode", "apiarycode",
    "aviarycode", "menageriecode", "solariumcode",
    "wintergardencode", "glasshousecode", "hothousecode",
    "fernerycode", "camelliahousecode", "orangeryannexcode",
    "summerkitchencode", "washhousecode",
    "ntpconfigcontents", "syslogconfigcontents",
    "tftpconfigcontents", "nfsconfigcontents", "smbconfigcontents",
    "afpconfigcontents", "webdavconfigcontents",
    "caldavconfigcontents", "carddavconfigcontents",
    "xmppconfigcontents", "sipconfigcontents", "stunconfigcontents",
    "turnconfigcontents", "setsecret", "pskc",
    // Pass 16: place code + network config contents concatenated
    // compounds; Plex claim, root-pw, verif-hash and Paytm
    // checksum compounds classify whole.
    "bandstandcode", "cloistercode", "arcadecode", "colonnadecode",
    "playhousecode", "dollhousecode", "windmillcode", "watermillcode",
    "henhousecode", "duckhousecode", "bathhousecode", "lodgecode",
    "cabincode", "chaletcode", "villacode", "manorcode", "castlecode",
    "towercode", "turretcode", "cryptcode",
    "bgpconfigcontents", "ospfconfigcontents", "mplsconfigcontents",
    "vrfconfigcontents", "qosconfigcontents", "aclconfigcontents",
    "natconfigcontents", "cacheconfigcontents", "queueconfigcontents",
    "brokerconfigcontents", "registryconfigcontents",
    "searchconfigcontents", "metricsconfigcontents",
    "plexclaim", "rootpw", "verifhash", "paytmchecksum",
    // Pass 17: place code + service config contents concatenated
    // compounds classify whole.
    "smokehousecode", "springhousecode", "watchtowercode",
    "granarycode", "silocode", "millhousecode", "bakehousecode",
    "brewhousecode", "distillerycode", "tannerycode", "foundrycode",
    "smithycode", "forgecode", "kilncode", "quarrycode",
    "firewallconfigcontents", "mailconfigcontents",
    "webconfigcontents", "appconfigcontents", "dbconfigcontents",
    "tlsconfigcontents", "sslconfigcontents", "voipconfigcontents",
    "ethernetconfigcontents", "vlanconfigcontents",
    "trunkconfigcontents", "spanningtreeconfigcontents",
    // Pass 18: place code + network config contents concatenated
    // compounds classify whole.
    "observatorycode", "planetariumcode", "aquariumcode",
    "arboretumcode", "herbariumcode", "vivariumcode",
    "terrariumcode", "brewerycode", "winerycode", "creamerycode",
    "cannerycode", "refinerycode", "collierycode",
    "saltworkscode", "gasworkscode", "brickworkscode",
    "ironworkscode", "steelworkscode", "glassworkscode",
    "potterycode", "isisconfigcontents", "eigrpconfigcontents",
    "ripconfigcontents", "ldpconfigcontents", "rsvpconfigcontents",
    "pimconfigcontents", "igmpconfigcontents", "mldconfigcontents",
    "bfdconfigcontents", "lldpconfigcontents", "lacpconfigcontents",
    "evpnconfigcontents", "vxlanconfigcontents",
    // Pass 19: place code + network config contents concatenated
    // compounds; granting-ticket / netntlm-hash / shadow-entry
    // and crypto-master-salt compounds classify whole.
    "gymnasiumcode", "auditoriumcode", "stadiumcode",
    "coliseumcode", "chapelcode", "cathedralcode", "monasterycode",
    "conventcode", "seminarycode", "rectorycode", "vicaragecode",
    "mosquecode", "templecode", "shrinecode", "pagodacode",
    "synagoguecode", "basilicacode", "abbeycode", "priorycode",
    "hermitagecode", "vrrpconfigcontents", "hsrpconfigcontents",
    "glbpconfigcontents", "segmentroutingconfigcontents",
    "srteconfigcontents", "flexalgoconfigcontents",
    "tilfaconfigcontents", "greconfigcontents",
    "dot1xconfigcontents", "macsecconfigcontents",
    "dhcpv6configcontents", "slaacconfigcontents",
    "ndpconfigcontents", "grantingticket", "netntlmhash",
    "shadowentry", "cryptomastersalt",
    // Pass 20: place code + network config contents concatenated
    // compounds; app/encryption/signing/hash/db salt and
    // service/proxy ticket compounds classify whole.
    "amphitheatrecode", "arenacode", "ballroomcode",
    "concerthallcode", "operahousecode", "theatrecode", "cinemacode",
    "domecode", "minaretcode", "gurdwaracode", "mandircode",
    "stupacode", "zigguratcode", "pyramidcode", "mausoleumcode",
    "catacombcode", "ossuarycode", "morguecode", "mortuarycode",
    "crematoriumcode", "netflowconfigcontents", "sflowconfigcontents",
    "ipfixconfigcontents", "ospfv3configcontents",
    "telnetconfigcontents", "httpconfigcontents",
    "httpsconfigcontents", "capwapconfigcontents",
    "dmvpnconfigcontents", "getvpnconfigcontents",
    "lispconfigcontents", "otvconfigcontents",
    "fabricpathconfigcontents", "appsalt", "encryptionsalt",
    "signingsalt", "hashsalt", "dbsalt", "serviceticket", "proxyticket",
    // Pass 21: place code + network config contents concatenated
    // compounds; api/admin/user/server/client/storage/backup/
    // identity salt compounds classify whole.
    "sawmillcode", "gristmillcode", "smeltercode",
    "slaughterhousecode", "kennelcode", "windpumpcode",
    "pumphousecode", "tollhousecode", "courthousecode",
    "firehousecode", "schoolhousecode", "farmhousecode",
    "townhousecode", "doghousecode", "cowhousecode",
    "storehousecode", "coachhousecode", "winterhousecode",
    "goosehousecode", "pigstycode", "iscsiconfigcontents",
    "fcoeconfigcontents", "infinibandconfigcontents",
    "lorawanconfigcontents", "modbusconfigcontents",
    "bacnetconfigcontents", "dnp3configcontents",
    "profinetconfigcontents", "ethercatconfigcontents",
    "devicenetconfigcontents", "canopenconfigcontents",
    "knxconfigcontents", "enoceanconfigcontents", "apisalt",
    "adminsalt", "usersalt", "serversalt", "clientsalt",
    "storagesalt", "backupsalt", "identitysalt",
  ]);
  // Plural stemming as candidate variants (pass 3, structural):
  // a token matches if any stem matches, so passwords / apiKeys /
  // backupCodes / creds / cookies classify without enumerating
  // plurals, while benign plurals (authors, codeReviews) keep.
  function dbTokenVariants(t) {
    const out = new Set([t]);
    // Digit-suffix stemming (pass 4): password2 / apiKey1 /
    // accessToken2 / passwords2 stem to their head, so a numbered
    // credential column classifies like the unnumbered one. A
    // leading digit (2fa) is part of the head and stays.
    const bases = [t];
    const undigit = t.replace(/\d+$/, "");
    if (undigit && undigit !== t && /[a-z]$/.test(undigit)) bases.push(undigit);
    for (const b of bases) {
      out.add(b);
      if (b.length > 4 && b.endsWith("ies")) {
        out.add(`${b.slice(0, -3)}y`);
        out.add(`${b.slice(0, -3)}ie`); // cookies -> cookie
      }
      if (b.length > 4 && /(?:s|x|z|ch|sh)es$/.test(b)) out.add(b.slice(0, -2));
      if (b.length > 5 && b.endsWith("ses")) out.add(`${b.slice(0, -3)}sis`);
      if (b.length > 3 && b.endsWith("s") && !/(?:ss|us|is)$/.test(b)) {
        out.add(b.slice(0, -1)); // codes -> code, creds -> cred
      }
    }
    // Plural-then-digit (apiKeys1 -> keys -> key) via the stems.
    for (const b of [...out]) {
      const u = b.replace(/\d+$/, "");
      if (u && u !== b) out.add(u);
    }
    return out;
  }
  function dbIsSensitiveLabel(label) {
    const raw = String(label == null ? "" : label).split(".").pop()
      .normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "");
    const toks = dbLabelTokens(raw);
    if (!toks.length) return false;
    // Flag-spelled *-file names a path reference, not the
    // credential itself (--key-file=/home/bob/key.json and
    // rsync --password-file=/home/bob/rsync.secrets keep); the
    // camelCase keyFile/keyFileContents columns still mask.
    if (/^[A-Za-z][A-Za-z0-9-]*-file$/i.test(raw)) return false;
    // Flag-spelled *-env names an environment variable holding
    // the credential, not the credential itself
    // (--token-env TELEGRAF_TOKEN keeps the name); the camelCase
    // tokenEnv column still masks.
    if (/^[A-Za-z][A-Za-z0-9-]*-env$/i.test(raw)) return false;
    const variants = toks.map(dbTokenVariants);
    const all = new Set(variants.flatMap((v) => [...v]));
    const has = (...ts) => ts.some((t) => all.has(t));
    // A trailing `count` is metadata about the secret, not the
    // secret (tokenCount exports; token does not).
    if (toks.length > 1 && variants[variants.length - 1].has("count")) return false;
    // Pass 10 metadata: a trailing max/min age is a policy bound
    // on the credential, not the credential (passwordMaxAge,
    // tokenMinAge export; password/token still mask).
    if (toks.length > 2 && variants[variants.length - 1].has("age")
      && ["max", "min", "maximum", "minimum"]
        .some((t) => variants[variants.length - 2].has(t))) return false;
    // Pass 11 timing metadata: a rotation/validity/grace/
    // overlap/timeout/backoff/cooldown/warning/reminder/
    // threshold/skew/leeway/idle/ttl/refresh/retries head with
    // a timing/count tail (or as the tail itself) is policy
    // about the credential, not the credential
    // (passwordRotationDays, tokenGracePeriod, keyCacheTtl,
    // webhookTimeoutSeconds, secretRefreshInterval,
    // credentialValidityDays export; secretRefreshToken and
    // passwordRotationValue still mask).
    if (toks.length > 1) {
      const timingHead = ["rotation", "validity", "grace", "overlap",
        "timeout", "backoff", "cooldown", "warning", "reminder",
        "threshold", "skew", "leeway", "idle", "ttl", "refresh",
        "retries", "retry", "lockout", "cache", "clock",
        // Pass 12 timing kin: expiry/renewal/delay/change/audit/
        // age/lifetime heads with a timing tail are policy about
        // the credential (passwordExpiryDays, credentialRenewalDays,
        // webhookRetryDelaySeconds, passwordChangeIntervalDays,
        // credentialAuditIntervalDays, passwordAgeLimitDays,
        // credentialLifetimeDays export; passwordExpiryValue and
        // secretRotationValue still mask).
        "expiry", "expiration", "renewal", "delay", "change",
        "audit", "age", "lifetime", "limit",
        // Pass 13 policy kin: reuse/history limits and a
        // last-changed day count are policy about the
        // credential (passwordReuseLimit, passwordHistoryLimit,
        // passwordLastChangedDays export; the *Value kin mask).
        "reuse", "history", "changed",
        // Pass 15 policy kin: a retention day count is policy
        // about the credential (secretRetentionDays exports;
        // secretRetentionDaysValue still masks).
        "retention"];
      const timingTail = ["day", "days", "interval", "period",
        "window", "second", "seconds", "minute", "minutes",
        "hour", "hours", "ttl", "skew", "threshold", "retries",
        "retry", "timeout", "schedule", "limit"];
      const lastTok = variants[variants.length - 1];
      if (timingTail.some((t) => lastTok.has(t))
        && variants.slice(0, -1).some((v) =>
          timingHead.some((t) => v.has(t)))) return false;
      if (timingHead.some((t) => lastTok.has(t))
        && ["ttl", "skew", "threshold", "retries", "timeout"]
          .some((t) => lastTok.has(t))) return false;
    }
    // Metadata suffix class (pass 6, widened pass 7): a trailing
    // symbol / algorithm / usage / policy / fingerprint / length /
    // size / decimals / type / status / name / version / format /
    // strength / expiry / event / issuer / audience names a
    // property of the credential, not the credential itself —
    // tokenSymbol, keyAlgorithm, keyUsage, passwordPolicy,
    // keyFingerprint, passwordStrength, passwordExpiry,
    // webhookEvent, tokenIssuer and tokenAudience export, while
    // passwordHint/passwordValue/tokenValue still mask. A
    // trailing changed/created/updated/expires timestamp
    // (passwordChangedAt, keyCreatedAt, tokenExpiresAt) is
    // metadata about the credential, not the credential.
    if (toks.length > 1 && ["symbol", "algorithm", "usage",
      "policy", "fingerprint", "length", "size", "decimals",
      "type", "status", "name", "version", "format", "strength",
      "expiry", "expiration", "event", "issuer", "audience",
      "changed", "created", "updated",
      // Pass 8 metadata kin: entropy / scope / purpose / owner /
      // method / permissions describe the credential, they are
      // not it (passwordEntropy, tokenScope, keyPurpose,
      // keyOwner, webhookMethod, secretOwner, tokenPermissions).
      "entropy", "scope", "purpose", "owner", "method",
      "permission",
      // Pass 9 metadata kin: complexity / lifetime / location /
      // provider / region / description / requirement / host
      // describe the credential, they are not it
      // (passwordComplexity, tokenLifetime, keyLocation,
      // credentialProvider, credentialRegion, secretDescription,
      // passwordRequirement, webhookHost).
      "complexity", "lifetime", "location", "provider", "region",
      "description", "requirement", "host",
      // Pass 10 metadata kin: scheme / path / protocol name how
      // or where the credential is used, not the credential
      // (webhookScheme, keyPath, secretPath, tokenProtocol).
      "scheme", "path", "protocol",
      // Pass 12 metadata kin: score / backend / bits / endpoint
      // describe the credential, they are not it
      // (passwordComplexityScore, secretStorageBackend,
      // keySizeBits, webhookEndpoint).
      "score", "backend", "bits", "endpoint",
      // Pass 13 metadata kin: namespace / encoding / charset /
      // label describe the credential, they are not it
      // (secretNamespace, tokenEncoding, passwordCharset,
      // secretLabel).
      "namespace", "encoding", "charset", "label",
      // Pass 15 metadata kin: prefix / exportable / retention
      // describe the credential, they are not it (tokenPrefix,
      // keyExportable, secretRetention export; the *Value kin
      // still mask).
      "prefix", "exportable", "retention",
      // Pass 16 metadata kin: suffix / notes describe the
      // credential, they are not it (tokenSuffix, tokenNotes,
      // secretNotes, keyNotes export; the *Value kin mask).
      "suffix", "note",
      // Pass 18 metadata kin: classification describes the
      // credential, it is not it (secretClassification exports;
      // secretClassificationValue still masks).
      "classification"]
      .some((t) => variants[variants.length - 1].has(t))) return false;
    // Pass 12: an endpoint/reset URL names where the credential
    // flow goes, not the credential (webhookEndpointUrl,
    // passwordResetUrl export; webhookEndpointToken and
    // passwordResetToken still mask, databaseUrl still masks).
    if (toks.length > 2
      && variants[variants.length - 1].has("url")
      && ["endpoint", "reset"]
        .some((t) => variants[variants.length - 2].has(t))) return false;
    if (toks.length > 2
      && ["at", "on", "date", "time"].some((t) => variants[variants.length - 1].has(t))
      && ["changed", "created", "creation", "updated", "expires", "expiry",
        "issued", "rotated", "revoked", "archived",
        // Pass 21 timestamp kin: a rotation/archival/destruction/
        // issuance/activation/retirement date is when the
        // credential lifecycle event happens, not the credential
        // (keyRotationDate, secretArchivalDate, keyDestructionDate,
        // tokenIssuanceDate, credentialActivationDate,
        // keyRetirementDate export; the *Value kin still mask).
        "rotation", "archival", "destruction", "issuance",
        "activation", "retirement"]
        .some((t) => variants[variants.length - 2].has(t))) return false;
    // Pass 14 metadata: a change-required / rotation-enabled
    // flag, a created-by identity, and a last-used-at /
    // last-delivery-at timestamp describe the credential, they
    // are not it (passwordChangeRequired, secretRotationEnabled,
    // keyCreatedBy, credentialLastUsedAt, webhookLastDeliveryAt
    // export; the *Value/*Token kin still mask).
    if (toks.length > 2
      && variants[variants.length - 1].has("required")
      && variants[variants.length - 2].has("change")) return false;
    if (toks.length > 2
      && variants[variants.length - 1].has("enabled")
      && variants[variants.length - 2].has("rotation")) return false;
    if (toks.length > 2
      && variants[variants.length - 1].has("by")
      && variants[variants.length - 2].has("created")) return false;
    if (toks.length > 3
      && variants[variants.length - 1].has("at")
      && ["used", "delivery", "delivered", "accessed"]
        .some((t) => variants[variants.length - 2].has(t))
      && variants[variants.length - 3].has("last")) return false;
    // Pass 16 metadata: a credential/token/secret/key/webhook
    // id or environment names which credential / where it
    // lives, not the credential (credentialId,
    // credentialEnvironment export; secret_id/sessionId and the
    // *Value kin still mask), and a last-error tail is the
    // last failure about the credential (webhookLastError).
    if (toks.length > 1 && variants[variants.length - 1].has("id")
      && variants[0].has("credential")) return false;
    if (toks.length > 1 && variants[variants.length - 1].has("environment")
      && ["credential", "token", "webhook"]
        .some((t) => variants[0].has(t))) return false;
    if (toks.length > 2
      && variants[variants.length - 1].has("error")
      && variants[variants.length - 2].has("last")) return false;
    // Pass 17 metadata: a response-code tail is the delivery
    // outcome about the credential (webhookResponseCode), and a
    // last-accessed-at timestamp is when it was last touched
    // (secretLastAccessedAt) — neither is the credential; the
    // *Value kin still mask.
    if (toks.length > 2
      && variants[variants.length - 1].has("code")
      && variants[variants.length - 2].has("response")) return false;
    if (toks.length > 3
      && variants[variants.length - 1].has("at")
      && variants[variants.length - 2].has("accessed")
      && variants[variants.length - 3].has("last")) return false;
    // Pass 19/20/21 metadata: a delivery-mode / issuer/delivery/
    // retry/refresh/recovery-url / protection/assurance/
    // classification/trust-level tail describes how/where/how
    // strongly the credential is used (webhookDeliveryMode,
    // credentialIssuerUrl, webhookDeliveryUrl, webhookRetryUrl,
    // tokenRefreshUrl, credentialRecoveryUrl, keyProtectionLevel,
    // credentialAssuranceLevel, secretClassificationLevel,
    // credentialTrustLevel export; the *Value kin still mask).
    // A creation-date tail (keyCreationDate) rides the timestamp
    // rule above.
    if (toks.length > 2
      && variants[variants.length - 1].has("mode")
      && variants[variants.length - 2].has("delivery")) return false;
    if (toks.length > 2
      && variants[variants.length - 1].has("url")
      && ["issuer", "delivery", "retry", "refresh", "recovery"]
        .some((t) => variants[variants.length - 2].has(t))) return false;
    if (toks.length > 2
      && variants[variants.length - 1].has("level")
      && ["protection", "assurance", "classification", "trust"]
        .some((t) => variants[variants.length - 2].has(t))) return false;
    // Pass 22 benign metadata classes, generic in the middle:
    // a credential-head label ending in a Date or Level tail is
    // lifecycle/classification metadata for ANY middle
    // (secretZorblaxDate, tokenFlibbertyLevel keep like
    // secretReviewDate / tokenRiskLevel), and a flow-URL label
    // carrying a validation/callback/enrollment-kin token is
    // where the flow goes, not the credential
    // (tokenValidationUrl, webhookCallbackUrl,
    // credentialEnrollmentUrl keep). The *Value kin (value is
    // not the tail), databaseUrl, signedUrl, secretUrl,
    // tokenUrl and webhookUrl carry no such tail/flow token
    // and still mask; a secret-shaped value under a benign
    // label still redacts via DB_SECRET_VALUE in dbMaskCell /
    // dbScrubText.
    const CRED_HEAD22 = ["secret", "credential", "credentials",
      "token", "key", "password", "passwd", "webhook", "auth",
      "session", "cookie", "api", "private", "client", "access",
      "refresh", "bearer", "csrf", "otp", "pin", "passcode",
      "seed", "vault", "login", "account", "signing",
      "encryption", "certificate", "cert"];
    if (toks.length > 1
      && (variants[variants.length - 1].has("date") || variants[variants.length - 1].has("level"))
      && !has("value", "contents", "content")
      && variants.slice(0, -1).some((v) =>
        CRED_HEAD22.some((h) => v.has(h)))) return false;
    const FLOW_URL22 = ["validation", "verification", "callback",
      "enrollment", "enrolment", "registration", "signup",
      "signin", "login", "logout", "reset", "recovery",
      "refresh", "retry", "delivery", "issuer", "endpoint",
      "authorization", "authentication", "consent",
      "invitation", "invite", "activation", "confirmation",
      "onboarding", "provisioning", "challenge", "approval",
      "redirect", "return"];
    if (toks.length > 2
      && variants[variants.length - 1].has("url")
      && !has("value", "contents", "content")
      && variants.slice(0, -1).some((v) =>
        FLOW_URL22.some((h) => v.has(h)))) return false;
    // publicKey is published by design; private/secret keys are not.
    if (has("public") && has("key")
      && !has("private", "secret", "password")) return false;
    if ([...all].some((x) => DB_SENSITIVE_TOKENS.has(x))) return true;
    const pair = (a, b) => variants.some((v, i) =>
      v.has(a) && variants[i + 1] && variants[i + 1].has(b));
    const triple = (a, b, c) => variants.some((v, i) =>
      v.has(a) && variants[i + 1] && variants[i + 1].has(b)
      && variants[i + 2] && variants[i + 2].has(c));
    // Abbreviation combos: pass is a credential head alone or
    // qualified (dbPass, passHash), not a boarding/guest/season
    // pass; hash only with a credential head, not hashBrown.
    if (has("pass") && !has("boarding", "guest", "visitor", "event",
      "season", "day", "parking", "press", "annual", "monthly",
      "weekly", "transit", "bus", "rail", "ski", "lift", "backstage",
      "vip", "through", "rate")) return true;
    if (has("hash") && has("pass", "password", "pwd", "secret",
      "token", "credential", "cred", "nt", "ntlm", "lm", "user",
      "account", "auth", "login", "session", "api", "verifier", "netntlm",
      "salted", "stored", "md5", "sha1", "sha256", "sha512",
      "bcrypt", "argon", "verif", "checksum")) return true;
    if (toks.length === 1 && has("hash", "key")) return true;
    if (has("recovery") && has("key", "code", "phrase", "seed",
      "word", "words", "answer")) return true;
    // Service-account credential material (pass 6):
    // serviceAccountJson/Key/Credentials carry the key itself;
    // a bare serviceAccount name is an identity and keeps.
    if (pair("service", "account")
      && has("json", "key", "credential", "credentials", "secret",
        "token", "password", "file", "blob")) return true;
    // Key-head class (pass 4): any *Key / key*Material label is key
    // material (ssh/deploy/license/activation/account/tls/cert/
    // authenticator/radius…), not an enumerated pair list. The
    // public-key carve-out above stays; schema structure
    // (primary/foreign key) and key metadata (keyName/keyId/
    // keyType) are not the key itself. keyboard/keystone/keynote/
    // monkey are single tokens, never the `key` token.
    const last = variants[variants.length - 1];
    if (has("key")
      && !["name", "id", "type", "column", "field", "index"].some((t) => last.has(t))
      && !(has("primary", "foreign") && !has("ssh", "api", "private", "secret", "deploy"))) {
      return true;
    }
    // Concatenated compounds with no camel hump (sshkey, ntlmhash,
    // backupphrase): the head suffix classifies, benign whole
    // words ending in -key (monkey, turkey, hockey) keep.
    const KEY_WORDS = new Set(["monkey", "turkey", "donkey", "hockey",
      "whiskey", "jockey", "publickey", "rehash", "mishmash"]);
    for (const x of all) {
      if (KEY_WORDS.has(x)) continue;
      if (x.length > 4 && x.endsWith("key") && !x.endsWith("publickey")) return true;
      if (/^key(?:material|store|file|pair|ring|vault|data|blob)$/.test(x)) return true;
      if (/^(?:nt|ntlm|lm|password|pass|pwd|user|account|auth|login|credential|secret|token|verifier|salted|stored)hash$/.test(x)) return true;
      if (/^(?:backup|seed|recovery|mnemonic|secret)phrase$/.test(x)) return true;
      // Concatenated *-passwd heads (domoticz wwwpasswd, htpasswd)
      // classify whole; a bare passwd token already does.
      if (x.length > 6 && x.endsWith("passwd")) return true;
      // Concatenated *-password heads (lightningd rpcpassword)
      // and macaroon credential-file heads (lnd
      // adminmacaroonpath) classify whole; a bare password
      // token already does, password-env/-file flag spellings
      // keep above.
      if (x.length > 8 && x.endsWith("password")) return true;
      if (x.includes("macaroon")) return true;
      if (/^(?:database|redis|db|mongo|postgres|mysql|connection|conn|jdbc)url$/.test(x)) return true;
    }
    // Connection-string / service-URL / signature / phrase heads:
    // connectionString, databaseUrl and redisUrl carry credentials
    // in the value; connectionName/databaseName/hostName and
    // profile/avatar URLs are names, not credentials, and keep.
    if (pair("connection", "string") || pair("connection", "url")
      || pair("connection", "uri") || pair("connect", "string")
      || pair("connect", "url") || pair("connect", "uri")
      || pair("conn", "string")
      || pair("conn", "url") || pair("access", "signature")
      || pair("shared", "signature") || pair("community", "string")
      || pair("backup", "phrase") || pair("mnemonic", "phrase")
      || pair("signed", "url") || pair("presigned", "url")) return true;
    if ((has("url") || has("uri")) && has("database", "db", "redis",
      "mongo", "mongodb", "postgres", "postgresql", "mysql",
      "mariadb", "sqlserver", "oracle", "rabbitmq", "amqp", "kafka",
      "elasticsearch", "cassandra", "dynamodb", "firebase", "jdbc",
      "odbc", "broker", "cache")) return true;
    if (has("ticket") && has("auth", "session", "kerberos", "login", "granting", "service", "proxy")) return true;
    // Pass 20 place-code / config-contents classes, structural:
    // a <place> code label (concert-hall / opera-house join their
    // head tokens) and a <service> config contents label are
    // credentials like their pass 8-19 kin; benign code heads
    // (country/coupon/product/status/area/zip) and plain config
    // names keep. An app/encryption/signing/hash/db salt carries
    // the secret half like the session/cookie/token/master salt
    // kin; a bare salt label stays residue.
    const PLACE20 = new Set(["amphitheatre", "arena", "ballroom",
      "concerthall", "operahouse", "theatre", "cinema", "dome",
      "minaret", "gurdwara", "mandir", "stupa", "ziggurat", "pyramid",
      "mausoleum", "catacomb", "ossuary", "morgue", "mortuary",
      "crematorium"]);
    if (toks.length > 1 && last.has("code")
      && PLACE20.has(toks.slice(0, -1).join(""))) return true;
    const CONFIG20 = new Set(["netflow", "sflow", "ipfix", "ospfv3",
      "telnet", "http", "https", "capwap", "dmvpn", "getvpn", "lisp",
      "otv", "fabricpath"]);
    if (toks.length > 2
      && variants[variants.length - 2].has("config")
      && (last.has("contents") || last.has("content"))
      && CONFIG20.has(toks.slice(0, -2).join(""))) return true;
    if (pair("app", "salt") || pair("encryption", "salt")
      || pair("signing", "salt") || pair("hash", "salt")
      || pair("db", "salt")) return true;
    // Pass 21 place-code / config-contents classes, structural:
    // same set-based heads as pass 20 — a <place> code label and
    // a <service> config contents label are credentials like
    // their pass 8-20 kin; benign code heads and plain config
    // names keep. An api/admin/user/server/client/storage/
    // backup/identity salt carries the secret half like the
    // app/encryption/signing/hash/db salt kin; a bare salt
    // label stays residue.
    const PLACE21 = new Set(["sawmill", "gristmill", "smelter",
      "slaughterhouse", "kennel", "windpump", "pumphouse",
      "tollhouse", "courthouse", "firehouse", "schoolhouse",
      "farmhouse", "townhouse", "doghouse", "cowhouse",
      "storehouse", "coachhouse", "winterhouse", "goosehouse",
      "pigsty"]);
    if (toks.length > 1 && last.has("code")
      && PLACE21.has(toks.slice(0, -1).join(""))) return true;
    const CONFIG21 = new Set(["iscsi", "fcoe", "infiniband",
      "lorawan", "modbus", "bacnet", "dnp3", "profinet",
      "ethercat", "devicenet", "canopen", "knx", "enocean"]);
    if (toks.length > 2
      && variants[variants.length - 2].has("config")
      && (last.has("contents") || last.has("content"))
      && CONFIG21.has(toks.slice(0, -2).join(""))) return true;
    if (pair("api", "salt") || pair("admin", "salt")
      || pair("user", "salt") || pair("server", "salt")
      || pair("client", "salt") || pair("storage", "salt")
      || pair("backup", "salt") || pair("identity", "salt")) return true;
    // Pass 22 label classes, generic in the head (no fresh
    // names): ANY *ConfigContents label (bare configContents
    // included, camel/snake/kebab/concatenated) carries the
    // config itself; ANY *houseCode label is the house entry
    // code; ANY <word>-salt / <word>Salt label carries the
    // secret half (the flag form --<word>-salt rides this
    // classifier), while a bare salt stays residue. A class
    // label plus a Value tail still masks. Benign controls
    // keep above: country/zip/status/response codes (no house
    // head), salt metadata tails (algorithm/length/name) and
    // config metadata tails (name/length) are metadata
    // suffixes and returned false earlier.
    const core22 = (toks.length > 1 && last.has("value"))
      ? toks.slice(0, -1) : toks;
    const coreJoined22 = core22.join("");
    if (coreJoined22.endsWith("configcontents")
      || coreJoined22.endsWith("configcontent")) return true;
    if (coreJoined22.endsWith("housecode")) return true;
    if (core22.length > 1
      && variants[core22.length - 1].has("salt")) return true;
    if (core22.length === 1 && coreJoined22.length > 7
      && coreJoined22.endsWith("salt")
      && !["basalt", "seasalt", "rocksalt"].includes(coreJoined22)) return true;
    return pair("api", "key") || pair("access", "key") || pair("private", "key")
      || pair("signing", "key") || pair("encryption", "key") || pair("master", "key")
      || pair("secret", "key") || pair("recovery", "key")
      || pair("social", "security") || pair("credit", "card") || pair("card", "number")
      || pair("driver", "license") || pair("drivers", "license")
      || pair("driver", "licence") || pair("drivers", "licence")
      || pair("verification", "code") || pair("reset", "code")
      || pair("security", "code") || pair("security", "answer")
      || pair("security", "question")
      || pair("confirmation", "code") || pair("recovery", "code")
      || pair("backup", "code") || pair("login", "code") || pair("access", "code")
      // Entry-code class (pass 5): activation/door/unlock/entry/
      // gate/alarm/lock codes are credentials; benign code heads
      // (country/coupon/product/status/area/zip) keep.
      || pair("activation", "code") || pair("door", "code")
      || pair("unlock", "code") || pair("entry", "code")
      || pair("gate", "code") || pair("alarm", "code")
      || pair("lock", "code") || pair("safe", "code")
      // Pass 6 entry-code kin: pairing/device/garage codes are
      // credentials like door/entry codes. Pass 7 kin:
      // emergency/invite/keypad/vault codes, and a SAML
      // response carries the assertion itself.
      || pair("pairing", "code") || pair("device", "code")
      || pair("garage", "code") || pair("emergency", "code")
      || pair("invite", "code") || pair("keypad", "code")
      || pair("vault", "code") || pair("saml", "response")
      // Pass 8 entry-code kin + credential-file contents: the
      // contents of a keytab/pgpass/netrc/kubeconfig are the
      // credentials themselves.
      || pair("panic", "code") || pair("duress", "code")
      || pair("override", "code") || pair("supervisor", "code")
      || pair("till", "code") || pair("locker", "code")
      || pair("puk", "code") || pair("keytab", "contents")
      || pair("keytab", "content") || pair("pgpass", "contents")
      || pair("pgpass", "content") || pair("netrc", "contents")
      || pair("netrc", "content") || pair("kubeconfig", "contents")
      || pair("kubeconfig", "content")
      // Pass 9 entry/setup-code kin + credential-file contents:
      // the contents of a docker config / npmrc / pypirc are the
      // credentials themselves, like keytab/netrc contents.
      || pair("disarm", "code") || pair("keybox", "code")
      || pair("lockbox", "code") || pair("mailbox", "code")
      || pair("parcel", "code") || pair("pickup", "code")
      || pair("guest", "code") || pair("visitor", "code")
      || pair("master", "code") || pair("engineer", "code")
      || pair("technician", "code") || pair("installer", "code")
      || pair("maintenance", "code") || pair("setup", "code")
      || triple("docker", "config", "contents")
      || triple("docker", "config", "content")
      || pair("dockerconfig", "contents")
      || pair("dockerconfig", "content")
      || pair("npmrc", "contents") || pair("npmrc", "content")
      || pair("pypirc", "contents") || pair("pypirc", "content")
      // Pass 10 building/staff-code kin + credential-file
      // contents: the contents of an env/dotenv/vault/wallet
      // file are the credentials themselves.
      || pair("elevator", "code") || pair("turnstile", "code")
      || pair("barrier", "code") || pair("shutter", "code")
      || pair("storeroom", "code") || pair("janitor", "code")
      || pair("cleaner", "code") || pair("concierge", "code")
      || pair("doorman", "code") || pair("caretaker", "code")
      || pair("superintendent", "code") || pair("landlord", "code")
      || triple("env", "file", "contents")
      || triple("env", "file", "content")
      || pair("envfile", "contents") || pair("envfile", "content")
      || pair("dotenv", "contents") || pair("dotenv", "content")
      || triple("vault", "file", "contents")
      || triple("vault", "file", "content")
      || pair("vaultfile", "contents") || pair("vaultfile", "content")
      || triple("wallet", "file", "contents")
      || triple("wallet", "file", "content")
      || pair("walletfile", "contents") || pair("walletfile", "content")
      // Pass 11 building/staff-code kin + credential-file
      // contents: htpasswd/shadow/ssh-config/pem/pfx/jks/sops
      // file contents are the credentials themselves.
      || pair("lobby", "code") || pair("foyer", "code")
      || pair("stairwell", "code") || pair("basement", "code")
      || pair("rooftop", "code") || pair("utility", "code")
      || pair("boiler", "code") || pair("housekeeping", "code")
      || pair("porter", "code") || pair("valet", "code")
      || pair("reception", "code") || triple("front", "desk", "code")
      || pair("frontdesk", "code")
      || pair("htpasswd", "contents") || pair("htpasswd", "content")
      || triple("shadow", "file", "contents")
      || triple("shadow", "file", "content")
      || pair("shadowfile", "contents") || pair("shadowfile", "content")
      || triple("ssh", "config", "contents")
      || triple("ssh", "config", "content")
      || pair("sshconfig", "contents") || pair("sshconfig", "content")
      || triple("pem", "file", "contents") || triple("pem", "file", "content")
      || pair("pemfile", "contents") || pair("pemfile", "content")
      || triple("pfx", "file", "contents") || triple("pfx", "file", "content")
      || pair("pfxfile", "contents") || pair("pfxfile", "content")
      || triple("jks", "file", "contents") || triple("jks", "file", "content")
      || pair("jksfile", "contents") || pair("jksfile", "content")
      || triple("sops", "file", "contents")
      || triple("sops", "file", "content")
      || pair("sopsfile", "contents") || pair("sopsfile", "content")
      // Pass 12 building/staff-code kin + credential-file
      // contents: terraform-state/ansible-vault/wireguard-config/
      // openvpn-config/azure-profile contents are the credentials
      // themselves.
      || pair("atrium", "code") || pair("mezzanine", "code")
      || pair("penthouse", "code") || pair("terrace", "code")
      || pair("balcony", "code") || pair("parking", "code")
      || triple("loading", "dock", "code")
      || pair("loadingdock", "code") || pair("freight", "code")
      || pair("custodian", "code") || pair("bellhop", "code")
      || pair("groundskeeper", "code") || pair("pool", "code")
      || pair("spa", "code") || pair("gym", "code")
      || pair("sauna", "code") || pair("gatehouse", "code")
      || pair("guardhouse", "code") || pair("watchman", "code")
      || pair("patrol", "code") || pair("clubhouse", "code")
      || triple("wine", "cellar", "code") || pair("winecellar", "code")
      || triple("storage", "unit", "code") || pair("storageunit", "code")
      || triple("terraform", "state", "contents")
      || triple("terraform", "state", "content")
      || pair("terraformstate", "contents")
      || pair("terraformstate", "content")
      || triple("ansible", "vault", "contents")
      || triple("ansible", "vault", "content")
      || pair("ansiblevault", "contents") || pair("ansiblevault", "content")
      || triple("wireguard", "config", "contents")
      || triple("wireguard", "config", "content")
      || pair("wireguardconfig", "contents")
      || pair("wireguardconfig", "content")
      || triple("openvpn", "config", "contents")
      || triple("openvpn", "config", "content")
      || pair("openvpnconfig", "contents") || pair("openvpnconfig", "content")
      || triple("azure", "profile", "contents")
      || triple("azure", "profile", "content")
      || pair("azureprofile", "contents") || pair("azureprofile", "content")
      // Pass 13 place-code kin + config/profile contents: the
      // contents of an openrc/sasl/ldap/radius/tacacs/wifi/
      // vpn-profile/proxy/bluetooth config are the credentials
      // themselves; user/code-verifier/oauth-verifier params
      // carry the secret half of their flows (promo/coupon/
      // referral codes keep).
      || pair("concourse", "code") || pair("courtyard", "code")
      || pair("driveway", "code") || pair("carport", "code")
      || pair("attic", "code") || pair("porch", "code")
      || pair("pantry", "code") || pair("laundry", "code")
      || pair("workshop", "code") || pair("greenhouse", "code")
      || pair("cabana", "code") || pair("gazebo", "code")
      || pair("pavilion", "code") || pair("marina", "code")
      || pair("hangar", "code") || pair("stable", "code")
      || pair("barn", "code") || pair("shed", "code")
      || pair("cottage", "code") || pair("loft", "code")
      || pair("openrc", "contents") || pair("openrc", "content")
      || triple("sasl", "config", "contents")
      || triple("sasl", "config", "content")
      || pair("saslconfig", "contents") || pair("saslconfig", "content")
      || triple("ldap", "config", "contents")
      || triple("ldap", "config", "content")
      || pair("ldapconfig", "contents") || pair("ldapconfig", "content")
      || triple("radius", "config", "contents")
      || triple("radius", "config", "content")
      || pair("radiusconfig", "contents") || pair("radiusconfig", "content")
      || triple("tacacs", "config", "contents")
      || triple("tacacs", "config", "content")
      || pair("tacacsconfig", "contents") || pair("tacacsconfig", "content")
      || triple("wifi", "config", "contents")
      || triple("wifi", "config", "content")
      || pair("wificonfig", "contents") || pair("wificonfig", "content")
      || triple("vpn", "profile", "contents")
      || triple("vpn", "profile", "content")
      || pair("vpnprofile", "contents") || pair("vpnprofile", "content")
      || triple("proxy", "config", "contents")
      || triple("proxy", "config", "content")
      || pair("proxyconfig", "contents") || pair("proxyconfig", "content")
      || triple("bluetooth", "config", "contents")
      || triple("bluetooth", "config", "content")
      || pair("bluetoothconfig", "contents")
      || pair("bluetoothconfig", "content")
      || pair("user", "code") || pair("code", "verifier")
      || pair("oauth", "verifier")
      // Pass 14 place-code kin + service config contents: the
      // contents of a kerberos/dhcp/dns/smtp/imap/pop3/ftp/
      // ipsec/l2tp/pptp/sstp/openconnect/ikev2 config are the
      // credentials themselves; bt/hmac signature and enc
      // resp/req params carry the signed/encrypted payload.
      || pair("conservatory", "code") || pair("sunroom", "code")
      || pair("mudroom", "code") || pair("vestibule", "code")
      || pair("alcove", "code") || pair("cellar", "code")
      || pair("boathouse", "code") || pair("lighthouse", "code")
      || pair("treehouse", "code") || pair("guesthouse", "code")
      || pair("poolhouse", "code")
      || triple("carriage", "house", "code")
      || pair("carriagehouse", "code") || pair("summerhouse", "code")
      || pair("orangery", "code") || pair("loggia", "code")
      || pair("portico", "code") || pair("pergola", "code")
      || pair("patio", "code") || pair("veranda", "code")
      || pair("breezeway", "code")
      || triple("kerberos", "config", "contents")
      || triple("kerberos", "config", "content")
      || pair("kerberosconfig", "contents") || pair("kerberosconfig", "content")
      || triple("dhcp", "config", "contents") || triple("dhcp", "config", "content")
      || pair("dhcpconfig", "contents") || pair("dhcpconfig", "content")
      || triple("dns", "config", "contents") || triple("dns", "config", "content")
      || pair("dnsconfig", "contents") || pair("dnsconfig", "content")
      || triple("smtp", "config", "contents") || triple("smtp", "config", "content")
      || pair("smtpconfig", "contents") || pair("smtpconfig", "content")
      || triple("imap", "config", "contents") || triple("imap", "config", "content")
      || pair("imapconfig", "contents") || pair("imapconfig", "content")
      || triple("pop3", "config", "contents") || triple("pop3", "config", "content")
      || pair("pop3config", "contents") || pair("pop3config", "content")
      || triple("ftp", "config", "contents") || triple("ftp", "config", "content")
      || pair("ftpconfig", "contents") || pair("ftpconfig", "content")
      || triple("ipsec", "config", "contents") || triple("ipsec", "config", "content")
      || pair("ipsecconfig", "contents") || pair("ipsecconfig", "content")
      || triple("l2tp", "config", "contents") || triple("l2tp", "config", "content")
      || pair("l2tpconfig", "contents") || pair("l2tpconfig", "content")
      || triple("pptp", "config", "contents") || triple("pptp", "config", "content")
      || pair("pptpconfig", "contents") || pair("pptpconfig", "content")
      || triple("sstp", "config", "contents") || triple("sstp", "config", "content")
      || pair("sstpconfig", "contents") || pair("sstpconfig", "content")
      || triple("openconnect", "config", "contents")
      || triple("openconnect", "config", "content")
      || pair("openconnectconfig", "contents")
      || pair("openconnectconfig", "content")
      || triple("ikev2", "config", "contents") || triple("ikev2", "config", "content")
      || pair("ikev2config", "contents") || pair("ikev2config", "content")
      || pair("bt", "signature") || pair("hmac", "signature")
      || pair("enc", "resp") || pair("enc", "req")
      // Pass 15 place-code kin + service config contents: the
      // contents of an ntp/syslog/tftp/nfs/smb/afp/webdav/
      // caldav/carddav/xmpp/sip/stun/turn config are the
      // credentials themselves.
      || pair("rotunda", "code") || pair("cupola", "code")
      || pair("belvedere", "code") || pair("dovecote", "code")
      || pair("icehouse", "code") || pair("bothy", "code")
      || pair("folly", "code") || pair("apiary", "code")
      || pair("aviary", "code") || pair("menagerie", "code")
      || pair("solarium", "code")
      || triple("winter", "garden", "code")
      || pair("wintergarden", "code") || pair("glasshouse", "code")
      || pair("hothouse", "code") || pair("fernery", "code")
      || triple("camellia", "house", "code")
      || pair("camelliahouse", "code")
      || triple("orangery", "annex", "code")
      || pair("orangeryannex", "code")
      || triple("summer", "kitchen", "code")
      || pair("summerkitchen", "code") || pair("washhouse", "code")
      || triple("ntp", "config", "contents") || triple("ntp", "config", "content")
      || pair("ntpconfig", "contents") || pair("ntpconfig", "content")
      || triple("syslog", "config", "contents") || triple("syslog", "config", "content")
      || pair("syslogconfig", "contents") || pair("syslogconfig", "content")
      || triple("tftp", "config", "contents") || triple("tftp", "config", "content")
      || pair("tftpconfig", "contents") || pair("tftpconfig", "content")
      || triple("nfs", "config", "contents") || triple("nfs", "config", "content")
      || pair("nfsconfig", "contents") || pair("nfsconfig", "content")
      || triple("smb", "config", "contents") || triple("smb", "config", "content")
      || pair("smbconfig", "contents") || pair("smbconfig", "content")
      || triple("afp", "config", "contents") || triple("afp", "config", "content")
      || pair("afpconfig", "contents") || pair("afpconfig", "content")
      || triple("webdav", "config", "contents") || triple("webdav", "config", "content")
      || pair("webdavconfig", "contents") || pair("webdavconfig", "content")
      || triple("caldav", "config", "contents") || triple("caldav", "config", "content")
      || pair("caldavconfig", "contents") || pair("caldavconfig", "content")
      || triple("carddav", "config", "contents") || triple("carddav", "config", "content")
      || pair("carddavconfig", "contents") || pair("carddavconfig", "content")
      || triple("xmpp", "config", "contents") || triple("xmpp", "config", "content")
      || pair("xmppconfig", "contents") || pair("xmppconfig", "content")
      || triple("sip", "config", "contents") || triple("sip", "config", "content")
      || pair("sipconfig", "contents") || pair("sipconfig", "content")
      || triple("stun", "config", "contents") || triple("stun", "config", "content")
      || pair("stunconfig", "contents") || pair("stunconfig", "content")
      || triple("turn", "config", "contents") || triple("turn", "config", "content")
      || pair("turnconfig", "contents") || pair("turnconfig", "content")
      // Pass 16 place-code kin + network config contents: the
      // contents of a bgp/ospf/mpls/vrf/qos/acl/nat/cache/queue/
      // broker/registry/search/metrics config are the
      // credentials themselves; a Plex claim token, a root pw,
      // a verif hash and a Paytm checksum carry the secret half.
      || pair("bandstand", "code") || pair("cloister", "code")
      || pair("arcade", "code") || pair("colonnade", "code")
      || pair("playhouse", "code") || pair("dollhouse", "code")
      || pair("windmill", "code") || pair("watermill", "code")
      || pair("henhouse", "code") || pair("duckhouse", "code")
      || pair("bathhouse", "code") || pair("lodge", "code")
      || pair("cabin", "code") || pair("chalet", "code")
      || pair("villa", "code") || pair("manor", "code")
      || pair("castle", "code") || pair("tower", "code")
      || pair("turret", "code") || pair("crypt", "code")
      || triple("bgp", "config", "contents") || triple("bgp", "config", "content")
      || pair("bgpconfig", "contents") || pair("bgpconfig", "content")
      || triple("ospf", "config", "contents") || triple("ospf", "config", "content")
      || pair("ospfconfig", "contents") || pair("ospfconfig", "content")
      || triple("mpls", "config", "contents") || triple("mpls", "config", "content")
      || pair("mplsconfig", "contents") || pair("mplsconfig", "content")
      || triple("vrf", "config", "contents") || triple("vrf", "config", "content")
      || pair("vrfconfig", "contents") || pair("vrfconfig", "content")
      || triple("qos", "config", "contents") || triple("qos", "config", "content")
      || pair("qosconfig", "contents") || pair("qosconfig", "content")
      || triple("acl", "config", "contents") || triple("acl", "config", "content")
      || pair("aclconfig", "contents") || pair("aclconfig", "content")
      || triple("nat", "config", "contents") || triple("nat", "config", "content")
      || pair("natconfig", "contents") || pair("natconfig", "content")
      || triple("cache", "config", "contents") || triple("cache", "config", "content")
      || pair("cacheconfig", "contents") || pair("cacheconfig", "content")
      || triple("queue", "config", "contents") || triple("queue", "config", "content")
      || pair("queueconfig", "contents") || pair("queueconfig", "content")
      || triple("broker", "config", "contents") || triple("broker", "config", "content")
      || pair("brokerconfig", "contents") || pair("brokerconfig", "content")
      || triple("registry", "config", "contents") || triple("registry", "config", "content")
      || pair("registryconfig", "contents") || pair("registryconfig", "content")
      || triple("search", "config", "contents") || triple("search", "config", "content")
      || pair("searchconfig", "contents") || pair("searchconfig", "content")
      || triple("metrics", "config", "contents") || triple("metrics", "config", "content")
      || pair("metricsconfig", "contents") || pair("metricsconfig", "content")
      || pair("plex", "claim") || pair("root", "pw")
      || pair("verif", "hash") || pair("paytm", "checksum")
      // Pass 17 place-code kin + service config contents: the
      // contents of a firewall/mail/web/app/db/tls/ssl/voip/
      // ethernet/vlan/trunk/spanning-tree config are the
      // credentials themselves.
      || pair("smokehouse", "code") || pair("springhouse", "code")
      || pair("watchtower", "code") || pair("granary", "code")
      || pair("silo", "code") || pair("millhouse", "code")
      || pair("bakehouse", "code") || pair("brewhouse", "code")
      || pair("distillery", "code") || pair("tannery", "code")
      || pair("foundry", "code") || pair("smithy", "code")
      || pair("forge", "code") || pair("kiln", "code")
      || pair("quarry", "code")
      || triple("firewall", "config", "contents") || triple("firewall", "config", "content")
      || pair("firewallconfig", "contents") || pair("firewallconfig", "content")
      || triple("mail", "config", "contents") || triple("mail", "config", "content")
      || pair("mailconfig", "contents") || pair("mailconfig", "content")
      || triple("web", "config", "contents") || triple("web", "config", "content")
      || pair("webconfig", "contents") || pair("webconfig", "content")
      || triple("app", "config", "contents") || triple("app", "config", "content")
      || pair("appconfig", "contents") || pair("appconfig", "content")
      || triple("db", "config", "contents") || triple("db", "config", "content")
      || pair("dbconfig", "contents") || pair("dbconfig", "content")
      || triple("tls", "config", "contents") || triple("tls", "config", "content")
      || pair("tlsconfig", "contents") || pair("tlsconfig", "content")
      || triple("ssl", "config", "contents") || triple("ssl", "config", "content")
      || pair("sslconfig", "contents") || pair("sslconfig", "content")
      || triple("voip", "config", "contents") || triple("voip", "config", "content")
      || pair("voipconfig", "contents") || pair("voipconfig", "content")
      || triple("ethernet", "config", "contents") || triple("ethernet", "config", "content")
      || pair("ethernetconfig", "contents") || pair("ethernetconfig", "content")
      || triple("vlan", "config", "contents") || triple("vlan", "config", "content")
      || pair("vlanconfig", "contents") || pair("vlanconfig", "content")
      || triple("trunk", "config", "contents") || triple("trunk", "config", "content")
      || pair("trunkconfig", "contents") || pair("trunkconfig", "content")
      || (triple("spanning", "tree", "config")
        && (pair("config", "contents") || pair("config", "content")))
      || triple("spanningtree", "config", "contents") || triple("spanningtree", "config", "content")
      || pair("spanningtreeconfig", "contents") || pair("spanningtreeconfig", "content")
      // Pass 18 place-code kin + network config contents: the
      // contents of an isis/eigrp/rip/ldp/rsvp/pim/igmp/mld/
      // bfd/lldp/lacp/evpn/vxlan config are the credentials
      // themselves.
      || pair("observatory", "code") || pair("planetarium", "code")
      || pair("aquarium", "code") || pair("arboretum", "code")
      || pair("herbarium", "code") || pair("vivarium", "code")
      || pair("terrarium", "code") || pair("brewery", "code")
      || pair("winery", "code") || pair("creamery", "code")
      || pair("cannery", "code") || pair("refinery", "code")
      || pair("colliery", "code") || pair("saltworks", "code")
      || pair("gasworks", "code") || pair("brickworks", "code")
      || pair("ironworks", "code") || pair("steelworks", "code")
      || pair("glassworks", "code") || pair("pottery", "code")
      || triple("isis", "config", "contents") || triple("isis", "config", "content")
      || pair("isisconfig", "contents") || pair("isisconfig", "content")
      || triple("eigrp", "config", "contents") || triple("eigrp", "config", "content")
      || pair("eigrpconfig", "contents") || pair("eigrpconfig", "content")
      || triple("rip", "config", "contents") || triple("rip", "config", "content")
      || pair("ripconfig", "contents") || pair("ripconfig", "content")
      || triple("ldp", "config", "contents") || triple("ldp", "config", "content")
      || pair("ldpconfig", "contents") || pair("ldpconfig", "content")
      || triple("rsvp", "config", "contents") || triple("rsvp", "config", "content")
      || pair("rsvpconfig", "contents") || pair("rsvpconfig", "content")
      || triple("pim", "config", "contents") || triple("pim", "config", "content")
      || pair("pimconfig", "contents") || pair("pimconfig", "content")
      || triple("igmp", "config", "contents") || triple("igmp", "config", "content")
      || pair("igmpconfig", "contents") || pair("igmpconfig", "content")
      || triple("mld", "config", "contents") || triple("mld", "config", "content")
      || pair("mldconfig", "contents") || pair("mldconfig", "content")
      || triple("bfd", "config", "contents") || triple("bfd", "config", "content")
      || pair("bfdconfig", "contents") || pair("bfdconfig", "content")
      || triple("lldp", "config", "contents") || triple("lldp", "config", "content")
      || pair("lldpconfig", "contents") || pair("lldpconfig", "content")
      || triple("lacp", "config", "contents") || triple("lacp", "config", "content")
      || pair("lacpconfig", "contents") || pair("lacpconfig", "content")
      || triple("evpn", "config", "contents") || triple("evpn", "config", "content")
      || pair("evpnconfig", "contents") || pair("evpnconfig", "content")
      || triple("vxlan", "config", "contents") || triple("vxlan", "config", "content")
      || pair("vxlanconfig", "contents") || pair("vxlanconfig", "content")
      // Pass 19 place-code kin + network config contents: the
      // contents of a vrrp/hsrp/glbp/segment-routing/srte/
      // flex-algo/ti-lfa/gre/dot1x/macsec/dhcpv6/slaac/ndp
      // config are the credentials themselves; a granting
      // ticket, a netntlm hash, a shadow entry and a crypto
      // master salt carry the secret half.
      || pair("gymnasium", "code") || pair("auditorium", "code")
      || pair("stadium", "code") || pair("coliseum", "code")
      || pair("chapel", "code") || pair("cathedral", "code")
      || pair("monastery", "code") || pair("convent", "code")
      || pair("seminary", "code") || pair("rectory", "code")
      || pair("vicarage", "code") || pair("mosque", "code")
      || pair("temple", "code") || pair("shrine", "code")
      || pair("pagoda", "code") || pair("synagogue", "code")
      || pair("basilica", "code") || pair("abbey", "code")
      || pair("priory", "code") || pair("hermitage", "code")
      || triple("vrrp", "config", "contents") || triple("vrrp", "config", "content")
      || pair("vrrpconfig", "contents") || pair("vrrpconfig", "content")
      || triple("hsrp", "config", "contents") || triple("hsrp", "config", "content")
      || pair("hsrpconfig", "contents") || pair("hsrpconfig", "content")
      || triple("glbp", "config", "contents") || triple("glbp", "config", "content")
      || pair("glbpconfig", "contents") || pair("glbpconfig", "content")
      || (triple("segment", "routing", "config")
        && (pair("config", "contents") || pair("config", "content")))
      || triple("segmentrouting", "config", "contents") || triple("segmentrouting", "config", "content")
      || pair("segmentroutingconfig", "contents") || pair("segmentroutingconfig", "content")
      || triple("srte", "config", "contents") || triple("srte", "config", "content")
      || pair("srteconfig", "contents") || pair("srteconfig", "content")
      || (triple("flex", "algo", "config")
        && (pair("config", "contents") || pair("config", "content")))
      || triple("flexalgo", "config", "contents") || triple("flexalgo", "config", "content")
      || pair("flexalgoconfig", "contents") || pair("flexalgoconfig", "content")
      || (triple("ti", "lfa", "config")
        && (pair("config", "contents") || pair("config", "content")))
      || triple("tilfa", "config", "contents") || triple("tilfa", "config", "content")
      || pair("tilfaconfig", "contents") || pair("tilfaconfig", "content")
      || triple("gre", "config", "contents") || triple("gre", "config", "content")
      || pair("greconfig", "contents") || pair("greconfig", "content")
      || triple("dot1x", "config", "contents") || triple("dot1x", "config", "content")
      || pair("dot1xconfig", "contents") || pair("dot1xconfig", "content")
      || triple("macsec", "config", "contents") || triple("macsec", "config", "content")
      || pair("macsecconfig", "contents") || pair("macsecconfig", "content")
      || triple("dhcpv6", "config", "contents") || triple("dhcpv6", "config", "content")
      || pair("dhcpv6config", "contents") || pair("dhcpv6config", "content")
      || triple("slaac", "config", "contents") || triple("slaac", "config", "content")
      || pair("slaacconfig", "contents") || pair("slaacconfig", "content")
      || triple("ndp", "config", "contents") || triple("ndp", "config", "content")
      || pair("ndpconfig", "contents") || pair("ndpconfig", "content")
      || pair("granting", "ticket") || pair("netntlm", "hash")
      || pair("shadow", "entry") || triple("crypto", "master", "salt")
      || pair("master", "salt") || pair("crypto", "salt")
      || pair("sms", "code") || pair("email", "code")
      || pair("seed", "phrase") || pair("private", "seed")
      || pair("factor", "code") || triple("one", "time", "code")
      || triple("two", "factor", "code");
  }
  // Scrub free text (history SQL/errors, bench echoes, legacy names):
  // vendor-shaped values, URL passwords, Bearer/Basic tokens, and any
  // assignment, comparison or syntax position whose label the one
  // classifier calls sensitive — quoted or bare, camel or snake,
  // WHERE literal (IN list, BETWEEN bounds, function-wrapped label,
  // reversed comparison), INSERT..VALUES position, CSV column under
  // a sensitive header, CLI flag value, or `label=value` buried
  // inside another quoted string. Benign labels/values keep exactly,
  // recursing into their value so a buried assignment still masks.
  // Every recursion is on a strictly smaller string, so it ends.
  // Every literal form the dialects use: Oracle q-quote, dollar
  // quote ($$…$$ / $tag$…$tag$), prefixed (N'…', E'…', U&'…'),
  // escaped-quote, double-quoted and backtick literals.
  const DB_LITERAL_SRC = String.raw`q'\[[^\]]*\]'|q'\([^)]*\)'|q'\{[^}]*\}'|q'<[^>]*>'|q'([^A-Za-z0-9\s])[\s\S]*?\1'|(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)[\s\S]*?\2|(?:U&|[NEBX])?'(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*"|` + "`[^`]*`";
  function dbFindLiterals(text) {
    const re = new RegExp(DB_LITERAL_SRC, "gi");
    const out = []; let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    return out;
  }
  function dbLiteralContent(lit) {
    const t = lit.text;
    let m = t.match(/^q'[\[({<]([\s\S]*)[\])}>]'$/i)
      || t.match(/^q'[^A-Za-z0-9\s]([\s\S]*)[^A-Za-z0-9\s]'$/i)
      || t.match(/^(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)([\s\S]*)\1$/)
      || t.match(/^(?:U&|[NEBX])?'([\s\S]*)'$/i)
      || t.match(/^"([\s\S]*)"$/)
      || t.match(/^`([\s\S]*)`$/);
    if (!m) return t;
    return m[m.length - 1];
  }
  function dbMaskLiteralText(lit) {
    const t = lit.text;
    let m;
    if ((m = t.match(/^(q'[\[({<])[\s\S]*([\])}>]')$/i))) return `${m[1]}[masked]${m[2]}`;
    if ((m = t.match(/^(q'[^A-Za-z0-9\s])[\s\S]*([^A-Za-z0-9\s]')$/i))) return `${m[1]}[masked]${m[2]}`;
    if ((m = t.match(/^(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)[\s\S]*(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)$/))) return `${m[1]}[masked]${m[2]}`;
    if ((m = t.match(/^((?:U&|[NEBX])?')[\s\S]*(')$/i))) return `${m[1]}[masked]${m[2]}`;
    if (t.startsWith('"')) return '"[masked]"';
    if (t.startsWith("`")) return "`[masked]`";
    return "[masked]";
  }
  // A literal whose content names a sensitive key (JSON path
  // '{password}' / '$.password', a quoted 'password' key before
  // => / : / =, a ->> 'password' extraction) makes its sibling
  // value literal sensitive, while the key name itself keeps.
  function dbLiteralIsSensitiveKey(text, lit) {
    const content = dbLiteralContent(lit).trim();
    const before = text.slice(0, lit.start).trimEnd();
    const after = text.slice(lit.end, lit.end + 8);
    if (/^\{[^}]*\}$/.test(content) || /^\$\./.test(content)) {
      return (content.match(/[A-Za-z_][A-Za-z0-9_-]*/g) || [])
        .some((id) => dbIsSensitiveLabel(id));
    }
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(content)) return false;
    if (!dbIsSensitiveLabel(content)) return false;
    return (before === "" || /(?:->>|->|#>>|#>|@>|<@|\[|\(|,)$/.test(before))
      && /^\s*(?:=>|:|=|\]|,)/.test(after)
      || /^\s*(?:=>|:|=)/.test(after);
  }
  const dbMaskLiteral = (value) => {
    const t = String(value).trim();
    // Concat chain / prefixed / q-quoted / dollar-quoted literal:
    // every quoted part masks, the shape (prefix, ||) keeps.
    const lits = dbFindLiterals(t);
    if (lits.length) {
      let out = "", last = 0;
      for (const lit of lits) {
        out += t.slice(last, lit.start) + dbMaskLiteralText(lit);
        last = lit.end;
      }
      return out + t.slice(last);
    }
    return "[masked]";
  };
  const dbExprSensitive = (expr) =>
    (String(expr).match(/[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)?/g) || [])
      .some((id) => dbIsSensitiveLabel(id));
  function dbSplitTopLevel(s) {
    const parts = []; let cur = "", depth = 0, quote = "";
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        cur += ch;
        if (ch === quote) { if (s[i + 1] === quote) { cur += s[++i]; } else quote = ""; }
      } else if (ch === "'" || ch === '"') { quote = ch; cur += ch; }
      else if (ch === "(") { depth++; cur += ch; }
      else if (ch === ")") { depth--; cur += ch; }
      else if (ch === "," && depth === 0) { parts.push(cur); cur = ""; }
      else cur += ch;
    }
    parts.push(cur);
    return parts;
  }
  // Balanced-paren span starting at text[pos] === "(", literal-aware.
  function dbParenSpan(text, pos) {
    const lits = dbFindLiterals(text.slice(pos));
    let depth = 0, li = 0;
    for (let i = pos; i < text.length; i++) {
      while (li < lits.length && pos + lits[li].end <= i) li++;
      if (li < lits.length && i >= pos + lits[li].start && i < pos + lits[li].end) {
        i = pos + lits[li].end - 1; continue;
      }
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && --depth === 0) return i + 1;
    }
    return -1;
  }
  // Row constructor (pass 4): (password, note) = ('…', 'hello')
  // masks by position like INSERT..VALUES, both directions and
  // IN tuple lists; a benign row keeps exactly.
  function dbScrubRowConstructors(text) {
    const labelList = String.raw`[A-Za-z_][\w.-]*(?:\s*,\s*[A-Za-z_][\w.-]*)+`;
    const maskTuple = (tuple, cols) => {
      const vals = dbSplitTopLevel(tuple.slice(1, -1));
      if (vals.length !== cols.length) {
        return cols.some((c) => dbIsSensitiveLabel(c)) ? dbMaskLiteral(tuple) : tuple;
      }
      return "(" + vals.map((val, i) =>
        dbIsSensitiveLabel(cols[i]) ? dbMaskLiteral(val.trim()) : val.trim()).join(", ") + ")";
    };
    const re = new RegExp(
      String.raw`\(\s*(${labelList})\s*\)(\s*(?:(?:NOT\s+)?IN|=|<>|!=)\s*)`, "gi");
    let out = "", last = 0, m;
    while ((m = re.exec(text)) !== null) {
      const cols = m[1].split(",").map((c) => c.trim());
      const pos = m.index + m[0].length;
      if (!cols.some((c) => dbIsSensitiveLabel(c)) || text[pos] !== "(") continue;
      const end = dbParenSpan(text, pos);
      if (end < 0) continue;
      const isIn = /IN/i.test(m[2]);
      const inner = text.slice(pos + 1, end - 1).trim();
      let replacement;
      if (isIn && inner.startsWith("(")) {
        const tuples = dbSplitTopLevel(inner).map((t) => maskTuple(t.trim(), cols));
        replacement = `(${cols.join(", ")})${m[2]}(${tuples.join(", ")})`;
      } else if (isIn) {
        replacement = `(${cols.join(", ")})${m[2]}${maskTuple(text.slice(pos, end), cols)}`;
      } else {
        replacement = `(${cols.join(", ")})${m[2]}${maskTuple(text.slice(pos, end), cols)}`;
      }
      out += text.slice(last, m.index) + replacement;
      last = end;
      re.lastIndex = end;
    }
    out += text.slice(last);
    // Reversed row: ('…', 'hello') = (password, note).
    out = out.replace(
      new RegExp(String.raw`(\((?:[^()]|\([^()]*\))*\))(\s*(?:=|<>|!=)\s*)\(\s*(${labelList})\s*\)`, "gi"),
      (mm, tuple, op, colsRaw) => {
        const cols = colsRaw.split(",").map((c) => c.trim());
        if (!cols.some((c) => dbIsSensitiveLabel(c))) return mm;
        return `${maskTuple(tuple, cols)}${op}(${cols.join(", ")})`;
      });
    return out;
  }
  // Function-argument literals (pass 4): a call whose arguments
  // name a sensitive label — CHARINDEX(password, '…'),
  // REGEXP_LIKE(password, '…'), NULLIF(password, '…'),
  // check_login(password => '…'), Setenv("PASSWORD", "…"), and a
  // sensitive-named call itself (db.auth("bob", "…")) — masks
  // every literal argument; the key-name literal itself keeps and
  // a benign call (COALESCE(note, 'fallback')) keeps exactly.
  function dbScrubFunctionArgs(text) {
    let out = "", i = 0;
    const re = /([A-Za-z_][A-Za-z0-9_]*)\s*\(/g;
    const SQL_WORDS = new Set(["where", "and", "or", "on", "when", "case",
      "select", "from", "join", "values", "in", "between", "like", "ilike",
      "regexp", "rlike", "glob", "not", "is", "as", "set", "update",
      "delete", "insert", "into", "group", "order", "having", "limit",
      "union", "all", "any", "some", "exists"]);
    let m;
    while ((m = re.exec(text)) !== null) {
      const open = m.index + m[0].length - 1;
      const end = dbParenSpan(text, open);
      if (end < 0) break;
      const argsRaw = text.slice(open + 1, end - 1);
      const args = dbScrubFunctionArgs(argsRaw);
      const lits = dbFindLiterals(args);
      let stripped = args;
      for (const lit of [...lits].reverse()) {
        stripped = stripped.slice(0, lit.start) + " ".repeat(lit.end - lit.start) + stripped.slice(lit.end);
      }
      const sensitive = !SQL_WORDS.has(m[1].toLowerCase())
        && (dbIsSensitiveLabel(m[1]) || dbExprSensitive(stripped)
          || lits.some((lit) => dbLiteralIsSensitiveKey(args, lit)));
      let maskedArgs = args;
      if (sensitive && lits.length) {
        maskedArgs = ""; let last = 0;
        for (const lit of lits) {
          maskedArgs += args.slice(last, lit.start)
            + (dbLiteralIsSensitiveKey(args, lit) ? lit.text : dbMaskLiteralText(lit));
          last = lit.end;
        }
        maskedArgs += args.slice(last);
      }
      out += text.slice(i, open + 1) + maskedArgs + ")";
      i = end;
      re.lastIndex = end;
    }
    return out + text.slice(i);
  }
  // Expression-segment literal masking (pass 4, structural): a
  // sensitive label anywhere in a comparison expression masks
  // every literal in that expression — RLIKE / SOUNDS LIKE /
  // REGEXP BINARY / CASE / parenthesised, adjacent and +-concat
  // literals / BETWEEN SYMMETRIC / q-quote / => / := / subquery /
  // quoted COLLATE / ^@ / OPERATOR(…) / JSON #>> alike, with no
  // per-operator enumeration. Segments split on AND/OR/comma/
  // semicolon and clause keywords (the BETWEEN…AND pair is one
  // expression), so a benign sibling (note = 'hello' AND
  // password = '…', CASE status WHEN 'open') keeps exactly.
  function dbScrubExpressionLiterals(text) {
    const lits = dbFindLiterals(text);
    if (!lits.length) return text;
    const inLit = (i) => lits.some((l) => i >= l.start && i < l.end);
    const bounds = [];
    const kw = /^(AND|OR|WHERE|FROM|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|UNION|JOIN|ON|VALUES|SET)\b/i;
    for (let i = 0; i < text.length; i++) {
      if (inLit(i)) continue;
      const ch = text[i];
      if (ch === ";" || ch === ",") { bounds.push({ start: i, end: i + 1 }); continue; }
      if (ch === "&" && /^[A-Za-z][\w-]*=/.test(text.slice(i + 1))) {
        bounds.push({ start: i, end: i + 1 }); continue;
      }
      if (/[A-Za-z]/.test(ch) && (i === 0 || !/[\w]/.test(text[i - 1]))) {
        const m = text.slice(i).match(kw);
        if (m) {
          if (/^AND$/i.test(m[1])) {
            const prevEnd = bounds.length ? bounds[bounds.length - 1].end : 0;
            const seg = text.slice(prevEnd, i);
            // BETWEEN lo AND hi is one expression: its AND (the
            // first after BETWEEN) is not a segment boundary.
            if (/\bBETWEEN\b/i.test(seg) && !/\bAND\b/i.test(seg.replace(/\bBETWEEN\b[\s\S]*?(?=\bAND\b|$)/i, ""))) {
              i += m[0].length - 1; continue;
            }
            if (/\bBETWEEN\b/i.test(seg)
              && (seg.match(/\bAND\b/gi) || []).length === 0) {
              i += m[0].length - 1; continue;
            }
          }
          bounds.push({ start: i, end: i + m[0].length });
          i += m[0].length - 1;
        }
      }
    }
    let out = "", last = 0;
    for (const lit of lits) {
      let segStart = 0, segEnd = text.length;
      for (const b of bounds) {
        if (b.end <= lit.start) segStart = Math.max(segStart, b.end);
        if (b.start >= lit.end) { segEnd = Math.min(segEnd, b.start); break; }
      }
      const seg = text.slice(segStart, segEnd);
      const segLits = dbFindLiterals(seg);
      let stripped = seg;
      for (const sl of [...segLits].reverse()) {
        stripped = stripped.slice(0, sl.start) + " ".repeat(sl.end - sl.start) + stripped.slice(sl.end);
      }
      const sensitive = dbExprSensitive(stripped)
        || segLits.some((sl) => segStart + sl.start !== lit.start
          && dbLiteralIsSensitiveKey(seg, sl));
      out += text.slice(last, lit.start)
        + (sensitive && !dbLiteralIsSensitiveKey(text, lit)
          ? dbMaskLiteralText(lit) : lit.text);
      last = lit.end;
    }
    return out + text.slice(last);
  }
  // INSERT/REPLACE with a column list: values mask by position, so
  // only the sensitive columns' literals go, benign ones keep.
  function dbScrubInsertValues(text) {
    const re = /\b(?:INSERT|REPLACE)\s+(?:INTO\s+)?[^\s(]+\s*\(([^)]*)\)\s*VALUES\s*/gi;
    let out = "", last = 0, m;
    while ((m = re.exec(text)) !== null) {
      const cols = m[1].split(",").map((c) => c.trim().replace(/^["'`[]|["'`\]]$/g, ""));
      let pos = re.lastIndex, tuples = [];
      for (;;) {
        while (pos < text.length && /\s/.test(text[pos])) pos++;
        if (text[pos] !== "(") break;
        let depth = 0, quote = "", end = pos;
        for (; end < text.length; end++) {
          const ch = text[end];
          if (quote) { if (ch === quote) { if (text[end + 1] === quote) end++; else quote = ""; } }
          else if (ch === "'" || ch === '"') quote = ch;
          else if (ch === "(") depth++;
          else if (ch === ")" && --depth === 0) break;
        }
        if (end >= text.length) { tuples = null; break; }
        const vals = dbSplitTopLevel(text.slice(pos + 1, end));
        tuples.push("(" + vals.map((val, i) =>
          dbIsSensitiveLabel(cols[i]) ? dbMaskLiteral(val) : dbScrubText(val.trim())).join(", ") + ")");
        pos = end + 1;
        let look = pos;
        while (look < text.length && /\s/.test(text[look])) look++;
        if (text[look] === ",") {
          let after = look + 1;
          while (after < text.length && /\s/.test(text[after])) after++;
          if (text[after] === "(") { pos = after; continue; }
        }
        break;
      }
      if (!tuples || tuples.length === 0) continue;
      out += text.slice(last, m.index) + m[0] + tuples.join(", ");
      last = pos; re.lastIndex = pos;
    }
    return last === 0 ? text : out + text.slice(last);
  }
  // COPY t(cols) FROM stdin; rows mask by column position, like
  // INSERT..VALUES, until the \. terminator or a blank line.
  function dbScrubCopyStdin(text) {
    return text.replace(
      /\bCOPY\s+[^\s(]+\s*\(([^)]*)\)\s+FROM\s+stdin\s*;?\n([\s\S]*?)(?=\n\\\.|\n\s*\n|$)/gi,
      (m, colList, rows) => {
        const cols = colList.split(",").map((c) => c.trim().replace(/^["'`[]|["'`\]]$/g, ""));
        if (!cols.some((c) => dbIsSensitiveLabel(c))) return m;
        const head = m.slice(0, m.length - rows.length);
        const masked = rows.split("\n").map((row) => {
          if (!row.trim()) return row;
          const delim = row.includes("\t") ? "\t" : ",";
          const cells = row.split(delim);
          return cells.map((cell, i) =>
            dbIsSensitiveLabel(cols[i]) ? dbMaskLiteral(cell) : cell).join(delim);
        }).join("\n");
        return head + masked;
      });
  }
  // Delimited rows under a header line: cells in sensitive-named
  // columns mask, the header and benign columns keep. The header
  // must be all label-shaped cells (no SQL keywords) and the rows
  // must match its cell count, so prose/SQL is not mangled.
  function dbScrubDelimitedRows(text) {
    if (!text.includes("\n")) return text;
    const lines = text.split("\n");
    const splitCells = (line, delim) => {
      if (delim === "|") {
        const cells = line.trim().replace(/^\||\|$/g, "").split("|");
        return cells;
      }
      const cells = []; let cur = "", inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') { cur += '""'; i++; }
          else { inQ = !inQ; cur += ch; }
        } else if (ch === delim && !inQ) { cells.push(cur); cur = ""; }
        else cur += ch;
      }
      cells.push(cur);
      return cells;
    };
    const clean = (c) => c.trim().replace(/\r$/, "").replace(/^"|"$/g, "").trim();
    const SQL_WORDS = new Set(["select", "from", "where", "insert", "update", "delete", "values", "group", "order", "join", "on", "and", "or", "into", "set"]);
    for (let i = 0; i < lines.length - 1; i++) {
      const line = lines[i].replace(/\r$/, "");
      const delim = line.trim().startsWith("|") ? "|"
        : [",", "\t", ";"].find((d) => line.includes(d));
      if (!delim) {
        // Single-column CSV: a lone sensitive header line, every
        // following row line masks until a blank line. A lone
        // benign header (note\nhello) keeps exactly.
        const head = clean(line);
        if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(head) && dbIsSensitiveLabel(head)) {
          let j = i + 1;
          for (; j < lines.length; j++) {
            if (!lines[j].trim()) break;
            lines[j] = dbMaskLiteral(lines[j].trim());
          }
          if (j > i + 1) i = j - 1;
        }
        continue;
      }
      const header = splitCells(line, delim).map(clean);
      if (header.length < 2) continue;
      if (!header.every((c) => /^[A-Za-z_][A-Za-z0-9_-]*(?: [A-Za-z_][A-Za-z0-9_-]*)?$/.test(c)
        && !SQL_WORDS.has(c.split(" ")[0].toLowerCase()))) continue;
      const sensitiveIdx = header.map((c, j) => (dbIsSensitiveLabel(c) ? j : -1)).filter((j) => j >= 0);
      if (sensitiveIdx.length === 0) continue;
      let j = i + 1, maskedAny = false;
      for (; j < lines.length; j++) {
        const rowLine = lines[j].replace(/\r$/, "");
        if (!rowLine.trim()) break;
        const cells = splitCells(rowLine, delim);
        if (cells.length !== header.length) break;
        if (cells.every((c) => /^:?-+:?$/.test(c.trim()))) continue; // markdown separator
        for (const idx of sensitiveIdx) {
          const cell = cells[idx];
          const lead = cell.match(/^\s*/)[0], trail = cell.match(/\s*$/)[0];
          cells[idx] = lead + dbMaskLiteral(cell) + trail;
        }
        lines[j] = delim === "|" ? "|" + cells.join("|") + "|" : cells.join(delim);
        maskedAny = true;
      }
      if (maskedAny) i = j - 1;
    }
    return lines.join("\n");
  }
  function dbScrubText(v) {
    // Syntax normalization first (pass 3): zero-width characters
    // inside a label and fullwidth ASCII (password＝X) are not a
    // disguise; both fold before any grammar pass runs.
    let out = String(v == null ? "" : v)
      .replace(/[\u200B-\u200D\uFEFF]/g, "")
      .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
      .replace(/-----BEGIN (?:[A-Z ]*PRIVATE KEY(?: BLOCK)?|OpenVPN Static key V1)-----[\s\S]*?(?:-----END (?:[A-Z ]*PRIVATE KEY(?: BLOCK)?|OpenVPN Static key V1)-----|$)/g, "[masked]")
      // URL userinfo (pass 4 widened): scheme password may carry
      // an unencoded @ or / (greedy to the last @ before the host),
      // empty user included (redis://:pw@host); percent-encoded
      // colon userinfo (bob%3Apw@host); token-only authority
      // (https://TOKEN@host, length + digit/symbol floor so a
      // plain username keeps); protocol-relative / no-scheme
      // userinfo with single-label, IP, underscore, dotted,
      // localhost, tcp(…) or IPv6 hosts (bob:pw@db/app,
      // bob:pw@10.0.0.5/app, bob:pw@db_host.example/app). Pass 5
      // widens the same rule: unicode and trailing-dot hosts,
      // triple-slash authority, email-as-user
      // (ada@example.com:pw@host), sub-delim passwords carrying
      // !$&'()*+,;=, and a shorter token-only floor (nats://
      // token@host) that still needs a digit+letter mix. Pass 6
      // widens the slash run (quad/single-slash authority);
      // pass 7 widens the no-scheme slash run too
      // (///bob:pw@host); ;jsessionid=/;sid= ride the
      // sensitive-param pass below. Plain
      // email, mailto:/tel: addresses and plain hosts keep.
      .replace(/([a-z][a-z0-9+.-]*:\/{1,4}[^\s/:@][^\s/]*?)%3a([^\s"<>]+)@([A-Za-z0-9_\-\u0080-\uFFFF]+(?:\.[A-Za-z0-9_\-\u0080-\uFFFF]+)*\.?(?::\d+)?)(?=[/?#\s'"<>)\]},;]|$)/gi,
        "$1%3A[masked]@$3")
      .replace(/([a-z][a-z0-9+.-]*:\/{1,4}[^\s/]*?:)([^\s"<>]+)@([A-Za-z0-9_\-\u0080-\uFFFF]+(?:\.[A-Za-z0-9_\-\u0080-\uFFFF]+)*\.?(?::\d+)?|\[[^\]]+\](?::\d+)?)(?=[/?#\s'"<>)\]},;]|$)/gi,
        "$1[masked]@$3")
      .replace(/([a-z][a-z0-9+.-]*:\/{1,4})([A-Za-z0-9._~%+-]{8,})@([A-Za-z0-9_\-\u0080-\uFFFF]+(?:\.[A-Za-z0-9_\-\u0080-\uFFFF]+)*\.?(?::\d+)?)(?=[/?#\s'"<>)\]},;]|$)/gi,
        (m, scheme, token, host) => (/[0-9]/.test(token) && /[A-Za-z]/.test(token))
          || (token.length >= 16 && /[-_.~%]/.test(token))
          ? `${scheme}[masked]@${host}` : m)
      .replace(/(^|[^\w@.\/-])(\/{1,4})?(?!(?:mailto|tel|sms|callto|skype):)((?:[A-Za-z_][\w.+-]*@[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)|[A-Za-z_][\w.+-]*)(?::|%3a)(?![/\s])([^\s"<>]+)@(tcp\([^)]*\)|\[[^\]]+\](?::\d+)?|[A-Za-z0-9_\-\u0080-\uFFFF]+(?:\.[A-Za-z0-9_\-\u0080-\uFFFF]+)*\.?(?::\d+)?)(?=[/?#\s'"<>)\]},;]|$)/gi,
        "$1$2$3:[masked]@$5")
      // CVS pserver authority (:pserver:bob:pw@host:/repo) and
      // HTTP Digest response="…" (pass 8): the password/response
      // half masks, plain :ext: / email / host text keeps.
      .replace(/(:pserver:[^:\s/@]+:)([^\s/@]+)@/gi, "$1[masked]@")
      .replace(/\bDigest\b[^\n]*/g, (seg) => seg.replace(
        /(\bresponse\s*=\s*)("[^"]*"|'[^']*'|[^\s,;]+)/gi,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`))
      .replace(new RegExp(DB_SECRET_VALUE.source, "g"), "[masked]")
      .replace(/\bBearer\s+[A-Za-z0-9._-]{8,}/g, "Bearer [masked]")
      .replace(/\bBasic\s+[A-Za-z0-9+/=]{8,}/g, "Basic [masked]");
    // Syntax positions (pass 5) through the shared classifier:
    // MySQL GRANT/CREATE/ALTER … IDENTIFIED BY / MariaDB
    // IDENTIFIED VIA plugin USING literal; .pgpass
    // host:port:db:user:pw line; JSON pair array ["password","…"];
    // XML <property name="password" value="…"/> (a name/key attr
    // naming a sensitive label masks the value attr); signed-URL
    // query params (X-Amz-Signature=, Azure SAS sig=, and any
    // sensitive-named param) while benign params keep.
    out = out.replace(/\b(IDENTIFIED\s+(?:WITH\s+[A-Za-z_][\w-]*\s+(?:BY|AS)|VIA\s+[A-Za-z_][\w-]*\s+(?:USING|AS|BY)|BY)\s+(?:VALUES\s+|PASSWORD\s*)?)('(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*"|\([^)]*\)|[^\s,;\)]+)/gi,
      // Oracle IDENTIFIED BY VALUES 'hash' masks the hash literal;
      // IDENTIFIED BY RANDOM PASSWORD names no secret and keeps.
      (m, head, value) => /^RANDOM$/i.test(value) ? m
        : `${head}${dbMaskLiteral(value)}`);
    // DDL/syntax positions (pass 7): Redis ACL SETUSER and
    // redis.conf user lines carry the password as >pw (add) /
    // <pw (remove) / #hash; Db2 CONNECT … USER … USING literal;
    // pulumi config set --secret <name> <value> (the boolean
    // --secret flag must not swallow the name and file the value
    // clear). Benign ACL patterns/commands, a bare CONNECT TO,
    // and the pulumi key name keep.
    const redisAcl = (seg) => seg
      .replace(/(\s[><])([^\s]+)/g, "$1[masked]")
      .replace(/(\s#)([^\s]+)/g, "$1[masked]");
    out = out.replace(/\bACL\s+SETUSER\b[^\n;]*/gi, redisAcl);
    out = out.replace(/^[ \t]*user[ \t]+\S+[ \t]+(?:on|off|reset|nopass|allchannels|allkeys|allcommands)\b[^\n]*/gim,
      redisAcl);
    out = out.replace(/\b(CONNECT\s+TO\s+\S+\s+USER\s+\S+\s+USING\s+)('(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*"|[^\s;]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bpulumi\s+config\s+set\b[^\n;]*/gi, (seg) => seg
      .replace(/(--secret\s+)([A-Za-z][\w.-]*\s+)('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, flag, name, value) => `${flag}${name}${dbMaskLiteral(value)}`)
      .replace(/(\s(?!(?:pulumi|config|set)\b)[A-Za-z][\w.-]*)(\s+--secret\s+)('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, name, flag, value) => `${name}${flag}${dbMaskLiteral(value)}`));
    // DDL positions (pass 8): Derby SYSCS_SET_DATABASE_PROPERTY
    // with a derby.user.* / password property masks its value
    // literal (benign properties keep); sentinel auth-pass
    // <master> <password> masks the password.
    out = out.replace(/\b(SYSCS_SET_DATABASE_PROPERTY\s*\(\s*)('(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*")(\s*,\s*)('(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*")/gi,
      (m, head, prop, sep, value) => /(?:^|\.)user\.|password|passwd|credential/i
        .test(prop.slice(1, -1))
        ? `${head}${prop}${sep}${dbMaskLiteral(value)}` : m);
    out = out.replace(/\b(sentinel\s+auth-pass\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    // DDL/account-admin positions (pass 9), each scoped to its
    // tool segment: ZooKeeper addauth <scheme> user:pw,
    // rabbitmqctl add_user/change_password <user> <password>
    // positional, mosquitto_passwd -b <file> <user> <password>,
    // etcdctl user add user:pw, mc admin user add <alias> <user>
    // <secret> / mc alias set <alias> <url> <access> <secret>
    // positional, sentinel set <master> auth-pass <password>.
    // Benign list/query forms in the same segments keep.
    out = out.replace(/\b(addauth\s+\S+\s+[^\s:]+:)([^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(rabbitmqctl\s+(?:add_user|change_password|set_password|authenticate_user)\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bmosquitto_passwd\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      if (!toks.some((t) => /^-[A-Za-z]*b/.test(t))) return seg;
      const posIdx = [];
      toks.forEach((t, i) => { if (i > 0 && !t.startsWith("-")) posIdx.push(i); });
      const maskAt = posIdx[2];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\b(etcdctl\s+user\s+(?:add|change-password)\s+[^\s:]+:)([^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bmc\s+(?:admin\s+user\s+add|alias\s+set)\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const verbAt = toks.findIndex((t) => t === "add" || t === "set");
      const posIdx = [];
      for (let i = verbAt + 1; i < toks.length; i++) {
        if (toks[i].startsWith("-")) { i++; continue; }
        posIdx.push(i);
      }
      const maskAt = posIdx[toks[1] === "admin" ? 2 : 3];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\b(sentinel\s+set\s+\S+\s+(?:auth-pass|sentinel-pass)\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    // DDL/account-admin positions (pass 11): etcdctl user
    // passwd <user> <password> positional (the user:pw add form
    // rides above), rabbitmqctl set_password positional (rides
    // the pass-9 verb list), mosquitto_ctrl dynsec -p.
    out = out.replace(/\b(etcdctl\s+user\s+passwd\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bmosquitto_ctrl\b[^\n;]*/gi,
      (seg) => seg.replace(/(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    // DDL/account-admin + syntax positions (pass 12), each scoped
    // to its tool segment: boundary accounts set-password /
    // authenticate -password and isql -password (single-dash long
    // flag), vault operator unseal <key> positional (-check
    // keeps), solr auth -credentials user:password, rqlite -auth
    // user:password, arangodb users.save(user, password) second
    // argument, swift -K, ybsql -W. Benign list/check forms in
    // the same segments keep; accumulo/gsql/nebula-console/
    // sqlline/securityadmin -p ride the tool lists below.
    out = out.replace(/\b(?:boundary|isql|wsadmin(?:\.sh)?|v2ray|xray)\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-password)(\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bvault\s+operator\s+unseal\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      for (let i = 3; i < toks.length; i++) {
        if (toks[i].startsWith("-")) continue;
        toks[i] = "[masked]";
        return toks.join(" ");
      }
      return seg;
    });
    out = out.replace(/\bsolr\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-credentials\s+[^\s':]+):([^\s'"]+)/g, "$1:[masked]"));
    out = out.replace(/\brqlite\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-auth\s+[^\s':]+):([^\s'"]+)/g, "$1:[masked]"));
    out = out.replace(/(\busers['"]?\s*\)?\s*\.(?:save|update)\s*\(\s*(?:'[^']*'|"[^"]*")\s*,\s*)('[^']*'|"[^"]*")/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bswift\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-K)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bybsql\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-W)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    // DDL/account-admin + syntax positions (pass 13), each
    // scoped to its tool segment: wrangler secret put /
    // nextcloud occ user:resetpassword / notary heredoc value,
    // pocketbase admin|superuser create|upsert positional,
    // mediawiki createAndPromote positional, dbmcli -u
    // user,password comma pair, exaplus -c user/password@host
    // slash pair, ngrok add-authtoken positional, frpc/frps
    // -t, iodine/iodined -P, ss-local/server/redir -k, conan
    // user -p, wildfly add-user -p, zerotier-cli -T, rclone
    // obscure positional, bw unlock positional (the --raw
    // boolean must not file the password clear). Benign
    // list/check/help forms in the same segments keep;
    // hdbsql/memsql/rabbitmqadmin -p ride the tool list below.
    out = out.replace(/\b(?:wrangler\s+secret\s+put|occ\s+user:resetpassword|notary)\b[^\n;]*/gi,
      (seg) => seg.replace(/(<<<+\s*)('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`));
    out = out.replace(/\b(pocketbase\s+(?:admin|superuser)\s+(?:create|upsert)\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(createAndPromote(?:\.php)?\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bdbmcli\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-u\s*[^\s',]+),([^\s'"]+)/g, "$1,[masked]"));
    out = out.replace(/\bexaplus\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-c\s*[^\s/'"]+)\/([^\s@'"]+)(@[^\s'"]+)?/g,
      (m, head, value, at) => `${head}/[masked]${at || ""}`));
    out = out.replace(/\b(ngrok\s+(?:config\s+)?(?:add-authtoken|authtoken)\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    const short13 = (toolRe, flagRe) => {
      out = out.replace(toolRe, (seg) => seg.replace(flagRe,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    };
    short13(/\b(?:frpc|frps)\b[^\n;]*/gi,
      /(\s-t)(\s+|=)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short13(/\biodine(?:d)?\b[^\n;]*/gi,
      /(\s-P)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short13(/\bss-(?:local|server|redir)\b[^\n;]*/gi,
      /(\s-k)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short13(/\bconan\s+user\b[^\n;]*/gi,
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short13(/\badd-user(?:\.sh|\.bat)?\b[^\n;]*/gi,
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short13(/\bzerotier-cli\b[^\n;]*/gi,
      /(\s-T)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    out = out.replace(/\brclone\s+obscure\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      for (let i = 2; i < toks.length; i++) {
        if (toks[i].startsWith("-")) continue;
        toks[i] = "[masked]";
        return toks.join(" ");
      }
      return seg;
    });
    out = out.replace(/\bbw\s+unlock\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const valueFlags = new Set(["--passwordenv", "--passwordfile",
        "--session", "--organizationid"]);
      for (let i = 2; i < toks.length; i++) {
        const t = toks[i];
        if (t.startsWith("-")) { if (!t.includes("=") && valueFlags.has(t)) i++; continue; }
        toks[i] = "[masked]";
        return toks.join(" ");
      }
      return seg;
    });
    // DDL/account-admin + syntax positions (pass 14), each
    // scoped to its tool segment: ejabberdctl register
    // <user> <host> <password> positional, prosodyctl
    // adduser/register, ftpasswd, pure-pw useradd/passwd,
    // ocpasswd, duplicacy init and signify heredoc values
    // (the $'...' form included), discourse rake admin:create
    // heredoc, neo4j-admin set-initial-password positional,
    // ghost config <sensitive dotted key> <value> positional
    // through the shared classifier, b2 authorize-account
    // <account-id> <key> positional, zrok enable <token>
    // positional, pinggy token-as-username authority, gost
    // empty-host URL auth. Benign list/help/host forms in the
    // same segments keep; synapse -p, microsocks -P, influx
    // user create -p, gsec -pw, vsql -w, xl2tpd -s,
    // transcrypt -p and v2ray -password ride below.
    const heredoc14 = (seg) => seg.replace(
      /(<<<+\s*)(\$?'[^']*'|"[^"]*"|[^\s'"]+)/g,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(?:prosodyctl\s+(?:adduser|register)|ftpasswd|pure-pw\s+(?:useradd|passwd|usermod)|ocpasswd|duplicacy\s+init|signify|rake\s+admin:create)\b[^\n;]*/gi,
      heredoc14);
    out = out.replace(/\b(ejabberdctl\s+register\s+\S+\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(neo4j-admin\s+(?:dbms\s+)?set-initial-password\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bghost\s+config\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 2; i < toks.length; i++) {
        if (toks[i] === "set" || toks[i] === "get") continue;
        if (toks[i].startsWith("-")) { if (!toks[i].includes("=")) i++; continue; }
        posIdx.push(i);
      }
      if (posIdx.length < 2) return seg;
      const key = toks[posIdx[0]].replace(/^["']|["']$/g, "");
      const sensitiveKey = key.split(/[./_-]+/).filter(Boolean)
        .some((part) => dbIsSensitiveLabel(part)) || dbIsSensitiveLabel(key);
      if (!sensitiveKey) return seg;
      return toks.map((t, i) => (i === posIdx[1] ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\b(b2\s+authorize-account\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(zrok\s+enable\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/([^\s@'"]+)(@[A-Za-z0-9.-]*pinggy\.io\b)/gi,
      "[masked]$2");
    out = out.replace(/([a-z][a-z0-9+.-]*:\/{1,4}[^\s/:@][^\s/]*?:)([^\s"<>@]+)@(?=[:/?#\s'"<>)}\],;]|$)/gi,
      "$1[masked]@");
    // DDL/account-admin + syntax positions (pass 15), each
    // scoped to its tool segment: newusers / znc --makepass /
    // quasselcore --add-user / thelounge add / vmq-passwd /
    // logstash-keystore add heredoc values, emqx ctl admins
    // add <user> <password> <role>, nexus-admin change-password
    // / kamctl add / opensipsctl add <user> <password>,
    // misp-console authkey create <user> <key>, microk8s join
    // <host>/<token>, jenkins createAccount(user, password)
    // second argument, ot-ctl dataset networkkey/pskc value.
    // Benign help/status/show forms in the same segments keep;
    // dovecot pw -p, murmurd -supw, fs_cli -p and wazuh-authd
    // -P ride below, bbb-conf --setsecret / otbr-agent --pskc /
    // fly --local-user user:password ride the classifier and
    // the long-flag pass (--token-env NAME keeps there).
    out = out.replace(/\b(?:newusers|znc\s+--makepass|quasselcore\s+--add-user(?:=\S+)?|thelounge\s+add|vmq-passwd|logstash-keystore\s+add)\b[^\n;]*/gi,
      heredoc14);
    out = out.replace(/\b(emqx\s+ctl\s+admins\s+add\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b((?:nexus-admin\s+change-password|kamctl\s+add|opensipsctl\s+add|misp-console\s+authkey\s+create)\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(microk8s\s+join\s+\S+?\/)([^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(createAccount\s*\(\s*(?:'[^']*'|"[^"]*")\s*,\s*)('[^']*'|"[^"]*"|[^\s,)]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(ot-ctl\s+dataset\s+(?:networkkey|pskc)\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    const short15 = (toolRe, flagRe) => {
      out = out.replace(toolRe, (seg) => seg.replace(flagRe,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    };
    short15(/\bdovecot\s+pw\b[^\n;]*/gi,
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short15(/\bmurmurd\b[^\n;]*/gi,
      /(\s-supw)(\s+)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short15(/\bfs_cli\b[^\n;]*/gi,
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    short15(/\bwazuh-authd\b[^\n;]*/gi,
      /(\s-P)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    // DDL/account-admin + syntax positions (pass 16), each
    // scoped to its tool segment: realm join / adcli join /
    // asadmin change-admin-password / etcdctl user add /
    // terraform login / seafile-admin reset-password heredoc
    // values, htdigest -b <file> <realm> <user> <password> and
    // samba-tool user create / filebrowser users add <user>
    // <password> positional, wlst connect(user, password, url)
    // second argument, gluster volume set <vol> <sensitive
    // dotted key> <value> and occ config:*:set <sensitive key>
    // --value=<value> through the shared classifier, fhem attr
    // <device> <sensitive label> <value>, squeezelite -W.
    // Benign help/list/allow/theme forms in the same segments
    // keep; groupadd -p rides the tool list below, domoticz
    // -wwwpasswd / seaweedfs -secret_key ride the single-dash
    // long-flag pass, olcRootPW rides the classifier.
    out = out.replace(/\b(?:realm\s+join|adcli\s+join|asadmin\s+change-admin-password|etcdctl\s+user\s+add|terraform\s+login|seafile-admin\s+reset-password)\b[^\n;]*/gi,
      heredoc14);
    out = out.replace(/\bhtdigest\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const flags = toks.filter((t) => /^-[A-Za-z]+$/.test(t)).join("");
      if (!flags.includes("b")) return seg;
      const posIdx = [];
      toks.forEach((t, i) => { if (i > 0 && !t.startsWith("-")) posIdx.push(i); });
      const maskAt = posIdx[3];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\b((?:samba-tool\s+user\s+(?:create|setpassword)|filebrowser\s+users\s+(?:add|update))\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bwlst(?:\.sh)?\b[^\n;]*/gi, (seg) => seg.replace(
      /(connect\s*\(\s*(?:'[^']*'|"[^"]*")\s*,\s*)('[^']*'|"[^"]*")/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`));
    out = out.replace(/\bgluster\s+volume\s+set\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 3; i < toks.length; i++) {
        if (toks[i].startsWith("-")) { if (!toks[i].includes("=")) i++; continue; }
        posIdx.push(i);
      }
      if (posIdx.length < 3) return seg;
      const key = toks[posIdx[1]].replace(/^["']|["']$/g, "");
      const sensitiveKey = dbIsSensitiveLabel(key.split(/[./]+/).filter(Boolean).pop());
      if (!sensitiveKey) return seg;
      return toks.map((t, i) => (i === posIdx[2] ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bocc\s+config:[a-z]+:set\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const keyTok = toks.find((t, i) => i > 1 && !t.startsWith("-"));
      if (!keyTok) return seg;
      const key = keyTok.replace(/^["']|["']$/g, "");
      const sensitiveKey = dbIsSensitiveLabel(key.split(/[./]+/).filter(Boolean).pop());
      if (!sensitiveKey) return seg;
      return seg.replace(/(--value)(\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`);
    });
    out = out.replace(/\b(attr\s+\S+\s+)([A-Za-z][A-Za-z0-9_-]*)(\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, label, sep, value) => dbIsSensitiveLabel(label)
        ? `${head}${label}${sep}${dbMaskLiteral(value)}` : m);
    const short16 = (toolRe, flagRe) => {
      out = out.replace(toolRe, (seg) => seg.replace(flagRe,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    };
    short16(/\bsqueezelite\b[^\n;]*/gi,
      /(\s-W)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g);
    // DDL/account-admin + syntax positions (pass 17), each
    // scoped to its tool segment: ipa user-add --password /
    // keepassxc-cli db-create --set-password / pass insert /
    // gcloud secrets create --data-file=- / hcloud context
    // create heredoc values, ipmitool user set password <id>
    // <password> and prosodyctl register <user> <host>
    // <password> positional, racadm set <dotted sensitive key>
    // <value> through the shared classifier, net-snmp-config
    // --create-snmpv3-user -A/-X auth/privacy passwords (the
    // -a SHA algorithm name keeps), wp user create <user>
    // <email> account-create email positional (PII; the
    // --user_pass value rides the classifier). Benign
    // help/list/algorithm forms in the same segments keep.
    out = out.replace(/\b(?:ipa\s+user-add|keepassxc-cli\s+db-create|pass\s+insert|gcloud\s+secrets\s+create|hcloud\s+context\s+create)\b[^\n;]*/gi,
      heredoc14);
    out = out.replace(/\b(ipmitool\s+user\s+set\s+password\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(prosodyctl\s+register\s+\S+\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bracadm\s+set\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 2; i < toks.length; i++) {
        if (toks[i].startsWith("-")) { if (!toks[i].includes("=")) i++; continue; }
        posIdx.push(i);
      }
      if (posIdx.length < 2) return seg;
      const key = toks[posIdx[0]].replace(/^["']|["']$/g, "");
      const sensitiveKey = dbIsSensitiveLabel(key.split(/[./]+/).filter(Boolean).pop());
      if (!sensitiveKey) return seg;
      return toks.map((t, i) => (i === posIdx[1] ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bnet-snmp-config\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-[AX])(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bwp\s+user\s+(?:create|update)\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 3; i < toks.length; i++) {
        if (toks[i].startsWith("-")) { if (!toks[i].includes("=")) i++; continue; }
        posIdx.push(i);
      }
      const maskAt = posIdx[1];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    // DDL/account-admin positions (pass 18), each scoped to its
    // tool segment: ipmicfg -user set password <id> <password>
    // and arcconf setpassword <id> <password> positional, vyos
    // plaintext-password / juniper plain-text-password (heredoc
    // form included) space-label values, cisco/arista username
    // <user> secret [sha512] <value> positional, fortigate set
    // passwd <value>, pfSense changepassword / vercel env add /
    // restic init / borg init / kanidm set-password heredoc
    // values. Benign help/show/list/snapshot forms and a bare
    // username privilege line keep; lightningd --rpcpassword
    // and lnd --adminmacaroonpath ride the classifier.
    out = out.replace(/\b(ipmicfg\s+-?user\s+set\s+password\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(arcconf\s+setpassword\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b((?:plaintext|plain-text|encrypted)-password\s+(?:<<<+\s+)?)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(username\s+\S+\s+(?:secret|password)\s+(?:(?:sha512|sha256|md5|bcrypt|0|5|7|8|9)\s+)?)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(set\s+(?:passwd|password)\s+)(?![=\-])('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(?:pfSsh\.php\s+playback\s+changepassword|vercel\s+env\s+add|restic\b[^\n;]*?\binit|borg\s+init|kanidm\b[^\n;]*?\bset-password)\b[^\n;]*/gi,
      heredoc14);
    // DDL/account-admin positions (pass 19), each scoped to its
    // tool segment: pveum passwd heredoc and az ad user update
    // --password (a secret echoed inside the account token of
    // the same segment masks with it), koyeb secrets create /
    // hostinger vps password set / namecheap ddns set / cloudns
    // api set-password / dynu ddns update / afraid ddns update /
    // zoneedit ddns update / dnsmadeeasy api set-secret /
    // easydns api set-token <id> <value> positional, noip2 -p,
    // freedns dynamic-update bare query key. Benign help/list/
    // show and --from-file token-file forms keep.
    const echoMask19 = (seg, value) => {
      const bare = String(value).replace(/^['"]|['"]$/g, "");
      if (!bare || bare.length < 4) return seg;
      return seg.split(bare).join("[masked]");
    };
    out = out.replace(/\bpveum\s+passwd\b[^\n;]*/gi, (seg) => {
      const m = seg.match(/<<<+\s*('[^']*'|"[^"]*"|[^\s'"]+)/);
      return m ? echoMask19(seg, m[1]) : seg;
    });
    out = out.replace(/\baz\s+ad\s+user\s+(?:update|create)\b[^\n;]*/gi, (seg) => {
      const m = seg.match(/--password(?:\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/i);
      return m ? echoMask19(seg, m[1]) : seg;
    });
    out = out.replace(/\b((?:koyeb\s+secrets\s+create|hostinger\s+vps\s+password\s+set|namecheap\s+ddns\s+set|cloudns\s+api\s+set-password|dynu\s+ddns\s+update|afraid\s+ddns\s+update|zoneedit\s+ddns\s+update|dnsmadeeasy\s+api\s+set-secret|easydns\s+api\s+set-token)\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bnoip2\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/(freedns\.afraid\.org\/dynamic\/update\.php\?)([^\s'"&<>]+)/gi,
      "$1[masked]");
    // DDL/account-admin positions (pass 20), each scoped to its
    // tool segment: synouser --setpasswd / qnap|omv user
    // set-password / xigmanas user password <user> <value>,
    // netcup server / hostwinds|ramnode|racknerd vps password
    // set and interserver|buyvm vps password <vm> <value>,
    // doctl droplet password reset <id> <value>, gandi/porkbun/
    // njalla/desec/dynv6/changeip/dnsexit/sitelutions ddns update
    // and dyndns/dnsomatic update <host> <value> positional,
    // opendns-updater -p, entrydns records/modify bare key.
    // Benign help/list and --from-file token-file forms keep.
    out = out.replace(/\b((?:synouser\s+--setpasswd|(?:qnap|omv)\s+user\s+set-password|xigmanas\s+user\s+password|netcup\s+server\s+password\s+set|doctl\s+compute\s+droplet\s+password\s+reset|(?:hostwinds|ramnode|racknerd)\s+vps\s+password\s+set|(?:interserver|buyvm)\s+vps\s+password|(?:gandi|porkbun|njalla|desec|dynv6|changeip|dnsexit|sitelutions)\s+ddns\s+update|(?:dyndns|dnsomatic)\s+update)\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bopendns-updater\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/(entrydns\.net\/records\/modify\/)([^\s'"&<>]+)/gi,
      "$1[masked]");
    // DDL/account-admin positions (pass 21), each scoped to its
    // tool segment: asustor/terramaster/unraid user set-password
    // and xcp-ng vm / esxi user password set <id> <value>,
    // spdyn/twodns/selfhost/strato/inwx/ydns ddns update and
    // duckdns update <host> <value>, timeweb/beget/firstvds/
    // pqhosting/aeza/hostkey/melbicom/zomro/vdsina/ihc/adminvps/
    // cityhost/contabo vps, vultr instance and ovh/ionos/
    // upcloud/kamatera server password set <vm> <value>
    // positional. Benign help/list and --from-file token-file
    // forms keep.
    out = out.replace(/\b((?:(?:asustor|terramaster|unraid)\s+user\s+set-password|xcp-ng\s+vm\s+password\s+set|esxi\s+user\s+password\s+set|(?:spdyn|twodns|selfhost|strato|inwx|ydns)\s+ddns\s+update|duckdns\s+update|(?:timeweb|beget|firstvds|pqhosting|aeza|hostkey|melbicom|zomro|vdsina|ihc|adminvps|cityhost|contabo)\s+vps\s+password\s+set|vultr\s+instance\s+password\s+set|(?:ovh|ionos|upcloud|kamatera)\s+server\s+password\s+set)\s+\S+\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    // Positional command grammar (pass 22), generic in the
    // leading token — no host/app name list: ANY tool spelling
    // of (user|vps|server|instance|vm|account|droplet|…)
    // password set/reset/change <name> <secret>, the bare
    // password set/reset <name> <secret>, set-password /
    // reset-password / set-secret / set-token <name> <secret>
    // (flag-spelled --set-password included), the noun
    // password <name> <secret> form, and ddns update/set
    // <host> <secret> (any *dns tool update/set likewise)
    // scrub the positional secret in bench/history/board.
    // Help/list/show/status/policy names, flag values
    // (--from-file token files, --help) and database-file
    // names keep.
    const positional22 = (m, head, value) => {
      const name = head.trim().split(/\s+/).pop() || "";
      if (/^(?:help|list|show|status|policy|for|to|by|on|is|the)$/i.test(name)) return m;
      if (/\.(?:kdbx|db|sqlite3?)$/i.test(name)) return m;
      if (/^(?:help|list|show|status)$/i.test(value)) return m;
      // A path value is a file reference, not the secret
      // (docker secret create app /home/bob/secret.txt keeps).
      if (/^['"]?(?:\/|\.\/|\.\.\/|~\/)/.test(value)) return m;
      return `${head}${dbMaskLiteral(value)}`;
    };
    const POS22_VAL = String.raw`('[^']*'|"[^"]*"|(?!-)[^\s'"]+)`;
    const POS22_NAME = String.raw`(?![-\s])\S+\s+`;
    for (const grammar22 of [
      String.raw`\b((?:user|vps|server|instance|vm|account|droplet|host|node|device|admin|superuser|tenant|workspace|project)\s+password\s+(?:set|reset|change)\s+${POS22_NAME})`,
      String.raw`\b(password\s+(?:set|reset|change)\s+${POS22_NAME})`,
      String.raw`\b((?:--)?(?:set-password|setpasswd|set_password|reset-password|change-password|set-secret|set-token)\s+${POS22_NAME})`,
      String.raw`\b((?:user|vps|server|instance|vm|account|droplet)\s+password\s+${POS22_NAME})`,
      String.raw`\b(ddns\s+(?:update|set)\s+${POS22_NAME})`,
      String.raw`\b([A-Za-z][A-Za-z0-9_-]*dns\s+(?:update|set)\s+${POS22_NAME})`,
      String.raw`\b(secrets?\s+create\s+${POS22_NAME})`,
      String.raw`\b((?:user|vps|server|instance|vm|account|droplet)\s+set\s+password\s+${POS22_NAME})`,
    ]) {
      out = out.replace(new RegExp(grammar22 + POS22_VAL, "gi"), positional22);
    }
    // DDL/account-admin + syntax positions (pass 10), each scoped
    // to its tool/statement segment: HANA CREATE/ALTER USER|ROLE
    // ... PASSWORD <bare> (PASSWORD = rides the assignment pass,
    // LOGIN/NOLOGIN keep), dsadd/dsmod -pwd, consul kv put /
    // etcdctl put <secret-path> <value> (a sensitive key-path
    // segment makes the value a credential; config paths keep),
    // bteq .logon host/user,password, vault login <token>
    // positional (flag forms keep), ansible-vault encrypt_string
    // <value>, cf/fly login -p, jenkins-cli -auth user:password,
    // age/rage -p and minisign -S heredoc passphrase.
    out = out.replace(/\b((?:CREATE|ALTER)\s+(?:USER|ROLE)\b[^\n;]*?\bPASSWORD\s+)(?![=])('(?:[^'\\]|''|\\.)*'|"(?:[^"]|"")*"|[^\s,;\)]+)/gi,
      (m, head, value) => /^(?:RANDOM|LOGIN|NOLOGIN|NULL|EXPIRE|EXPIRED|DISABLE|ENABLE|LOCK|UNLOCK|DEFAULT)$/i.test(value) ? m
        : `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(?:dsadd|dsmod)\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-pwd)(\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    const kvPut = (seg, verbAt) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = verbAt + 1; i < toks.length; i++) {
        if (toks[i].startsWith("-")) { if (!toks[i].includes("=")) i++; continue; }
        posIdx.push(i);
      }
      if (posIdx.length < 2) return seg;
      const key = toks[posIdx[0]].replace(/^["']|["']$/g, "");
      const sensitiveKey = key.split(/[\/.\-_]+/).filter(Boolean)
        .some((part) => dbIsSensitiveLabel(part));
      if (!sensitiveKey) return seg;
      return toks.map((t, i) => (i === posIdx[1] ? "[masked]" : t)).join(" ");
    };
    out = out.replace(/\bconsul\s+kv\s+put\b[^\n;]*/gi, (seg) => kvPut(seg, 2));
    out = out.replace(/\betcdctl\b[^\n;]*?\bput\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      return kvPut(seg, toks.indexOf("put"));
    });
    out = out.replace(/\b(bteq\b[^\n;]*?\.logon\s+[^\s,]+,)([^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bvault\s+login\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const valueFlags = new Set(["-method", "-address", "-namespace",
        "-format", "-ca-cert", "-ca-path", "-client-cert", "-client-key",
        "-tls-server-name", "-output-curl-string"]);
      for (let i = 2; i < toks.length; i++) {
        const t = toks[i];
        if (/^-token=/.test(t)) { toks[i] = "-token=[masked]"; return toks.join(" "); }
        if (t === "-token" && toks[i + 1]) { toks[i + 1] = "[masked]"; return toks.join(" "); }
        if (t.startsWith("-")) { if (!t.includes("=") && valueFlags.has(t)) i++; continue; }
        if (/^[A-Za-z][\w-]*=/.test(t)) continue; // username=bob form
        toks[i] = "[masked]";
        return toks.join(" ");
      }
      return seg;
    });
    out = out.replace(/\bansible-vault\s+encrypt_string\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const valueFlags = new Set(["--name", "--vault-id",
        "--encrypt-vault-id", "--output", "--vault-password-file"]);
      for (let i = 2; i < toks.length; i++) {
        const t = toks[i];
        if (t.startsWith("-")) { if (!t.includes("=") && valueFlags.has(t)) i++; continue; }
        toks[i] = "[masked]";
        return toks.join(" ");
      }
      return seg;
    });
    out = out.replace(/\b(?:cf|fly)\b[^\n;]*?\blogin\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-p)(\s*)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bjenkins-cli(?:\.jar)?\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-auth\s+[^\s':]+):([^\s'"]+)/g, "$1:[masked]"));
    out = out.replace(/\b(?:age|rage|minisign)\b[^\n;]*/gi, (seg) =>
      /(?:\s-p\b|--passphrase\b|\s-[SG]\b)/.test(seg)
        ? seg.replace(/(<<<+\s*)('[^']*'|"[^"]*"|[^\s'"]+)/g,
          (m, head, value) => `${head}${dbMaskLiteral(value)}`)
        : seg);
    out = out.replace(/(^|\n)([^\s:\n]+:(?:\d+|\*):[^\s:\n]*:[^\s:\n]+:)([^\s\n]+)/g,
      "$1$2[masked]");
    out = out.replace(/(\[\s*)(["'])([A-Za-z][A-Za-z0-9_.-]*)\2(\s*,\s*)(["'])([^"']*)\5/g,
      (m, open, q1, label, sep, q2, value) => dbIsSensitiveLabel(label)
        ? `${open}${q1}${label}${q1}${sep}${q2}[masked]${q2}` : m);
    out = out.replace(/<([A-Za-z][A-Za-z0-9_.-]*)(\s[^>]*?)?(\/?)>/g,
      (m, label, attrs, slash) => {
        if (!attrs) return m;
        const named = attrs.match(/\b(?:name|key|id|property)\s*=\s*(["'])([^"']*)\1/i);
        if (!named || !dbIsSensitiveLabel(named[2])) return m;
        const maskedAttrs = attrs.replace(/\b(value|content)\s*=\s*(["'])([^"']*)\2/gi,
          (am, name, q) => `${name}=${q}[masked]${q}`);
        return `<${label}${maskedAttrs}${slash}>`;
      });
    // Signature headers (pass 9, widened pass 10): Stripe-
    // Signature t=…,v1=… and X-Hub-Signature-256 sha256=… mask
    // the signature value, the timestamp/host text keeps; a
    // hyphenated signature/hmac header with a bare token value
    // (X-Signature, X-Twilio-Signature, X-Shopify-Hmac-Sha256)
    // masks the whole value. Pass 11: PayPal-Transmission-Sig
    // bare value, HTTP Signature signature="..." pair, and
    // Digest SHA-256= pair ride the same rule. Plain signature
    // prose (Signature:
    // verified by …) and host text are not headers and keep.
    // Pass 12: AWS4-HMAC-SHA256 Authorization carries the
    // signature as a Signature= pair inside the header value;
    // mask that pair, SignedHeaders/host text keeps.
    out = out.replace(/\bAWS4-HMAC-SHA256\b[^\n]*/g, (seg) => seg.replace(
      /(\bSignature=)([^\s,;]+)/gi, "$1[masked]"));
    // Pass 14: PhonePe X-VERIFY header value masks whole; the
    // Doku Signature: HMACSHA256= pair rides the paired-name
    // widening below (plain signature prose still keeps).
    out = out.replace(/(\bX-VERIFY\s*:\s*)([^\s]+)/gi, "$1[masked]");
    // Pass 16: Flutterwave verif-hash and Paytm
    // X-Paytm-Checksum headers ride the same hyphenated
    // signature-header rule (plain checksum prose keeps).
    out = out.replace(/\b((?:[A-Za-z][A-Za-z0-9-]*-)?(?:signature|hmac|sig|digest|checksum|verif-hash)[A-Za-z0-9-]*\s*:\s*)([^\n]+)/gi,
      (m, head, rest) => {
        const paired = rest.replace(
          /\b(v\d+|sha-?\d+|hmac-?sha-?\d+|hmac|sig|signature)=([^\s,;]+)/gi,
          (am, name) => `${name}=[masked]`);
        if (paired !== rest) return `${head}${paired}`;
        const bare = rest.trim();
        if (head.includes("-") && /^[^\s]{8,}$/.test(bare)) {
          return `${head}[masked]`;
        }
        return m;
      });
    // Sensitive query/matrix params: an exact ?code= (OAuth
    // authorization code) or ?ticket= masks like sig/sid, while
    // ?statusCode=200 and plain host text keep.
    out = out.replace(/([?&;])([A-Za-z][A-Za-z0-9_-]*)=([^&\s'"<>;]+)/g,
      (m, sep, param, value) => /^(?:sig|signature|sid|code|ticket|appid|x-amz-[a-z-]+|x-goog-[a-z-]+)$/i.test(param)
        || dbIsSensitiveLabel(param)
        ? `${sep}${param}=[masked]` : m);
    out = dbScrubInsertValues(out);
    out = dbScrubCopyStdin(out);
    out = dbScrubDelimitedRows(out);
    const LABEL = String.raw`(?:\[[A-Za-z_][A-Za-z0-9_-]*\](?:\.\[[A-Za-z_][A-Za-z0-9_-]*\])?|["'\x60]?[A-Za-z_][A-Za-z0-9_-]*(?:\.[A-Za-z_][A-Za-z0-9_-]*)?["'\x60]?)`;
    const SUFFIX = String.raw`(?:\s*::\s*[A-Za-z_]\w*(?:\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\))?|\s+COLLATE\s+(?:[\w-]+|"(?:[^"]|"")*"|'(?:[^'\\]|''|\\.)*'|\[[^\]]+\]))*`;
    const FUNC = String.raw`(?!(?:WHERE|AND|OR|ON|WHEN|CASE|SELECT|FROM|JOIN|VALUES|IN|BETWEEN|LIKE|ILIKE|REGEXP|RLIKE|GLOB|NOT|IS|AS|SET|UPDATE|DELETE|INSERT|INTO|GROUP|ORDER|HAVING|LIMIT|UNION|ALL|ANY|SOME|EXISTS)\b)[A-Za-z_]\w*\s*\((?:[^()]|\([^()]*\))*\)`;
    const EXPR = String.raw`(?:${FUNC}|\(\s*${LABEL}\s*\)|${LABEL})${SUFFIX}`;
    const LITERAL = String.raw`q'\[[^\]]*\]'|q'\([^)]*\)'|q'\{[^}]*\}'|q'<[^>]*>'|(?:U&|[NEBX])?'(?:[^'\\]|''|\\.)*(?:'|$)|"(?:[^"]|"")*(?:"|$)|\$\$[\s\S]*?\$\$|\$[A-Za-z_]\w*\$[\s\S]*?\$[A-Za-z_]\w*\$`;
    // A value may be a parenthesised literal/subquery, a CASE
    // expression, a typed literal, or a literal chain joined by
    // ||, + or adjacency — every literal part masks together. A
    // bare value that is itself a sensitive assignment head
    // (x:PASSWORD = "…") is never consumed by a benign label.
    const VALUE = String.raw`(?:CASE\b[\s\S]*?\bEND\b|\(\s*(?:SELECT\b[\s\S]*?|${LITERAL})\s*\)|(?:[A-Za-z_]\w*\s+)?(?:${LITERAL}))(?:\s*(?:\|\||\+)?\s*(?:${LITERAL}))*|[A-Za-z_]\w*\((?:[^()]|\([^()]*\))*\)|(?![A-Za-z][\w.-]*\s*(?:=>|:=|=)\s*\S)[^\s,;\)"']+`;
    const CMP = String.raw`OPERATOR\s*\([^)]*\)|<=>|==|:=|=>|!=|<>|>=|<=|=|>|<|\^@|@>|<@|\?\||\?&|\?|@@|~[*]?|!~[*]?|\bIS\s+(?:NOT\s+)?DISTINCT\s+FROM\b|\b(?:NOT\s+)?SIMILAR\s+TO\b|\bSOUNDS\s+LIKE\b|\b(?:NOT\s+)?RLIKE\b|\bNOT\s+(?:LIKE|ILIKE|REGEXP)\b|\b(?:LIKE|ILIKE|REGEXP)(?:\s+BINARY)?\b|\bGLOB\b`;
    const scrubValue = (value) => {
      const lits = dbFindLiterals(value);
      if (!lits.length) return dbScrubText(value);
      let out = "", last = 0;
      for (const lit of lits) {
        const inner = dbLiteralContent(lit);
        const scrubbed = dbScrubText(inner);
        out += value.slice(last, lit.start)
          + (scrubbed === inner ? lit.text
            : lit.text.replace(inner, () => scrubbed));
        last = lit.end;
      }
      return out + value.slice(last);
    };
    // A key label whose value is a key-file path reference
    // (--key=/home/bob/tls.key) names a file, not key material;
    // a bare key value still masks in every assignment pass.
    const isKeyPath = (label, value) => /^key$/i.test(String(label).trim())
      && /^(?:'[^']*'|"[^"]*"|(?:\/|\.\/|\.\.\/|~\/)[^\s'"]*\.(?:key|pem|crt|cer|p12|pfx))$/i
        .test(String(value).trim().split(/\s+/)[0]);
    // Escaped JSON: {\"password\": \"…\"} masks like plain JSON.
    out = out.replace(/\\(["'])([A-Za-z][A-Za-z0-9_.-]*)\\\1(\s*:\s*)\\(["'])([^\\]*?)\\\4/g,
      (m, q1, label, op, q2, value) => dbIsSensitiveLabel(label)
        ? `\\${q1}${label}\\${q1}${op}\\${q2}[masked]\\${q2}`
        : `\\${q1}${label}\\${q1}${op}\\${q2}${dbScrubText(value)}\\${q2}`);
    // XML: <password>…</password> content and <password value="…"/>
    // attributes mask under a sensitive element; a sensitive
    // attribute name masks under any element. Benign XML keeps.
    out = out.replace(/<([A-Za-z][A-Za-z0-9_.-]*)(\s[^>]*)?>([^<]*)<\/\1>/g,
      (m, label, attrs, content) => dbIsSensitiveLabel(label)
        ? `<${label}${attrs || ""}>[masked]</${label}>`
        : `<${label}${attrs || ""}>${dbScrubText(content)}</${label}>`);
    out = out.replace(/<([A-Za-z][A-Za-z0-9_.-]*)(\s[^>]*?)?(\/?)>/g,
      (m, label, attrs, slash) => {
        if (!attrs) return m;
        const maskedAttrs = attrs.replace(/([A-Za-z][A-Za-z0-9_.-]*)\s*=\s*(["'])([^"']*)\2/g,
          (am, name, q, value) => (dbIsSensitiveLabel(label) || dbIsSensitiveLabel(name))
            ? `${name}=${q}[masked]${q}` : `${name}=${q}${dbScrubText(value)}${q}`);
        return `<${label}${maskedAttrs}${slash}>`;
      });
    // Multipart form-data: the body under a sensitive field name
    // masks whole, up to the next boundary.
    out = out.replace(/(Content-Disposition:\s*form-data;[^\n]*\bname=(["'])([^"']+)\2[^\n]*(?:\n[^\n]*)*?\n\n)([\s\S]*?)(?=\n--|$)/gi,
      (m, head, q, name, body) => dbIsSensitiveLabel(name)
        ? `${head}[masked]` : `${head}${dbScrubText(body)}`);
    out = dbScrubRowConstructors(out);
    out = dbScrubFunctionArgs(out);
    out = dbScrubExpressionLiterals(out);
    // WHERE label IN (…): every literal in the list masks, nested
    // parens and function items included (IN (('…')), IN (LOWER('…'))).
    out = out.replace(new RegExp(`(${EXPR})(\\s+(?:NOT\\s+)?IN\\s*)\\(([^()]*(?:\\([^()]*\\)[^()]*)*)(\\))?`, "gi"),
      (m, lhs, op, inner, close) => {
        if (!close && inner.includes(";")) return m; // not a list, leave to later passes
        return dbExprSensitive(lhs)
          ? `${lhs}${op}(${dbSplitTopLevel(inner).map((item) => dbMaskLiteral(item)).join(", ")})`
          : `${lhs}${op}(${dbScrubText(inner)}${close || ""}`;
      });
    // Reversed IN: '…' IN (password) masks the literal.
    out = out.replace(new RegExp(`(?<![\\w.-])(${LITERAL}|\\d+(?:\\.\\d+)?)(\\s+(?:NOT\\s+)?IN\\s*)\\(([^()]*(?:\\([^()]*\\)[^()]*)*)\\)`, "gi"),
      (m, value, op, inner) => dbExprSensitive(inner)
        ? `${dbMaskLiteral(value)}${op}(${inner})`
        : `${scrubValue(value)}${op}(${dbScrubText(inner)})`);
    // WHERE label BETWEEN lo AND hi: both bounds mask.
    out = out.replace(new RegExp(`(${EXPR})(\\s+(?:NOT\\s+)?BETWEEN\\s+(?:SYMMETRIC\\s+|ASYMMETRIC\\s+)?)(${VALUE})(?:(\\s+AND\\s+)(${VALUE}))?`, "gi"),
      (m, lhs, op, lo, and, hi) => dbExprSensitive(lhs)
        ? `${lhs}${op}${dbMaskLiteral(lo)}${and ? and + dbMaskLiteral(hi) : ""}`
        : `${lhs}${op}${scrubValue(lo)}${and ? and + scrubValue(hi) : ""}`);
    // Function-wrapped / parenthesised label compared to a literal:
    // LOWER(masterPassword) = '…', TRIM(LOWER(pinCode)) LIKE '…'.
    out = out.replace(new RegExp(`(${FUNC}|\\(\\s*${LABEL}\\s*\\))${SUFFIX}(\\s*(?:${CMP})\\s*)(${VALUE})`, "gi"),
      (m, lhs, op, value) => dbExprSensitive(lhs)
        ? `${lhs}${op}${dbMaskLiteral(value)}`
        : `${lhs}${op}${scrubValue(value)}`);
    // Reversed comparison: '…' = resetCode.
    out = out.replace(new RegExp(`(?<![\\w.-])(${LITERAL}|\\d+(?:\\.\\d+)?)(\\s*(?:${CMP})\\s*)(${EXPR})`, "gi"),
      (m, value, op, rhs) => dbExprSensitive(rhs)
        ? `${dbMaskLiteral(value)}${op}${rhs}`
        : `${scrubValue(value)}${op}${rhs}`);
    // Prose: "password is X", "password is: X", "the api key is X."
    // (SQL IS NOT NULL and friends are shape, not secrets, and keep).
    out = out.replace(/\b([A-Za-z][A-Za-z0-9_-]*(?:\s+[A-Za-z][A-Za-z0-9_-]*)?)\s+(is|are|was|equals?)\s*:?\s+(?![A-Za-z][\w-]*\s*(?:=>|:=|=)\s*\S)('[^']*'|"[^"]*"|[^\s,;]+)/gi,
      (m, label, verb, value) => {
        if (!dbIsSensitiveLabel(label)) return `${label} ${verb} ${scrubValue(value)}`;
        if (/^(not|null|true|false|distinct|similar|like|ilike|in|between)$/i.test(value)) return m;
        return `${label} ${verb} ${dbMaskLiteral(value)}`;
      });
    // CLI long flags, space or equals: --password X, --api-key=X.
    // A --user value in user:password shape masks the password half.
    out = out.replace(/--([A-Za-z][A-Za-z0-9_.-]*)(\s*=\s*|\s+)('[^']*'|"[^"]*"|(?!--)[^\s'"]+)(\s+\[masked\])?/g,
      (m, label, sep, value, maskedTail) => {
        if (value.startsWith("--")) return m;
        // A boolean prompt flag before a heredoc operator
        // (--password <<< <value>) names no value itself; the
        // heredoc value masks in its tool segment above.
        if (/^<<<+$/.test(value)) return m;
        // keepassxc-cli --set-password <database.kdbx> is a
        // prompt flag naming the database file, not the
        // password; the heredoc value masks above.
        if (/^set-password$/i.test(label)
          && /\.(?:kdbx|db|sqlite3?)$/i.test(value)) return m;
        // Boolean --secret <name> <value> (pulumi): the value
        // already masked upstream, the name is not the secret.
        if (maskedTail && /^secret$/i.test(label)) return m;
        if (value === "[masked]") return m;
        // A --key-file value is a path reference, not key
        // material (gcloud --key-file=/home/bob/key.json keeps);
        // keyFile/keyFileContents columns still mask.
        // kubectl --from-file=password=<path> names a file the
        // value is read from, not the credential itself; the
        // path keeps like the *-file references below (a
        // --from-literal=password=<value> still masks).
        if (/^from-file$/i.test(label)) return m;
        if (/^[A-Za-z][A-Za-z0-9-]*-file$/i.test(label)) return `--${label}${sep}${scrubValue(value)}${maskedTail || ""}`;
        // A --key=<path> value naming a key file (kubectl create
        // secret tls --key=/home/bob/tls.key) is a path
        // reference, not key material; a bare --key=<value>
        // still masks.
        if (/^key$/i.test(label) && /^(?:'[^']*'|"[^"]*"|(?:\/|\.\/|\.\.\/|~\/)[^\s'"]*\.(?:key|pem|crt|cer|p12|pfx))$/i.test(value)) return `--${label}${sep}${scrubValue(value)}${maskedTail || ""}`;
        // openvpn --auth-user-pass <path> names a credentials
        // file, not the credential itself; the path keeps like
        // the *-file references above.
        if (/^auth-user-pass$/i.test(label)) return `--${label}${sep}${scrubValue(value)}${maskedTail || ""}`;
        // Boolean credential-prompt flags name no value:
        // --password-stdin / --ask-vault-pass must not swallow
        // the next argument (registry, playbook) as a secret.
        if (/-stdin$/i.test(label) || /^stdin-/i.test(label)
          || /^ask-/i.test(label) || /-from-(?:env|stdin)$/i.test(label)) return m;
        if (dbIsSensitiveLabel(label)) return `--${label}${sep}${dbMaskLiteral(value)}${maskedTail || ""}`;
        // A --user / --local-user value in user:password shape
        // masks the password half (concourse fly --local-user
        // bob:pw); a bare username value keeps.
        if (/^(?:[a-z]+-)?user(name)?$/i.test(label) && value.includes(":")) {
          const q = value.startsWith("'") || value.startsWith('"') ? value[0] : "";
          const bare = q ? value.slice(1, -1) : value;
          const cut = bare.indexOf(":");
          return `--${label}${sep}${q}${bare.slice(0, cut)}:[masked]${q}${maskedTail || ""}`;
        }
        return `--${label}${sep}${scrubValue(value)}${maskedTail || ""}`;
      });
    // Single-dash long flags through the shared classifier
    // (pass 16): domoticz -wwwpasswd X, seaweedfs s3.configure
    // -secret_key X, keytool -storepass kin — a sensitive
    // single-dash label masks its value, benign single-dash
    // labels (-wwwport, -master, -apply) keep. Empty quoted
    // values keep their shape.
    out = out.replace(/(\s)-([A-Za-z][A-Za-z0-9_-]{2,})(\s+|=)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
      (m, lead, label, sep, value) => {
        if (value === "''" || value === '""') return m;
        if (/^[A-Za-z][A-Za-z0-9-]*-(?:file|env)$/i.test(label)) return m;
        return dbIsSensitiveLabel(label)
          ? `${lead}-${label}${sep}${dbMaskLiteral(value)}` : m;
      });
    // Tool-context short flags: mysql -pX / -p X, curl -u user:pw,
    // redis-cli -a X, sshpass -p X, docker login -p X. Scoped to
    // the tool's own segment so a bare -p/-u elsewhere (port,
    // user) is not mangled.
    const shortFlag = (seg, flagRe) => seg.replace(flagRe,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`);
    const FLAGVAL = String.raw`('[^']*'|"[^"]*"|(?![-\s])[^\s'"]+)`;
    out = out.replace(/\b(?:mysql|mariadb|mysqldump|mysqladmin|sshpass|mongosh|mongo|mongodump|mongorestore|mongoexport|mongoimport|cqlsh|cypher-shell|clickhouse-client|snowsql|hydra|beeline|racadm|ipmipower|elasticsearch-users|evil-winrm|crackmapexec|netexec|nxc|accumulo|gsql|nebula-console|sqlline(?:\.sh)?|securityadmin(?:\.sh)?|hdbsql|memsql|rabbitmqadmin|register_new_matrix_user|transcrypt)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\b(?:docker|podman|skopeo|buildah|crane|oras|helm|oc|nerdctl)\s+(?:auth\s+login|login|registry\s+login)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s*)${FLAGVAL}`, "g")));
    // sqlcmd/bcp/osql/isql/ipmitool -P, ldap* -w, snmp* -c
    // (community), az login -p: credential short flags scoped to
    // their tool segment so -P/-w/-c elsewhere keep.
    out = out.replace(/\binflux\s+user\s+create\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\b(?:sqlcmd|bcp|osql|isql|ipmitool|tsql|p4|mosquitto_pub|mosquitto_sub|microsocks)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-P)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\bgsec\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-pw)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\bxl2tpd\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-s)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\b(?:ldap(?:search|modify|add|delete|whoami|compare)|vsql)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-w)(\s*)${FLAGVAL}`, "g")));
    // ldappasswd -w (bind) / -s (new) / -a (old) passwords.
    out = out.replace(/\bldappasswd\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-[wsa])(\s*)${FLAGVAL}`, "g")));
    // medusa/ncrack -P is the password (list) value; hydra -P
    // wordlist keeps (its -p rides the list above).
    out = out.replace(/\b(?:medusa|ncrack)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-P)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\bsnmp(?:walk|get|getnext|set|bulkget|bulkwalk|table)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-[cAX])(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\baz\s+login\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s*)${FLAGVAL}`, "g")));
    // Tool-context credential positions (pass 5), each scoped to
    // its tool segment: zip/unzip -P, ssh-keygen -P/-N, psexec/
    // paexec/useradd/usermod -p, keytool -storepass/-keypass,
    // 7z -p attached, redis-cli AUTH [user] pw + CONFIG SET
    // requirepass, fish set -x LABEL value, net user user pw,
    // lftp -u user,pw. Benign flags/queries in the same segment
    // (net user bob, ssh-keygen -t ed25519) keep.
    out = out.replace(/\b(?:zip|unzip)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-P)(\s+)${FLAGVAL}`, "g")));
    out = out.replace(/\bssh-keygen\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-[PN])(\s+)${FLAGVAL}`, "g")));
    out = out.replace(/\b(?:psexec|paexec|useradd|usermod|groupadd)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s+)${FLAGVAL}`, "g")));
    out = out.replace(/\bkeytool\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-(?:srcstorepass|deststorepass|srckeypass|destkeypass|storepass|keypass))(\s+|=)${FLAGVAL}`, "g")));
    out = out.replace(/\b7z(?:a|z|r)?\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-p)([^\s'"]+)/g, "$1[masked]"));
    out = out.replace(/\bredis-cli\b[^\n;]*/gi, (seg) => seg.replace(
      /\b(AUTH\s+)('[^']*'|"[^"]*"|[^\s'"]+)(?:(\s+)('[^']*'|"[^"]*"|[^\s'"]+))?/gi,
      (m, head, first, sep, second) => second
        ? `${head}${first}${sep}${dbMaskLiteral(second)}`
        : `${head}${dbMaskLiteral(first)}`));
    out = out.replace(/\bCONFIG\s+SET\s+([A-Za-z][A-Za-z0-9_-]*)\s+('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, label, value) => dbIsSensitiveLabel(label)
        ? m.slice(0, m.length - value.length) + dbMaskLiteral(value) : m);
    out = out.replace(/\bset\s+((?:-[A-Za-z]+\s+|--[a-z][a-z-]*\s+)*)([A-Za-z_][A-Za-z0-9_-]*)\s+('[^']*'|"[^"]*"|[^\s;]+)/gi,
      (m, flags, label, value) => dbIsSensitiveLabel(label)
        && (flags || /^[A-Z][A-Z0-9_-]*$/.test(label))
        ? m.slice(0, m.length - value.length) + dbMaskLiteral(value) : m);
    out = out.replace(/\bnet\s+user\b[^\n;]*/gi, (seg) => {
      const toks = seg.split(/\s+/);
      const posIdx = [];
      toks.forEach((t, i) => { if (i > 1 && !t.startsWith("/") && !t.startsWith("-")) posIdx.push(i); });
      const maskAt = posIdx[1];
      if (maskAt == null || toks[maskAt] === "*") return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\blftp\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-u\s*[^\s',]+),([^\s'"]+)/g, "$1,[masked]"));
    // smbclient/winexe/rpcclient/net-rpc -U user%password masks
    // the password half.
    out = out.replace(/\b(?:smbclient|winexe|rpcclient)\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-U\s*[^\s'%]+)%([^\s'"]+)/g, "$1%[masked]"));
    out = out.replace(/\bnet\s+rpc\b[^\n;]*/gi, (seg) => seg
      .replace(/(\s-U\s*[^\s'%]+)%([^\s'"]+)/g, "$1%[masked]")
      // net rpc password <user> <new-password> positional.
      .replace(/\b(password\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`));
    // Syntax positions (pass 7), each scoped to its tool
    // segment: doctl -t token, schtasks /rp, signtool /p,
    // arj -g attached/space, influx -password. Benign flags in
    // the same segment (schtasks /ru, signtool /f, influx
    // -username, hydra -P wordlist) keep; hydra -p and tsql -P
    // ride the tool lists above, nmap smbpass= the classifier.
    out = out.replace(/\bdoctl\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-t)(\s+|=)${FLAGVAL}`, "g")));
    out = out.replace(/\bschtasks\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s\/rp)(\s+)${FLAGVAL}`, "gi")));
    out = out.replace(/\bsigntool\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s\/p)(\s+)${FLAGVAL}`, "gi")));
    out = out.replace(/\barj\b[^\n;]*/gi, (seg) =>
      shortFlag(seg.replace(/(\s-g)([^\s'"]+)/g, "$1[masked]"),
        new RegExp(String.raw`(\s-g)(\s+)${FLAGVAL}`, "g")));
    out = out.replace(/\binflux\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-password)(\s+|=)${FLAGVAL}`, "gi")));
    // Syntax positions (pass 8), each scoped to its tool
    // segment: isql DSN user password positional (a bare
    // DSN/user pair keeps), dscl -passwd <path> <password>,
    // security add-*-password -w, echo <password> piped to a
    // stdin-password consumer (docker/podman login
    // --password-stdin, sudo -S, su, passwd --stdin); a plain
    // echo pipe keeps. beeline/racadm -p, crane auth login /
    // oc login -p and snmp -A ride the tool lists above.
    out = out.replace(/\bisql\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 1; i < toks.length; i++) {
        const t = toks[i];
        if (/^-[vbnx]$/.test(t)) continue;
        if (/^-[A-Za-z]$/.test(t)) { i++; continue; }
        if (t.startsWith("-")) continue;
        posIdx.push(i);
      }
      const maskAt = posIdx[2];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bdscl\b[^\n;]*/gi, (seg) => seg
      .replace(/(\s-passwd\s+\S+\s+)('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`)
      .replace(/(\s-P)(\s+)('[^']*'|"[^"]*"|(?![-\s])[^\s'"]+)/g,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bsecurity\s+add-(?:generic|internet)-password\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-w)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/(^|[;|&]\s*)(echo|printf)\s+(?:-n\s+|-e\s+)?('[^']*'|"[^"]*"|[^\s|]+)(\s*\|\s*(?:sudo\s+(?:-\S+\s+)*-S\b|su\b|(?:docker|podman)\s+login\b[^\n;]*--password-stdin|passwd\b[^\n;]*--stdin))/gi,
      (m, lead, cmd, value, pipe) => `${lead}${cmd} ${dbMaskLiteral(value)}${pipe}`);
    // Syntax positions (pass 9), each scoped to its tool
    // segment: echo/printf <password> piped to a stdin-password
    // consumer (smbpasswd -s, kinit, saslpasswd2 -p, ipa passwd,
    // op signin, secret-tool store, keyring set, gopass insert);
    // a heredoc password for pdbedit -t; http/xh -a user:pw;
    // kadmin -w / addprinc -pw; mkpasswd positional; caddy
    // hash-password --plaintext; haproxy insecure-password;
    // doveadm pw -p; wpa_passphrase <ssid> <passphrase>; nmcli
    // wifi password / wifi-sec.psk; radtest user/password/secret
    // positional; grafana-cli reset-admin-password positional;
    // xfreerdp /p:. Benign forms in the same segments (echo|grep,
    // wpa_passphrase ssid alone, --password-from-stdin, hydra -P
    // wordlist) keep.
    out = out.replace(/(^|[;|&]\s*)(echo|printf)\s+(?:-n\s+|-e\s+)?('[^']*'|"[^"]*"|[^\s|]+)(\s*\|\s*(?:smbpasswd\b|kinit\b|saslpasswd2\b|ipa\s+passwd\b|op\s+signin\b|secret-tool\s+store\b|keyring\s+set\b|gopass\s+insert\b|vercel\s+env\s+add\b|(?:docker|podman)\s+secret\s+create\b|gcloud\s+secrets\s+versions\s+add\b|gh\s+auth\s+login\b[^\n;]*--with-token|pass\s+insert\b|(?:age|rage)\b[^\n;]*\s-p\b|minisign\b[^\n;]*\s-S\b))/gi,
      (m, lead, cmd, value, pipe) => `${lead}${cmd} ${dbMaskLiteral(value)}${pipe}`);
    out = out.replace(/\bpdbedit\b[^\n;]*/gi, (seg) =>
      seg.replace(/(<<<+\s*)('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`));
    out = out.replace(/\b(?:http|xh)\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-a\s*[^\s':]+):([^\s'"]+)/g, "$1:[masked]"));
    out = out.replace(/\bkadmin(?:\.local)?\b[^\n;]*/gi, (seg) =>
      shortFlag(seg, new RegExp(String.raw`(\s-(?:w|pw))(\s+)${FLAGVAL}`, "g")));
    out = out.replace(/\bmkpasswd\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const optWithValue = new Set(["-m", "-S", "-R", "--method", "--salt", "--rounds"]);
      let skipNext = false;
      return toks.map((t, i) => {
        if (i === 0) return t;
        if (skipNext) { skipNext = false; return t; }
        if (optWithValue.has(t)) { skipNext = true; return t; }
        if (t.startsWith("-")) return t;
        return "[masked]";
      }).join(" ");
    });
    out = out.replace(/\bcaddy\s+hash-password\b[^\n;]*/gi, (seg) =>
      seg.replace(/(--plaintext(?:\s+|=))('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`));
    out = out.replace(/\b((?:insecure|secure)-password\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\bdoveadm\s+pw\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\bwpa_passphrase\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      toks.forEach((t, i) => { if (i > 0 && !t.startsWith("-")) posIdx.push(i); });
      const maskAt = posIdx[1];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bnmcli\b[^\n;]*/gi, (seg) => seg
      .replace(/\b(password\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`)
      .replace(/\b([\w-]*\.psk\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
        (m, head, value) => `${head}${dbMaskLiteral(value)}`));
    out = out.replace(/\bradtest\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      return toks.map((t, i) => (i === 2 || i === 5 ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\b(grafana(?:-cli)?\s+admin\s+reset-admin-password\s+)(?!--)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b(?:xfreerdp|wfreerdp|freerdp)\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s\/p:)([^\s'"]+)/gi, "$1[masked]"));
    // Syntax positions (pass 11), each scoped to its tool
    // segment: hadoop credential create -value, cargo login
    // <token> positional, poetry config <sensitive-key> <value>,
    // nuget push -ApiKey, gradle -P<password>=, composer config
    // http-basic.<host> <user> <password>, winrs -p:, vncviewer
    // -Password, redis-benchmark -a, rclone config create
    // <sensitive-key> <value> pairs, az keyvault secret set
    // --value, aws ssm SecureString --value. Benign forms in
    // the same segments (cargo build, poetry virtualenvs,
    // az/aws show/get) keep; echo-pipe consumers ride above.
    out = out.replace(/\bhadoop\s+credential\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-value)(\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bcargo\s+login\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const valueFlags = new Set(["--registry", "--index"]);
      for (let i = 2; i < toks.length; i++) {
        const t = toks[i];
        if (t.startsWith("-")) { if (!t.includes("=") && valueFlags.has(t)) i++; continue; }
        toks[i] = "[masked]";
        return toks.join(" ");
      }
      return seg;
    });
    out = out.replace(/\bpoetry\s+config\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 2; i < toks.length; i++) {
        if (toks[i].startsWith("-")) continue;
        posIdx.push(i);
      }
      if (posIdx.length < 2) return seg;
      const key = toks[posIdx[0]];
      if (!key.split(/[./_-]+/).filter(Boolean)
        .some((part) => dbIsSensitiveLabel(part))
        && !dbIsSensitiveLabel(key)) return seg;
      return toks.map((t, i) => (i === posIdx[1] ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bnuget\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-(?:ApiKey|api-key))(\s+|=)${FLAGVAL}`, "gi")));
    out = out.replace(/\bgradle\b[^\n;]*/gi, (seg) => seg.replace(
      /(\s-P)([A-Za-z][A-Za-z0-9_.-]*)(=)('[^']*'|"[^"]*"|[^\s'"]+)/g,
      (m, flag, label, eq, value) => dbIsSensitiveLabel(label)
        ? `${flag}${label}${eq}${dbMaskLiteral(value)}` : m));
    out = out.replace(/\bcomposer\s+config\b[^\n;]*/gi, (seg) => {
      if (!/\bhttp-basic\b/i.test(seg)) return seg;
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 2; i < toks.length; i++) {
        if (toks[i].startsWith("-")) continue;
        posIdx.push(i);
      }
      const maskAt = posIdx[2];
      if (maskAt == null) return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bwinrs\b[^\n;]*/gi, (seg) => seg
      .replace(/(\s-p:)([^\s'"]+)/gi, "$1[masked]")
      .replace(/(\s-p)(\s+)('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\bvncviewer\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-Password)(\s+|=)${FLAGVAL}`, "gi")));
    out = out.replace(/\bredis-benchmark\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-a)(\s+|=)?('[^']*'|"[^"]*"|(?!-)[^\s'"]+)/g,
        (m, flag, sep, value) => `${flag}${sep || ""}${dbMaskLiteral(value)}`));
    out = out.replace(/\brclone\s+config\s+create\b[^\n;]*/gi, (seg) => {
      const toks = seg.match(/'[^']*'|"[^"]*"|\S+/g) || [];
      const posIdx = [];
      for (let i = 3; i < toks.length; i++) {
        if (toks[i].startsWith("-")) { if (!toks[i].includes("=")) i++; continue; }
        posIdx.push(i);
      }
      // remote <type> then key/value pairs; a key=value token
      // (remote=app:) breaks pair alignment, so a sensitive key
      // masks the next positional wherever it sits (crypt
      // password <value>), while access_key_id <user> keeps.
      for (let k = 2; k + 1 < posIdx.length; k++) {
        if (dbIsSensitiveLabel(toks[posIdx[k]])) toks[posIdx[k + 1]] = "[masked]";
      }
      return toks.join(" ");
    });
    out = out.replace(/\baz\s+keyvault\s+secret\s+set\b[^\n;]*/gi, (seg) => seg.replace(
      /(--value)(\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`));
    out = out.replace(/\baws\s+ssm\s+put-parameter\b[^\n;]*/gi, (seg) =>
      /SecureString/i.test(seg) ? seg.replace(
        /(--value)(\s+|=)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
        (m, flag, sep, value) => `${flag}${sep}${dbMaskLiteral(value)}`) : seg);
    // Syntax positions (pass 6), each scoped to its tool/config
    // segment through the shared classifier: redis.conf bare
    // requirepass/masterauth directive, plink -pw, ncftp -p,
    // net use share password positional, rar/unrar -p attached,
    // jarsigner -storepass, ConvertTo-SecureString plaintext,
    // FTP/POP3 PASS + IMAP LOGIN + NickServ IDENTIFY protocol
    // lines, curl-config user = "bob:pw". Benign forms in the
    // same segment (net use share query, username assignment)
    // keep.
    out = out.replace(/^([ \t]*)(requirepass|masterauth)([ \t]+)('[^']*'|"[^"]*"|\S+)/gim,
      (m, indent, label, sep, value) => dbIsSensitiveLabel(label)
        ? `${indent}${label}${sep}${dbMaskLiteral(value)}` : m);
    out = out.replace(/\b(?:plink|pscp|psftp|putty|nodetool)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-pw)(\s+)${FLAGVAL}`, "g")));
    out = out.replace(/\bncftp(?:get|put|ls|batch)?\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-p)(\s*)${FLAGVAL}`, "g")));
    out = out.replace(/\bnet\s+use\b[^\n;]*/gi, (seg) => {
      const toks = seg.split(/\s+/);
      const shareIdx = toks.findIndex((t, i) => i > 1 && (t.includes("\\\\") || t.includes("//")));
      if (shareIdx < 0) return seg;
      const maskAt = toks.findIndex((t, i) => i > shareIdx && !t.startsWith("/") && !t.startsWith("-"));
      if (maskAt < 0 || toks[maskAt] === "*") return seg;
      return toks.map((t, i) => (i === maskAt ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\b(?:rar|unrar)\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-h?p)([^\s'"]+)/g, "$1[masked]"));
    out = out.replace(/\b(?:keytool|jarsigner)\b[^\n;]*/gi,
      (seg) => shortFlag(seg, new RegExp(String.raw`(\s-(?:srcstorepass|deststorepass|srckeypass|destkeypass|storepass|keypass|tsapass))(\s+|=)${FLAGVAL}`, "g")));
    out = out.replace(/\b(ConvertTo-SecureString\s+)('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/^([ \t]*PASS[ \t]+)('[^']*'|"[^"]*"|\S+)/gim,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/^([ \t]*(?!(?:CREATE|ALTER|DROP)\b)[A-Za-z0-9]+[ \t]+LOGIN[ \t]+(?![-])[^\s'"]+[ \t]+)('[^']*'|"[^"]*"|\S+)/gim,
      (m, head, value) => `${head}${dbMaskLiteral(value)}`);
    out = out.replace(/\b((?:NickServ|ChanServ)\s+IDENTIFY\s+)([^\s'"]+)(?:(\s+)([^\s'"]+))?/gi,
      (m, head, first, sep, second) => second
        ? `${head}${first}${sep}[masked]` : `${head}[masked]`);
    out = out.replace(/\b(user|username|login)(\s*=\s*)(["'])([^"':\s]+):([^"']*)\3/gi,
      (m, label, op, q, user) => `${label}${op}${q}${user}:[masked]${q}`);
    out = out.replace(/\b(user|username|login)(\s*=\s*)([^\s"':]+):([^\s"']+)/gi,
      (m, label, op, user, pw) => /^\d+$/.test(pw) && !/[A-Za-z]/.test(pw)
        ? m : `${label}${op}${user}:[masked]`);
    out = out.replace(/\b(?:curl|wget)\b[^\n;]*/gi, (seg) =>
      seg.replace(/(--user(?![\w-])|-u)(\s*=\s*|\s+)?('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, flag, sep, value) => {
          const q = value.startsWith("'") || value.startsWith('"') ? value[0] : "";
          const bare = q ? value.slice(1, -1) : value;
          const cut = bare.indexOf(":");
          if (cut < 0) return m;
          return `${flag}${sep || ""}${q}${bare.slice(0, cut)}:[masked]${q}`;
        }));
    out = out.replace(/\bcurl\b[^\n;]*/gi, (seg) =>
      seg.replace(/(--proxy-user|-U)(\s*=\s*|\s+)?('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, flag, sep, value) => {
          const q = value.startsWith("'") || value.startsWith('"') ? value[0] : "";
          const bare = q ? value.slice(1, -1) : value;
          const cut = bare.indexOf(":");
          if (cut < 0) return m;
          return `${flag}${sep || ""}${q}${bare.slice(0, cut)}:[masked]${q}`;
        }));
    out = out.replace(/\bredis-cli\b[^\n;]*/gi, (seg) =>
      seg.replace(/(\s-a)(\s+|=)?('[^']*'|"[^"]*"|(?![-\s])[^\s'"]+)/g,
        (m, flag, sep, value) => `${flag}${sep || ""}${dbMaskLiteral(value)}`));
    // Space-separated label values in their own syntax: netrc
    // `machine h login u password X`, `aws configure set
    // aws_secret_access_key X` — through the shared classifier.
    out = out.replace(/\bmachine\s+[^\n;]*/gi, (seg) =>
      seg.replace(/\b([A-Za-z][A-Za-z0-9_-]*)\s+('[^']*'|"[^"]*"|[^\s'"]+)/g,
        (m, label, value) => dbIsSensitiveLabel(label)
          ? `${label} ${dbMaskLiteral(value)}` : m));
    out = out.replace(/\b(?:npm|yarn|pnpm)\s+config\s+set\s+(\S+)\s+('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, key, value) => dbIsSensitiveLabel(key.split(/[:/]/).pop())
        ? m.slice(0, m.length - value.length) + dbMaskLiteral(value) : m);
    out = out.replace(/\baws\s+configure\s+set\s+([A-Za-z][A-Za-z0-9_.-]*)\s+('[^']*'|"[^"]*"|[^\s'"]+)/gi,
      (m, label, value) => dbIsSensitiveLabel(label)
        ? m.slice(0, m.length - value.length) + dbMaskLiteral(value) : m);
    // Syntax positions (pass 4) through the shared classifier:
    // YAML block scalar body, Dockerfile ENV space form, setx,
    // PowerShell/variable assignment, java -Dlabel=value.
    out = out.replace(/^([ \t]*(?:-[ \t]+)?)(["']?)([A-Za-z][A-Za-z0-9_-]*)\2(\s*:\s*)([>|][+-]?\d*[ \t]*(?:#[^\n]*)?\n)((?:[ \t]+[^\n]*(?:\n|$))+)/gm,
      (m, indent, q, label, op, head, body) => {
        if (dbIsSensitiveLabel(label)) {
          const bodyIndent = (body.match(/^[ \t]+/) || ["  "])[0];
          return `${indent}${q}${label}${q}${op}${head}${bodyIndent}[masked]${body.endsWith("\n") ? "\n" : ""}`;
        }
        const scrubbed = dbScrubText(body);
        return scrubbed === body ? m : `${indent}${q}${label}${q}${op}${head}${scrubbed}`;
      });
    out = out.replace(/^([ \t]*ENV[ \t]+)([A-Za-z_][A-Za-z0-9_-]*)([ \t]+)([^\n]+)$/gm,
      (m, head, label, sep, value) => dbIsSensitiveLabel(label)
        ? `${head}${label}${sep}[masked]`
        : `${head}${label}${sep}${dbScrubText(value)}`);
    out = out.replace(/\bsetx\s+([A-Za-z_][A-Za-z0-9_-]*)\s+('[^']*'|"[^"]*"|[^\s;]+)/gi,
      (m, label, value) => dbIsSensitiveLabel(label)
        ? m.slice(0, m.length - value.length) + dbMaskLiteral(value) : m);
    out = out.replace(/\$(?:\{)?(?:env:)?([A-Za-z_][A-Za-z0-9_-]*)(?:\})?(\s*=\s*)('[^']*'|"[^"]*"|[^\s;]+)/gi,
      (m, label, op, value) => dbIsSensitiveLabel(label)
        ? m.slice(0, m.length - value.length) + dbMaskLiteral(value)
        : m.slice(0, m.length - value.length) + scrubValue(value));
    out = out.replace(/-D([A-Za-z][A-Za-z0-9_.-]*)=('[^']*'|"[^"]*"|[^\s'"]+)/g,
      (m, label, value) => dbIsSensitiveLabel(label)
        ? `-D${label}=${dbMaskLiteral(value)}` : m);
    // Positional tool credentials: htpasswd -b file user pw
    // (-nb user pw), openssl passwd [opts] pw, sqlplus/impdp/
    // expdp/rman user/pw@db, chpasswd user:pw lines.
    out = out.replace(/\bhtpasswd\b[^\n;]*/gi, (seg) => {
      const toks = seg.split(/\s+/);
      const flags = toks.filter((t) => /^-[A-Za-z]+$/.test(t)).join("");
      if (!flags.includes("b")) return seg;
      const posIdx = [];
      toks.forEach((t, i) => { if (i > 0 && !t.startsWith("-")) posIdx.push(i); });
      const maskFrom = posIdx[flags.includes("n") ? 1 : 2];
      if (maskFrom == null) return seg;
      return toks.map((t, i) => (i >= maskFrom ? "[masked]" : t)).join(" ");
    });
    out = out.replace(/\bopenssl\s+passwd\b[^\n;]*/gi, (seg) => {
      const toks = seg.split(/\s+/);
      const optWithValue = new Set(["-salt", "-in", "-out"]);
      let skipNext = false;
      return toks.map((t, i) => {
        if (i < 2) return t;
        if (skipNext) { skipNext = false; return t; }
        if (optWithValue.has(t)) { skipNext = true; return t; }
        if (t.startsWith("-")) return t;
        return "[masked]";
      }).join(" ");
    });
    out = out.replace(/\bopenssl\b[^\n;]*/gi, (seg) => seg
      .replace(/(-pass(?:in|out)?\s+)pass:([^\s'"]+)/gi, "$1pass:[masked]")
      .replace(/(\s-k\s+)('[^']*'|"[^"]*"|(?![-\s])[^\s'"]+)/g,
        (m, flag, value) => `${flag}${dbMaskLiteral(value)}`));
    out = out.replace(/\b(?:sqlplus|impdp|expdp|rman|sqlldr)\b[^\n;]*/gi, (seg) =>
      seg.replace(/([A-Za-z_][\w.-]*)\/([^\s@'"]+)(@[^\s'"]+)?/g,
        (m, user, pw, at) => `${user}/[masked]${at || ""}`));
    if (/chpasswd/i.test(out)) {
      let heredoc = null;
      out = out.split("\n").map((line) => {
        if (heredoc) {
          if (line.trim() === heredoc) { heredoc = null; return line; }
          return line.replace(/([A-Za-z_][\w.-]*):([^\s'":|]+)/g, "$1:[masked]");
        }
        if (!/chpasswd/i.test(line)) return line;
        const hd = line.match(/<<-?\s*["']?([A-Za-z_][\w-]*)["']?/);
        if (hd) heredoc = hd[1];
        return line.replace(/([A-Za-z_][\w.-]*):([^\s'":|]+)/g,
          (m, user, pw) => /^(?:https?|ftp)$/i.test(user) || pw.startsWith("/")
            ? m : `${user}:[masked]`);
      }).join("\n");
    }
    // Multi-word unquoted equals tail (password=correct horse
    // battery): a sensitive bare assignment masks to the end of
    // its segment; AND/OR, a flag, a sibling assignment or a
    // closing bracket ends the segment and keeps. A benign label
    // recurses into its tail so a nested assignment still masks.
    out = out.replace(/(?<!--)(["'`]?)([A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)?)\1(\s*=\s*)([^\s'"\n;][^\n;]*)/g,
      (m, q, label, op, tail, offset, whole) => {
        if (/--from-(?:file[= ])?$/.test(whole.slice(0, offset))) return m;
        if (/rom-file$/i.test(label)) return m;
        const firstTok = tail.split(/\s+/)[0];
        if (/^[=<>!~]/.test(tail) || /\(/.test(firstTok)
          || /^(?:ANY|ALL|SOME|CASE|SELECT|TEXT|DATE|TIME|TIMESTAMP|CAST|COALESCE|NULLIF|TRUE|FALSE|NULL)$/i.test(firstTok)) return m;
        if (isKeyPath(label, tail)) return m;
        if (!dbIsSensitiveLabel(label)) {
          const scrubbed = dbScrubText(tail);
          return scrubbed === tail ? m : `${q}${label}${q}${op}${scrubbed}`;
        }
        const firstEnd = tail.search(/\s/);
        const boundRe = /\s+(?:AND|OR)\s+|\s+--[A-Za-z]|\s+-[A-Za-z]|\s+[A-Za-z][\w-]*\s*=|&[A-Za-z][\w-]*=|\s*[)\]}]/g;
        let bm, cut = tail.length;
        while ((bm = boundRe.exec(tail)) !== null) {
          if (firstEnd >= 0 && bm.index < firstEnd && !bm[0].startsWith("&")) continue;
          cut = bm.index; break;
        }
        const rest = tail.slice(cut);
        return `${q}${label}${q}${op}[masked]${rest ? dbScrubText(rest) : ""}`;
      });
    // Colon assignments in prose can carry a multi-word value
    // (password: two words …): a sensitive label masks the whole
    // rest of its segment; a benign label recurses into its rest so
    // a nested sensitive assignment still masks.
    out = out.replace(/(["'`]?)([A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)?)\1(\s*:(?!:)\s*)(?![\s'"])((?:[^\n,;\)'"]|'[^']*'|"[^"]*")+)/g,
      (m, q, label, op, rest) => {
        if (/rom-file$/i.test(label)) return m;
        if (isKeyPath(label, rest)) return m;
        if (dbIsSensitiveLabel(label)) {
          if (/^[>|][+-]?\d*\s*$/.test(rest.trim())) return m;
          const bound = rest.search(/\s+--[A-Za-z]|\s+-[A-Za-z]|\s+(?:AND|OR)\s+|\s+[A-Za-z][\w-]*\s*=/);
          if (bound > 0) {
            return `${q}${label}${q}${op}[masked]${dbScrubText(rest.slice(bound))}`;
          }
          return `${q}${label}${q}${op}[masked]`;
        }
        const scrubbed = dbScrubText(rest);
        return scrubbed === rest ? m : `${q}${label}${q}${op}${scrubbed}`;
      });
    const assignRe = new RegExp(String.raw`(["'\x60]?)(\[[A-Za-z_][A-Za-z0-9_-]*\](?:\.\[[A-Za-z_][A-Za-z0-9_-]*\])?|[A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z][A-Za-z0-9_-]*)?)\1(${SUFFIX})(\s*(?:${CMP}|:)\s*)(${VALUE})`, "gi");
    out = out.replace(assignRe, (m, q, label, suffix, op, value, ...rest) => {
      const offset = rest[rest.length - 2], whole = rest[rest.length - 1];
      if (/--from-(?:file[= ])?$/.test(whole.slice(0, offset))) return m;
      if (/^from-file$/i.test(label)) return m;
      if (isKeyPath(label, value)) return m;
      if (op.trim() === ":" && /^[>|][+-]?\d*$/.test(value.trim())) return m;
      if (dbIsSensitiveLabel(label)) return `${q}${label}${q}${suffix}${op}${dbMaskLiteral(value)}`;
      // A benign value can still carry a buried assignment
      // (note = 'credential=…', a URL query string): scrub inside
      // it before keeping it.
      const scrubbed = scrubValue(value);
      return scrubbed === value ? m : `${q}${label}${q}${suffix}${op}${scrubbed}`;
    });
    out = dbScrubRowConstructors(out);
    out = dbScrubFunctionArgs(out);
    out = dbScrubExpressionLiterals(out);
    return out;
  }
  // A failed run's slip masks every quoted literal: the rejected
  // value may sit under an innocuous column name, and the slip only
  // needs the statement's shape, not its literals.
  const dbMaskSqlLiterals = (sql) => {
    const scrubbed = dbScrubText(sql);
    const lits = dbFindLiterals(scrubbed);
    let out = "", last = 0;
    for (const lit of lits) {
      out += scrubbed.slice(last, lit.start) + dbMaskLiteralText(lit);
      last = lit.end;
    }
    return out + scrubbed.slice(last);
  };
  // Export masking: sensitive-named columns and secret-shaped values
  // never travel in an export; clean values export exactly.
  function dbMaskCell(colName, v) {
    if (v == null || v === "") return { value: v ?? null, masked: false };
    if (dbIsSensitiveLabel(colName)) return { value: "[masked]", masked: true };
    if (typeof v === "string" && (DB_SECRET_VALUE.test(v) || dbScrubText(v) !== v)) return { value: dbScrubText(v), masked: true };
    return { value: v, masked: false };
  }
  // Typed, scrubbed projection for legacy rows: allowlisting keys is
  // not enough — values must arrive with the right type and no
  // secret-shaped text, whatever an old record holds.
  const dbProjText = (v, max = 200) => (typeof v === "string" ? dbScrubText(v).slice(0, max) : "");
  const dbProjId = (v) => (typeof v === "string" || typeof v === "number" ? dbScrubText(String(v)).slice(0, 120) : "");
  const dbProjNum = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
  const dbProjCount = (v) => Math.max(0, Math.round(dbProjNum(v, 0)));
  const dbArr = (v) => (Array.isArray(v) ? v : []);
  const dbColProj = (col) => ({
    name: dbProjText(col?.name, 120), type: COL_TYPES.includes(col?.type) ? col.type : "text",
    ...(col?.pk ? { pk: true } : {}),
    ...(col?.nullable === false ? { nullable: false } : {}),
    ...(col?.fk ? { fk: true } : {}),
    ...(col?.references ? { references: dbProjText(col.references, 130) } : {}),
    ...(col?.id ? { id: dbProjId(col.id) } : {}),
  });
  const dbRelProj = (r) => ({
    id: dbProjId(r?.id), fromDataset: dbProjText(r?.fromDataset || r?.fromTable, 120),
    fromColumn: dbProjText(r?.fromColumn, 120), toDataset: dbProjText(r?.toDataset || r?.toTable, 120),
    toColumn: dbProjText(r?.toColumn, 120), ...(r?.kind ? { kind: dbProjText(r.kind, 40) } : {}),
    ...(r?.fromTable ? { fromTable: dbProjText(r.fromTable, 120) } : {}),
    ...(r?.toTable ? { toTable: dbProjText(r.toTable, 120) } : {}),
  });
  const dbIndexProj = (x) => ({
    id: dbProjId(x?.id), name: dbProjText(x?.name, 160), dataset: dbProjText(x?.dataset, 120),
    columns: dbArr(x?.columns).filter((c) => typeof c === "string").map((c) => dbProjText(c, 120)),
    type: dbProjText(x?.type, 40) || "btree", unique: x?.unique === true,
    sizeBytes: dbProjCount(x?.sizeBytes), rowCount: dbProjCount(x?.rowCount),
    createdAt: dbProjText(x?.createdAt, 60) || null,
  });
  const dbDatasetProj = (d) => ({
    id: dbProjId(d?.id), name: dbProjText(d?.name, 120),
    columns: dbArr(d?.columns).map(dbColProj),
    rowCount: dbArr(d?.rows).length,
    x: dbProjNum(d?.x, 40), y: dbProjNum(d?.y, 40),
    sizeBytes: Buffer.byteLength(JSON.stringify(dbArr(d?.rows))),
  });
  const dbHistProj = (h) => ({
    id: dbProjId(h?.id), connectionId: dbProjId(h?.connectionId),
    connectionName: dbProjText(h?.connectionName, 120),
    sql: (h?.success === true ? dbScrubText(h?.sql) : dbMaskSqlLiterals(h?.sql)).slice(0, 1000),
    durationMs: dbProjCount(h?.durationMs), rowCount: dbProjCount(h?.rowCount),
    success: h?.success === true,
    error: h?.error ? dbScrubText(h.error).slice(0, 500) : null,
    at: dbProjText(h?.at, 60) || null,
  });
  const dbSchemaProj = (sc) => ({
    id: dbProjId(sc?.id), name: dbProjText(sc?.name, 160), createdAt: dbProjText(sc?.createdAt, 60) || null,
    tables: dbArr(sc?.tables).map((tb) => ({ id: dbProjId(tb?.id), name: dbProjText(tb?.name, 120), columns: dbArr(tb?.columns).map(dbColProj) })),
    relations: dbArr(sc?.relations).map(dbRelProj),
  });
  const dbClean = (v, max = 120) => String(v == null ? "" : v).trim().slice(0, max);
  const dbIdent = (v, max = 64) => dbClean(v, max).replace(/[^A-Za-z0-9_]/g, "_");
  // Strict identifier input for designer paths: non-strings and
  // over-long names refuse; nothing coerces or truncates silently.
  function dbStrictIdent(v, max, label) {
    const r = dbStrictStr(v, max, label);
    if (r.error) return r;
    return { value: dbIdent(r.value, max) };
  }
  const dbSchemas = (s, userId) => { if (!s.schemas.has(userId)) s.schemas.set(userId, []); return s.schemas.get(userId); };
  const COL_TYPES = ["integer", "bigint", "text", "varchar", "boolean", "real", "numeric", "timestamp", "date", "uuid", "json"];

  registerLensAction("database", "schema-create", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const nameR = dbStrictStr(params.name, 120, "schema name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "schema name required" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to make changes" };
    const schema = { id: dbId("sc"), name, tables: [], relations: [], createdAt: new Date().toISOString() };
    dbSchemas(s, dbActor(ctx)).push(schema);
    saveDatabase();
    return { ok: true, result: { schema } };
  });

  registerLensAction("database", "schema-list", (ctx, _a, _params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schemas = (dbIsAnon(ctx) ? [] : dbSchemas(s, dbActor(ctx))).map((sc) => ({
      id: dbProjId(sc.id), name: dbProjText(sc.name, 160), tableCount: dbArr(sc.tables).length,
      columnCount: dbArr(sc.tables).reduce((n, tb) => n + dbArr(tb.columns).length, 0), relationCount: dbArr(sc.relations).length,
    }));
    return { ok: true, result: { schemas, count: schemas.length } };
  });

  registerLensAction("database", "schema-detail", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = dbIsAnon(ctx) ? null : dbSchemas(s, dbActor(ctx)).find((x) => x.id === params.id);
    if (!sc) return { ok: false, error: "schema not found" };
    return { ok: true, result: { schema: dbSchemaProj(sc) } };
  });

  registerLensAction("database", "schema-delete", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to make changes" };
    const arr = dbSchemas(s, dbActor(ctx));
    const i = arr.findIndex((x) => x.id === params.id);
    if (i < 0) return { ok: false, error: "schema not found" };
    arr.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.id } };
  });

  function findSchema(s, ctx, id) { return dbIsAnon(ctx) ? null : dbSchemas(s, dbActor(ctx)).find((x) => x.id === id); }

  registerLensAction("database", "table-add", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const nameR = dbStrictIdent(params.name, 64, "table name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "table name required" };
    if (sc.tables.some((t) => t.name === name)) return { ok: false, error: "table name already exists" };
    const table = {
      id: dbId("tbl"), name,
      columns: [{ id: dbId("col"), name: "id", type: "integer", pk: true, nullable: false, fk: false, references: null }],
    };
    sc.tables.push(table);
    saveDatabase();
    return { ok: true, result: { table } };
  });

  registerLensAction("database", "table-delete", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const i = sc.tables.findIndex((t) => t.id === params.tableId);
    if (i < 0) return { ok: false, error: "table not found" };
    const removed = sc.tables[i].name;
    sc.tables.splice(i, 1);
    sc.relations = sc.relations.filter((r) => r.fromTable !== removed && r.toTable !== removed);
    saveDatabase();
    return { ok: true, result: { deleted: params.tableId } };
  });

  registerLensAction("database", "column-add", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const table = sc.tables.find((t) => t.id === params.tableId);
    if (!table) return { ok: false, error: "table not found" };
    const nameR = dbStrictIdent(params.name, 64, "column name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "column name required" };
    if (table.columns.some((c) => c.name === name)) return { ok: false, error: "column name already exists" };
    if (params.type != null && !COL_TYPES.includes(params.type)) return { ok: false, error: `column type must be one of: ${COL_TYPES.join(", ")}` };
    for (const k of ["pk", "nullable", "fk"]) if (params[k] != null && typeof params[k] !== "boolean") return { ok: false, error: `${k} must be true or false` };
    const refR = dbStrictStr(params.references, 130, "references");
    if (refR.error) return { ok: false, error: refR.error };
    const column = {
      id: dbId("col"), name,
      type: params.type ?? "text",
      pk: params.pk === true,
      nullable: params.nullable !== false,
      fk: params.fk === true,
      references: refR.value || null,
    };
    table.columns.push(column);
    saveDatabase();
    return { ok: true, result: { column } };
  });

  registerLensAction("database", "column-delete", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const table = sc.tables.find((t) => t.id === params.tableId);
    if (!table) return { ok: false, error: "table not found" };
    const i = table.columns.findIndex((c) => c.id === params.columnId);
    if (i < 0) return { ok: false, error: "column not found" };
    table.columns.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.columnId } };
  });

  // ── Renames (S10/F11): the lifecycle was missing its rename verbs.
  // Relations key tables and columns BY NAME, so renames cascade into
  // them — a rename that orphaned its relations would be S3's silent
  // wrong answer wearing a new coat.
  registerLensAction("database", "schema-rename", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.id);
    if (!sc) return { ok: false, error: "schema not found" };
    const nameR = dbStrictStr(params.name, 120, "schema name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "schema name required" };
    if (dbSchemas(s, dbActor(ctx)).some((x) => x.id !== sc.id && x.name === name)) {
      return { ok: false, error: "schema name already exists" };
    }
    sc.name = name;
    saveDatabase();
    return { ok: true, result: { schema: dbSchemaProj(sc) } };
  });

  registerLensAction("database", "table-rename", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const t = sc.tables.find((x) => x.id === params.tableId);
    if (!t) return { ok: false, error: "table not found" };
    const nameR = dbStrictIdent(params.name, 64, "table name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "table name required" };
    if (sc.tables.some((x) => x.id !== t.id && x.name === name)) return { ok: false, error: "table name already exists" };
    const old = t.name;
    t.name = name;
    for (const r of sc.relations || []) {
      if (r.fromTable === old) r.fromTable = name;
      if (r.toTable === old) r.toTable = name;
    }
    saveDatabase();
    return { ok: true, result: { table: t } };
  });

  registerLensAction("database", "column-rename", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const t = sc.tables.find((x) => x.id === params.tableId);
    if (!t) return { ok: false, error: "table not found" };
    const col = t.columns.find((x) => x.id === params.columnId);
    if (!col) return { ok: false, error: "column not found" };
    const nameR = dbStrictIdent(params.name, 64, "column name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "column name required" };
    if (t.columns.some((x) => x.id !== col.id && x.name === name)) return { ok: false, error: "column name already exists" };
    const old = col.name;
    col.name = name;
    for (const r of sc.relations || []) {
      if (r.fromTable === t.name && r.fromColumn === old) r.fromColumn = name;
      if (r.toTable === t.name && r.toColumn === old) r.toColumn = name;
    }
    saveDatabase();
    return { ok: true, result: { column: col } };
  });

  registerLensAction("database", "relation-add", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const fromTableR = dbStrictIdent(params.fromTable, 64, "from table");
    if (fromTableR.error) return { ok: false, error: fromTableR.error };
    const toTableR = dbStrictIdent(params.toTable, 64, "to table");
    if (toTableR.error) return { ok: false, error: toTableR.error };
    const fromTable = fromTableR.value;
    const toTable = toTableR.value;
    if (!sc.tables.some((t) => t.name === fromTable) || !sc.tables.some((t) => t.name === toTable)) {
      return { ok: false, error: "both tables must exist in the schema" };
    }
    if (params.kind != null && !["one_to_one", "one_to_many", "many_to_many"].includes(params.kind)) {
      return { ok: false, error: "relation kind must be one_to_one, one_to_many or many_to_many" };
    }
    const fromT = sc.tables.find((t) => t.name === fromTable);
    const toT = sc.tables.find((t) => t.name === toTable);
    const fromColumnR = dbStrictIdent(params.fromColumn, 64, "from column");
    if (fromColumnR.error) return { ok: false, error: fromColumnR.error };
    const toColumnR = dbStrictIdent(params.toColumn, 64, "to column");
    if (toColumnR.error) return { ok: false, error: toColumnR.error };
    const fromColumn = fromColumnR.value;
    const toColumn = toColumnR.value || "id";
    if (!fromT.columns.some((c) => c.name === fromColumn)) return { ok: false, error: `column "${fromColumn}" does not exist on table "${fromTable}"` };
    if (!toT.columns.some((c) => c.name === toColumn)) return { ok: false, error: `column "${toColumn}" does not exist on table "${toTable}"` };
    const relation = {
      id: dbId("rel"), fromTable, fromColumn, toTable, toColumn,
      kind: params.kind ?? "one_to_many",
    };
    sc.relations.push(relation);
    saveDatabase();
    return { ok: true, result: { relation } };
  });

  registerLensAction("database", "relation-delete", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = findSchema(s, ctx, params.schemaId);
    if (!sc) return { ok: false, error: "schema not found" };
    const i = sc.relations.findIndex((r) => r.id === params.relationId);
    if (i < 0) return { ok: false, error: "relation not found" };
    sc.relations.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.relationId } };
  });

  // schema-export-sql — generate CREATE TABLE DDL from the visual schema.
  registerLensAction("database", "schema-export-sql", (ctx, _a, params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const sc = dbIsAnon(ctx) ? null : findSchema(s, ctx, params.id);
    if (!sc) return { ok: false, error: "schema not found" };
    const lines = [];
    const omittedTables = [];
    for (const table of dbArr(sc.tables)) {
      const cols = dbArr(table.columns);
      if (cols.length === 0) {
        // A table whose last column was deleted has no valid CREATE:
        // omit it with a named note instead of emitting invalid DDL.
        omittedTables.push(dbProjText(table.name, 120));
        lines.push(`-- ${dbIdent(table.name, 64)} omitted: table has no columns`);
        lines.push("");
        continue;
      }
      lines.push(`CREATE TABLE ${dbIdent(table.name, 64)} (`);
      const colDefs = cols.map((c) => {
        let def = `  ${dbIdent(c.name, 64)} ${(COL_TYPES.includes(c.type) ? c.type : "text").toUpperCase()}`;
        if (c.pk) def += " PRIMARY KEY";
        if (!c.nullable && !c.pk) def += " NOT NULL";
        return def;
      });
      lines.push(colDefs.join(",\n"));
      lines.push(");");
      lines.push("");
    }
    const liveTables = new Set(dbArr(sc.tables).filter((tb) => dbArr(tb.columns).length > 0).map((tb) => dbIdent(tb.name, 64)));
    for (const r of dbArr(sc.relations)) {
      if (!liveTables.has(dbIdent(r.fromTable, 64)) || !liveTables.has(dbIdent(r.toTable, 64))) {
        lines.push(`-- relation ${dbIdent(r.fromTable, 64)}.${dbIdent(r.fromColumn, 64)} -> ${dbIdent(r.toTable, 64)}.${dbIdent(r.toColumn, 64)} omitted: a table it names has no columns`);
        continue;
      }
      lines.push(`ALTER TABLE ${dbIdent(r.fromTable, 64)} ADD FOREIGN KEY (${dbIdent(r.fromColumn, 64)}) REFERENCES ${dbIdent(r.toTable, 64)}(${dbIdent(r.toColumn, 64)});`);
    }
    return { ok: true, result: { sql: lines.join("\n").trim(), tableCount: dbArr(sc.tables).length, omittedTables } };
  });

  registerLensAction("database", "schema-dashboard", (ctx, _a, _params = {}) => {
    const s = getDatabaseState(); if (!s) return { ok: false, error: "STATE unavailable" };
    const schemas = dbIsAnon(ctx) ? [] : dbSchemas(s, dbActor(ctx));
    return {
      ok: true,
      result: {
        schemas: schemas.length,
        totalTables: schemas.reduce((n, sc) => n + dbArr(sc.tables).length, 0),
        totalRelations: schemas.reduce((n, sc) => n + dbArr(sc.relations).length, 0),
      },
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // Connection manager + live in-memory relational store + SQL engine.
  // The "connected database" is a per-user in-memory dataset substrate:
  // each connection owns datasets (tables) of typed, real rows the user
  // creates/imports. The SQL engine below is a real interpreter over them.
  // ═══════════════════════════════════════════════════════════════════════

  function getDbStore() {
    const s = getDatabaseState();
    if (!s) return null;
    if (!(s.connections instanceof Map)) s.connections = new Map();   // userId -> Array<connection>
    if (!(s.history instanceof Map)) s.history = new Map();           // userId -> Array<historyEntry>
    return s;
  }
  const dbConns = (s, userId) => { if (!s.connections.has(userId)) s.connections.set(userId, []); return s.connections.get(userId); };
  const dbHist = (s, userId) => { if (!s.history.has(userId)) s.history.set(userId, []); return s.history.get(userId); };
  const findConn = (s, ctx, id) => (dbIsAnon(ctx) ? null : dbConns(s, dbActor(ctx)).find((c) => c.id === id));

  // ── The platform DTU store as a read-only virtual dataset ─────────────
  // The Query Editor ships prefilled with a query over `dtus`; that table
  // is the platform's DTU store, not a user dataset. It resolves virtually
  // (read-only) on every connection, so the shipped query — and any SELECT
  // over dtus — runs against real rows. Writes are refused honestly.
  function virtualDtusDataset() {
    const STATE = globalThis._concordSTATE;
    const dtus = STATE?.dtus instanceof Map ? [...STATE.dtus.values()] : [];
    return {
      id: "dtus_virtual", name: "dtus", virtual: true,
      columns: [
        { name: "id", type: "text" }, { name: "title", type: "text" },
        { name: "tier", type: "text" }, { name: "tags", type: "text" },
        { name: "created_at", type: "timestamp" },
      ],
      rows: dtus.map((d, i) => ({
        _rid: i + 1,
        id: String(d?.id || ""),
        title: String(d?.title || d?.human?.summary || ""),
        tier: String(d?.tier || ""),
        tags: (Array.isArray(d?.meta?.tags) ? d.meta.tags : Array.isArray(d?.tags) ? d.tags : []).join(", "),
        created_at: String(d?.createdAt || d?.meta?.createdAt || ""),
      })),
      rowSeq: dtus.length,
    };
  }
  function resolveDataset(c, tableName) {
    const name = String(tableName || "").toLowerCase();
    const ds = c.datasets.find((d) => d.name.toLowerCase() === name);
    if (ds) return ds;
    if (name === "dtus") return virtualDtusDataset();
    return null;
  }
  // An explicit connectionId must resolve or the caller hears so; with no
  // id, the actor's first connection serves, and with no connection at all
  // an ephemeral workspace shell serves so the virtual dtus table (and the
  // Query Editor's shipped default query) still runs for a fresh account.
  function resolveConnection(s, ctx, connectionId) {
    if (dbIsAnon(ctx)) return connectionId ? null : { id: "workspace", name: "Workspace", datasets: [], readOnly: true, ephemeral: true };
    if (connectionId) return findConn(s, ctx, connectionId) || null;
    const mine = dbConns(s, dbActor(ctx));
    if (mine.length > 0) return mine[0];
    return { id: "workspace", name: "Workspace", datasets: [], readOnly: false, ephemeral: true };
  }

  // ── Connection manager ────────────────────────────────────────────────

  // DBX-2 (Database §8): a connection password is stored ONLY as a
  // byo-crypto v2 ciphertext (AES-GCM, per-user key — the same module
  // that wraps BYO provider keys; no second cipher). The blob is
  // base64-wrapped because connection records live in the JSON state
  // bucket, not a BLOB column. No macro ever returns the ciphertext or
  // the plaintext: summaries carry hasPassword and nothing else. If the
  // credential store is unfit (production JWT_SECRET gate), creation
  // refuses honestly — there is no plaintext fallback.
  // The domain's macros are synchronous, so the vault uses
  // byo-crypto's sync twin — identical BYOv2 bytes, openable by the
  // canonical async decryptKey (and vice versa).
  function dbEncryptPassword(ctx, password) {
    const blob = encryptKeySync(dbActor(ctx), password);
    return Buffer.from(blob).toString("base64");
  }
  function dbPortParam(v) {
    if (v == null || v === "") return { port: null };
    const p = typeof v === "string" && /^\d+$/.test(v.trim()) ? parseInt(v.trim(), 10) : v;
    if (typeof p !== "number" || !Number.isInteger(p) || p < 1 || p > 65535) return { error: "port must be an integer between 1 and 65535" };
    return { port: p };
  }

  registerLensAction("database", "connection-create", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to make changes" };
    const nameR = dbStrictStr(params.name, 80, "connection name");
    if (nameR.error) return { ok: false, error: nameR.error };
    const name = nameR.value;
    if (!name) return { ok: false, error: "connection name required" };
    if (params.engine != null && !["sqlite", "postgresql", "mysql", "in-memory"].includes(params.engine)) return { ok: false, error: "engine must be sqlite, postgresql, mysql or in-memory" };
    if (params.readOnly != null && typeof params.readOnly !== "boolean") return { ok: false, error: "readOnly must be true or false" };
    if (params.password != null && typeof params.password !== "string") return { ok: false, error: "password must be text" };
    const fields = {};
    for (const [k, max] of [["host", 200], ["database", 120], ["username", 120], ["color", 16]]) {
      const r = dbStrictStr(params[k], max, k);
      if (r.error) return { ok: false, error: r.error };
      fields[k] = r.value;
    }
    const { port, error: portError } = dbPortParam(params.port);
    if (portError) return { ok: false, error: portError };
    let passwordEnc = null;
    if (typeof params.password === "string" && params.password.length > 0) {
      try { passwordEnc = dbEncryptPassword(ctx, params.password); }
      catch { return { ok: false, error: "credential_store_unavailable", message: "The credential store is unavailable, so the password was not saved and the connection was not created. No plaintext is ever stored as a fallback." }; }
    }
    const conn = {
      id: dbId("conn"),
      name,
      engine: params.engine ?? "in-memory",
      host: fields.host || "local",
      port,
      database: fields.database || name,
      // credentials stored per-user (never leaves the user's STATE bucket)
      username: fields.username || "",
      passwordEnc,
      readOnly: params.readOnly !== false,
      relations: [],
      indexes: [],
      color: fields.color || "#10b981",
      datasets: [],
      createdAt: new Date().toISOString(),
      lastUsedAt: null,
    };
    dbConns(s, dbActor(ctx)).push(conn);
    saveDatabase();
    return { ok: true, result: { connection: connSummary(conn) } };
  });

  function connSummary(c) {
    return {
      id: dbProjId(c.id), name: dbProjText(c.name, 120), engine: dbProjText(c.engine, 40),
      hasPassword: !!c.passwordEnc, readOnly: c.readOnly === true, color: dbProjText(c.color, 16),
      datasetCount: dbArr(c.datasets).length,
      rowTotal: dbArr(c.datasets).reduce((n, d) => n + dbArr(d.rows).length, 0),
      createdAt: dbProjText(c.createdAt, 60) || null, lastUsedAt: dbProjText(c.lastUsedAt, 60) || null,
    };
  }

  registerLensAction("database", "connection-list", (ctx, _a, _params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const list = (dbIsAnon(ctx) ? [] : dbConns(s, dbActor(ctx))).map(connSummary);
    return { ok: true, result: { connections: list, count: list.length } };
  });

  registerLensAction("database", "connection-update", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to make changes" };
    const c = findConn(s, ctx, params.id);
    if (!c) return { ok: false, error: "connection not found" };
    // Validate everything before mutating anything (atomic update).
    const next = {};
    if (params.name != null) {
      const r = dbStrictStr(params.name, 80, "connection name");
      if (r.error) return { ok: false, error: r.error };
      if (!r.value) return { ok: false, error: "connection name required" };
      next.name = r.value;
    }
    for (const [k, max] of [["host", 200], ["database", 120], ["username", 120], ["color", 16]]) {
      if (params[k] != null) {
        const r = dbStrictStr(params[k], max, k);
        if (r.error) return { ok: false, error: r.error };
        next[k] = k === "color" ? (r.value || c.color) : r.value;
      }
    }
    if (params.port !== undefined) {
      const { port, error: portError } = dbPortParam(params.port);
      if (portError) return { ok: false, error: portError };
      next.port = port;
    }
    if (params.readOnly != null && typeof params.readOnly !== "boolean") return { ok: false, error: "readOnly must be true or false" };
    if (params.clearPassword != null && typeof params.clearPassword !== "boolean") return { ok: false, error: "clearPassword must be true or false" };
    if (params.password != null && typeof params.password !== "string") return { ok: false, error: "password must be text" };
    // Password semantics: a non-empty string REPLACES the stored
    // ciphertext; clearPassword:true REMOVES it; an absent password
    // field preserves what is stored.
    if (params.clearPassword === true) next.passwordEnc = null;
    else if (typeof params.password === "string" && params.password.length > 0) {
      try { next.passwordEnc = dbEncryptPassword(ctx, params.password); }
      catch { return { ok: false, error: "credential_store_unavailable", message: "The credential store is unavailable, so the password was not changed. No plaintext is ever stored as a fallback." }; }
    }
    Object.assign(c, next);
    if (params.readOnly != null) c.readOnly = params.readOnly;
    saveDatabase();
    return { ok: true, result: { connection: connSummary(c) } };
  });

  registerLensAction("database", "connection-delete", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to make changes" };
    const target = findConn(s, ctx, params.id);
    if (!target) return { ok: false, error: "connection not found" };
    if (target.readOnly) return { ok: false, error: "connection is read-only — make it read-write before deleting it and its datasets" };
    const arr = dbConns(s, dbActor(ctx));
    const i = arr.findIndex((c) => c.id === params.id);
    if (i < 0) return { ok: false, error: "connection not found" };
    arr.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.id } };
  });

  registerLensAction("database", "connection-test", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to test a connection" };
    const c = findConn(s, ctx, params.id);
    if (!c) return { ok: false, error: "connection not found" };
    c.lastUsedAt = new Date().toISOString();
    saveDatabase();
    // DBX-3 (§8): a PostgreSQL connection pointed at a real host gets a
    // real test — SSRF-guarded, dialed on the validated IP, reported
    // by stage. That branch is async; everything else keeps the
    // synchronous workspace answer below, word for word: the datasets
    // live in Concord's workspace store and no remote is contacted.
    const remoteHost = dbHasRemoteHost(c);
    // HV-12 port gate (Mega Plan v2 §6): real dials sit behind
    // CONCORD_DB_REMOTE_DIAL=1 (off by default). Flag off, a remote
    // PostgreSQL connection gets the honest not-dialled answer — the
    // server is not contacted and no workspace success is claimed for it.
    if (remoteHost && c.engine === "postgresql" && process.env.CONCORD_DB_REMOTE_DIAL !== "1") {
      return { ok: true, result: { connected: false, scope: "remote", remoteContacted: false, engine: c.engine, remoteTest: "dial_disabled", message: "Remote connection tests are turned off on this deployment, so this server was not contacted. The connection's workspace copy is unaffected." } };
    }
    if (remoteHost && c.engine === "postgresql") return dbRemoteTest(ctx, c);
    if (remoteHost && c.engine === "mysql") {
      return { ok: true, result: { connected: false, scope: "remote", remoteContacted: false, engine: c.engine, remoteTest: "not_wired_for_engine", message: "Remote connection tests are wired for PostgreSQL so far, so this MySQL server was not contacted. The connection's workspace copy is unaffected." } };
    }
    return { ok: true, result: { connected: true, scope: "workspace", remoteContacted: false, engine: c.engine, datasets: c.datasets.length } };
  });

  // ── Remote connections (DBX-3/DBX-4) ──────────────────────────────────
  // A connection is "remote" when it names a real host. Postgres is the
  // wired engine; the helpers below are shared by connection-test and
  // query-run so both paths decrypt, refuse, and report identically.
  function dbHasRemoteHost(c) {
    return typeof c.host === "string" && c.host.trim() !== "" && c.host !== "local";
  }
  function dbIsRemotePostgres(c) {
    return c.engine === "postgresql" && dbHasRemoteHost(c);
  }
  // The stored password, decrypted in memory only (never returned,
  // never logged). { refusal } when a stored blob no longer opens —
  // nothing is dialed with a wrong or unreadable secret.
  function dbRemotePassword(ctx, c) {
    if (!c.passwordEnc) return { password: "" };
    const password = decryptKeySync(dbActor(ctx), Buffer.from(c.passwordEnc, "base64"));
    if (password == null) return { refusal: "The stored password could not be read — it may have been saved under a different sign-in, or the credential store has changed. Re-enter the password on the connection and try again; nothing was contacted." };
    return { password };
  }
  function dbRemoteTarget(c, password) {
    return {
      host: c.host,
      port: c.port ?? 5432,
      user: c.username || undefined,
      password: password || undefined,
      database: c.database || undefined,
    };
  }

  // The remote half of connection-test.
  async function dbRemoteTest(ctx, c) {
    const creds = dbRemotePassword(ctx, c);
    if (creds.refusal) {
      return { ok: true, result: { connected: false, scope: "remote", remoteContacted: false, stage: "credentials", engine: c.engine, error: creds.refusal } };
    }
    const r = await testRemotePostgres(dbRemoteTarget(c, creds.password));
    return { ok: true, result: { connected: r.connected, scope: "remote", remoteContacted: r.remoteContacted, stage: r.stage, code: r.code, error: r.error, engine: c.engine, hostname: r.hostname, resolvedIp: r.resolvedIp, port: r.port, latencyMs: r.latencyMs, serverVersion: r.serverVersion } };
  }

  // The remote half of query-run (DBX-4): read-only by construction
  // (statement gate + a server-enforced READ ONLY transaction in
  // db-dial). History records remote runs exactly like workspace runs.
  async function dbRemoteQuery(ctx, s, c, sql) {
    const t0 = Date.now();
    const creds = dbRemotePassword(ctx, c);
    let res;
    if (creds.refusal) {
      res = { ok: false, stage: "credentials", remoteContacted: false, error: creds.refusal };
    } else {
      res = await runRemoteQuery(dbRemoteTarget(c, creds.password), sql);
    }
    const durationMs = res.durationMs ?? (Date.now() - t0);
    c.lastUsedAt = new Date().toISOString();
    const hist = dbHist(s, dbActor(ctx));
    hist.unshift({
      id: dbId("h"), connectionId: c.id, connectionName: c.name,
      sql: (res.ok ? dbScrubText(sql) : dbMaskSqlLiterals(sql)).slice(0, 1000), durationMs,
      rowCount: res.ok ? res.rowCount : 0,
      success: !!res.ok, error: res.ok ? null : dbScrubText(`${res.stage}: ${res.error}`).slice(0, 500),
      at: new Date().toISOString(),
    });
    if (hist.length > 200) hist.length = 200;
    saveDatabase();
    if (!res.ok) {
      return { ok: true, result: { error: dbScrubText(`${res.stage}: ${res.error}`), stage: res.stage, code: res.code ?? null, position: null, durationMs, success: false, scope: "remote", remoteContacted: !!res.remoteContacted } };
    }
    return {
      ok: true,
      result: {
        columns: res.columns || [], rows: res.rows || [],
        rowCount: res.rowCount || 0, affected: null,
        op: res.kind || "SELECT", durationMs, success: true, scope: "remote",
        ...(res.truncated ? { truncated: true, cap: res.cap } : {}),
      },
    };
  }

  // ── Datasets (tables) — typed columns + real rows ─────────────────────

  registerLensAction("database", "dataset-create", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (typeof params.name !== "string" || !params.name.trim()) return { ok: false, error: "dataset name required" };
    if (params.name.trim().length > 64) return { ok: false, error: "dataset name is too long (max 64 characters)" };
    const name = dbIdent(params.name, 64);
    if (!name) return { ok: false, error: "dataset name required" };
    if (c.datasets.some((d) => d.name === name)) return { ok: false, error: "dataset name already exists" };
    if (params.columns != null && !Array.isArray(params.columns)) return { ok: false, error: "columns must be a list" };
    let columns = params.columns ?? [];
    for (const col of columns) {
      if (!col || typeof col !== "object" || typeof col.name !== "string" || col.name.trim().length > 64 || !dbIdent(col.name, 64)) return { ok: false, error: "every column needs a name up to 64 characters" };
      if (col.type != null && !COL_TYPES.includes(col.type)) return { ok: false, error: `column type must be one of: ${COL_TYPES.join(", ")}` };
    }
    for (const col of columns) {
      if (col.pk != null && typeof col.pk !== "boolean") return { ok: false, error: "column pk must be true or false" };
    }
    columns = columns.map((col) => ({ name: dbIdent(col.name, 64), type: col.type ?? "text", ...(col.pk === true ? { pk: true } : {}) }));
    if (new Set(columns.map((col) => col.name)).size !== columns.length) return { ok: false, error: "column names must be unique" };
    if (columns.length === 0) columns = [{ name: "id", type: "integer" }];
    // A leading integer `id` is the dataset's primary key — the same
    // convention the Designer applies — recorded on the column so every
    // surface (Table Browser, Schema Map) can show it truthfully.
    if (columns[0].name === "id" && columns[0].type === "integer") columns[0].pk = true;
    const ds = { id: dbId("ds"), name, columns, rows: [], rowSeq: 0, x: 40, y: 40 };
    c.datasets.push(ds);
    if (!Array.isArray(c.relations)) c.relations = [];
    saveDatabase();
    return { ok: true, result: { dataset: ds } };
  });

  registerLensAction("database", "dataset-list", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to see datasets" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    const datasets = dbArr(c.datasets).map(dbDatasetProj);
    return { ok: true, result: { datasets, count: datasets.length, relations: dbArr(c.relations).map(dbRelProj), indexes: dbArr(c.indexes).map(dbIndexProj) } };
  });

  registerLensAction("database", "dataset-delete", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only — make it read-write before deleting a dataset and its rows" };
    const i = c.datasets.findIndex((d) => d.id === params.datasetId);
    if (i < 0) return { ok: false, error: "dataset not found" };
    const removedName = c.datasets[i].name;
    c.datasets.splice(i, 1);
    if (Array.isArray(c.relations)) {
      c.relations = c.relations.filter((r) => r.fromDataset !== removedName && r.toDataset !== removedName);
    }
    if (Array.isArray(c.indexes)) {
      c.indexes = c.indexes.filter((x) => x.dataset !== removedName);
    }
    saveDatabase();
    return { ok: true, result: { deleted: params.datasetId } };
  });

  function coerceCell(type, raw) {
    if (raw == null || raw === "") return null;
    if (type === "integer" || type === "bigint") { const n = parseInt(raw, 10); return Number.isFinite(n) ? n : null; }
    if (type === "real" || type === "numeric") { const n = parseFloat(raw); return Number.isFinite(n) ? n : null; }
    if (type === "boolean") return raw === true || raw === "true" || raw === 1 || raw === "1";
    return String(raw).slice(0, 2000);
  }
  function buildRow(ds, values) {
    const row = {};
    for (const col of ds.columns) row[col.name] = coerceCell(col.type, values?.[col.name]);
    return row;
  }
  // Strict coercion for writes (S3/F4): a non-empty value that cannot be
  // the column's type is an ERROR naming the column and the expected type
  // — never a silent NULL under a success banner. Empty stays NULL
  // (nullable semantics); text-family types accept any string form.
  function coerceCellStrict(type, raw) {
    if (raw == null || raw === "") return { value: null };
    if (type === "integer" || type === "bigint") {
      if (typeof raw === "number" && Number.isInteger(raw)) return { value: raw };
      const t = String(raw).trim();
      if (/^-?\d+$/.test(t)) return { value: parseInt(t, 10) };
      return { error: true };
    }
    if (type === "real" || type === "numeric") {
      if (typeof raw === "number" && Number.isFinite(raw)) return { value: raw };
      const t = String(raw).trim();
      if (/^-?\d+(\.\d+)?$/.test(t)) return { value: parseFloat(t) };
      return { error: true };
    }
    if (type === "boolean") {
      if (raw === true || raw === false) return { value: raw };
      const t = String(raw).trim().toLowerCase();
      if (t === "true" || t === "1") return { value: true };
      if (t === "false" || t === "0") return { value: false };
      return { error: true };
    }
    return { value: String(raw).slice(0, 2000) };
  }
  function buildRowChecked(ds, values) {
    const row = {};
    for (const col of ds.columns) {
      const raw = values?.[col.name];
      const c = coerceCellStrict(col.type, raw);
      if (c.error) return { error: `column "${dbScrubText(col.name)}" expects ${col.type} — the value was refused and nothing was written` };
      row[col.name] = c.value;
    }
    return { row };
  }

  // Primary-key enforcement (pass 22): a pk:true column (the
  // leading integer `id` convention, or an explicit pk flag) is
  // non-null and unique, like a real primary key. Every write
  // path validates BEFORE mutating, so a refused duplicate/null
  // changes nothing and parallel duplicates land at most once
  // (handlers are synchronous; check-and-insert is one step).
  // The value itself is never echoed in the refusal.
  function dbPkColumns(ds) {
    return (ds.columns || []).filter((c) => c.pk === true);
  }
  function dbPkKey(ds, row) {
    const pks = dbPkColumns(ds);
    if (!pks.length) return { key: null };
    if (pks.some((c) => row?.[c.name] == null || row?.[c.name] === "")) {
      return { error: `primary key ${pks.map((c) => `"${dbScrubText(c.name)}"`).join(", ")} must not be null — nothing was written` };
    }
    return { key: JSON.stringify(pks.map((c) => [typeof row[c.name], String(row[c.name])])) };
  }
  // Returns an error string, or null when `row` may land beside
  // `existing` rows (legacy null-pk rows never collide).
  function dbPkCheck(ds, row, existing) {
    const mine = dbPkKey(ds, row);
    if (mine.error) return mine.error;
    if (mine.key == null) return null;
    for (const other of existing || []) {
      const theirs = dbPkKey(ds, other);
      if (!theirs.error && theirs.key === mine.key) {
        return `duplicate primary key ${dbPkColumns(ds).map((c) => `"${dbScrubText(c.name)}"`).join(", ")} — a row with that primary key already exists; nothing was written`;
      }
    }
    return null;
  }

  // ── Result-grid editing: insert / update / delete rows ────────────────

  registerLensAction("database", "row-insert", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only" };
    const ds = c.datasets.find((d) => d.id === params.datasetId);
    if (!ds) return { ok: false, error: "dataset not found" };
    if (!params.values || typeof params.values !== "object" || Array.isArray(params.values)) return { ok: false, error: "values must be an object keyed by column name" };
    const unknown = Object.keys(params.values).filter((k) => !ds.columns.some((cl) => cl.name === k));
    if (unknown.length) return { ok: false, error: `unknown column "${dbScrubText(unknown[0])}" on dataset "${dbScrubText(ds.name)}" — nothing inserted` };
    const checked = buildRowChecked(ds, params.values);
    if (checked.error) return { ok: false, error: checked.error };
    const row = checked.row;
    const pkError = dbPkCheck(ds, row, ds.rows);
    if (pkError) return { ok: false, error: pkError };
    row._rid = ++ds.rowSeq;
    ds.rows.push(row);
    saveDatabase();
    return { ok: true, result: { row, rowCount: ds.rows.length } };
  });

  registerLensAction("database", "row-update", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only" };
    const ds = c.datasets.find((d) => d.id === params.datasetId);
    if (!ds) return { ok: false, error: "dataset not found" };
    const row = ds.rows.find((r) => r._rid === params.rid);
    if (!row) return { ok: false, error: "row not found" };
    if (typeof params.column !== "string" || params.column.trim().length > 64) return { ok: false, error: "column must be text up to 64 characters" };
    const colName = dbIdent(params.column, 64);
    const col = ds.columns.find((cl) => cl.name === colName);
    if (!col) return { ok: false, error: "column not found" };
    const checked = coerceCellStrict(col.type, params.value);
    if (checked.error) return { ok: false, error: `column "${dbScrubText(col.name)}" expects ${col.type} — the value was refused and nothing was written` };
    if (col.pk === true) {
      const pkError = dbPkCheck(ds, { ...row, [col.name]: checked.value },
        ds.rows.filter((r) => r !== row));
      if (pkError) return { ok: false, error: pkError };
    }
    row[col.name] = checked.value;
    saveDatabase();
    return { ok: true, result: { row } };
  });

  registerLensAction("database", "row-delete", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only" };
    const ds = c.datasets.find((d) => d.id === params.datasetId);
    if (!ds) return { ok: false, error: "dataset not found" };
    const i = ds.rows.findIndex((r) => r._rid === params.rid);
    if (i < 0) return { ok: false, error: "row not found" };
    ds.rows.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.rid, rowCount: ds.rows.length } };
  });

  // ── ER diagram canvas: persist draggable table positions ──────────────

  registerLensAction("database", "dataset-move", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    const ds = c.datasets.find((d) => d.id === params.datasetId);
    if (!ds) return { ok: false, error: "dataset not found" };
    if (typeof params.x !== "number" || typeof params.y !== "number" || !Number.isFinite(params.x) || !Number.isFinite(params.y) || params.x < 0 || params.x > 4000 || params.y < 0 || params.y > 4000) {
      return { ok: false, error: "position x and y must be numbers between 0 and 4000" };
    }
    ds.x = params.x;
    ds.y = params.y;
    saveDatabase();
    return { ok: true, result: { datasetId: ds.id, x: ds.x, y: ds.y } };
  });

  // ── Dataset relations (foreign keys between datasets, S4) ────────────
  // The Designer schemas have relation-add/relation-delete; datasets —
  // the objects the ER Diagram draws — had no relation store at all.
  // Relations live on the connection, validated against real datasets
  // and columns, and ride dataset-list so the ER can draw them.

  registerLensAction("database", "dataset-relation-add", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    const from = c.datasets.find((d) => d.name === params.fromDataset);
    const to = c.datasets.find((d) => d.name === params.toDataset);
    if (!from || !to) return { ok: false, error: "both datasets must exist in the connection" };
    if (!from.columns.some((cl) => cl.name === params.fromColumn)) {
      return { ok: false, error: `column "${dbScrubText(params.fromColumn)}" does not exist on dataset "${dbScrubText(from.name)}"` };
    }
    if (!to.columns.some((cl) => cl.name === params.toColumn)) {
      return { ok: false, error: `column "${dbScrubText(params.toColumn)}" does not exist on dataset "${dbScrubText(to.name)}"` };
    }
    if (!Array.isArray(c.relations)) c.relations = [];
    if (c.relations.some((r) => r.fromDataset === from.name && r.fromColumn === params.fromColumn && r.toDataset === to.name && r.toColumn === params.toColumn)) {
      return { ok: false, error: "that relation already exists" };
    }
    const relation = {
      id: dbId("drel"),
      fromDataset: from.name, fromColumn: String(params.fromColumn),
      toDataset: to.name, toColumn: String(params.toColumn),
    };
    c.relations.push(relation);
    saveDatabase();
    return { ok: true, result: { relation } };
  });

  // Move a dataset (with its rows) to another of the actor's
  // connections (S6). Relations touching it stay behind and are pruned —
  // a relation cannot span connections.
  registerLensAction("database", "dataset-transfer", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const from = findConn(s, ctx, params.fromConnectionId);
    if (!from) return { ok: false, error: "source connection not found" };
    const to = findConn(s, ctx, params.toConnectionId);
    if (!to) return { ok: false, error: "target connection not found" };
    if (from.id === to.id) return { ok: false, error: "source and target are the same connection" };
    if (from.readOnly || to.readOnly) return { ok: false, error: "a read-only connection cannot give up or receive a dataset — make both read-write first" };
    const i = from.datasets.findIndex((d) => d.id === params.datasetId);
    if (i < 0) return { ok: false, error: "dataset not found" };
    const ds = from.datasets[i];
    if (to.datasets.some((d) => d.name === ds.name)) {
      return { ok: false, error: `target connection already has a dataset named "${dbScrubText(ds.name)}"` };
    }
    from.datasets.splice(i, 1);
    if (Array.isArray(from.relations)) {
      from.relations = from.relations.filter((r) => r.fromDataset !== ds.name && r.toDataset !== ds.name);
    }
    if (Array.isArray(from.indexes)) {
      from.indexes = from.indexes.filter((x) => x.dataset !== ds.name);
    }
    to.datasets.push(ds);
    saveDatabase();
    return { ok: true, result: { datasetId: ds.id, name: ds.name, fromConnectionId: from.id, toConnectionId: to.id } };
  });

  // ── Indexes (S8): real per-connection index objects, built from the
  // dataset's actual key values; the size is the measured key payload.
  registerLensAction("database", "index-create", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    const ds = c.datasets.find((d) => d.name === params.dataset);
    if (!ds) return { ok: false, error: `dataset "${dbScrubText(params.dataset)}" not found` };
    const column = String(params.column || "");
    if (!ds.columns.some((cl) => cl.name === column)) {
      return { ok: false, error: `column "${dbScrubText(column)}" does not exist on dataset "${dbScrubText(ds.name)}"` };
    }
    if (!Array.isArray(c.indexes)) c.indexes = [];
    const name = `idx_${ds.name}_${column}`;
    if (c.indexes.some((x) => x.name === name)) return { ok: false, error: `index "${dbScrubText(name)}" already exists` };
    const keys = ds.rows.map((r) => r[column] ?? null);
    const index = {
      id: dbId("idx"), name, dataset: ds.name, columns: [column],
      unique: false, type: "btree",
      sizeBytes: Buffer.byteLength(JSON.stringify(keys)),
      rowCount: ds.rows.length,
      createdAt: new Date().toISOString(),
    };
    c.indexes.push(index);
    saveDatabase();
    return { ok: true, result: { index } };
  });

  registerLensAction("database", "index-delete", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only — make it read-write before deleting an index" };
    if (!Array.isArray(c.indexes)) c.indexes = [];
    const i = c.indexes.findIndex((x) => x.id === params.indexId);
    if (i < 0) return { ok: false, error: "index not found" };
    c.indexes.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.indexId } };
  });

  // ── CSV import (S7/F5): file or paste text lands as rows. A bad row
  // is reported by row number with its reason — never silently skipped
  // or nulled (S3's rule); the summary reconciles imported + rejected.
  function parseCsv(text) {
    const rows = [];
    let row = [], cur = "", inq = false;
    const src = String(text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inq) {
        if (ch === '"') { if (src[i + 1] === '"') { cur += '"'; i++; } else inq = false; }
        else cur += ch;
      } else if (ch === '"') inq = true;
      else if (ch === ",") { row.push(cur); cur = ""; }
      else if (ch === "\n") { row.push(cur); cur = ""; rows.push(row); row = []; }
      else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    return rows;
  }

  registerLensAction("database", "dataset-import-csv", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only" };
    if (typeof params.csv !== "string") return { ok: false, error: "csv must be text" };
    const csvText = params.csv;
    if (!csvText.trim()) return { ok: false, error: "csv required" };
    const parsed = parseCsv(csvText);
    if (parsed.length < 2) return { ok: false, error: "csv needs a header row and at least one data row" };
    // FIX-database-004: identifier rewriting and type inference used
    // to happen silently — a header "unit price" became unit_price
    // and a numeric column containing "abc" was typed text, with
    // nothing said. The import still proceeds (its per-row errors
    // already surface), but every rewrite and every mixed-type
    // coercion is now named in result.warnings.
    const warnings = [];
    const rawHeader = parsed[0].map((h) => String(h ?? "").trim());
    const header = parsed[0].map((h) => dbIdent(h, 64));
    rawHeader.forEach((raw, j) => {
      if (raw && header[j] && raw !== header[j]) {
        warnings.push(`column "${dbScrubText(raw)}" was renamed to "${dbScrubText(header[j])}"`);
      }
    });
    if (header.some((h) => !h)) return { ok: false, error: "csv header has an empty column name" };
    if (new Set(header).size !== header.length) return { ok: false, error: "csv header has duplicate column names" };
    const dataRows = parsed.slice(1).filter((r) => !(r.length === 1 && r[0].trim() === ""));
    if (dataRows.length === 0) return { ok: false, error: "csv has no data rows" };
    if (dataRows.length > 5000) return { ok: false, error: `import is limited to 5000 rows (got ${dataRows.length})` };

    let ds;
    if (params.datasetId) {
      ds = c.datasets.find((d) => d.id === params.datasetId);
      if (!ds) return { ok: false, error: "dataset not found" };
      for (const h of header) {
        if (!ds.columns.some((cl) => cl.name === h)) {
          return { ok: false, error: `csv column "${dbScrubText(h)}" does not exist on dataset "${dbScrubText(ds.name)}"` };
        }
      }
    } else {
      if (params.name != null && typeof params.name !== "string") return { ok: false, error: "dataset name must be text" };
      const rawName = params.name || "imported";
      const name = dbIdent(rawName, 64);
      if (rawName.trim() && rawName.trim() !== name) {
        warnings.push(`dataset name "${dbScrubText(rawName.trim())}" was renamed to "${dbScrubText(name)}"`);
      }
      if (!name) return { ok: false, error: "dataset name required" };
      if (c.datasets.some((d) => d.name === name)) return { ok: false, error: "dataset name already exists" };
      const columns = header.map((h, j) => {
        const vals = dataRows.map((r) => (r[j] ?? "").trim()).filter((v) => v !== "");
        let type = "text";
        if (vals.length && vals.every((v) => /^-?\d+$/.test(v))) type = "integer";
        else if (vals.length && vals.every((v) => /^-?\d+(\.\d+)?$/.test(v))) type = "real";
        else if (vals.length && vals.every((v) => /^(true|false)$/i.test(v))) type = "boolean";
        if (type === "text" && vals.length) {
          // A column that is MOSTLY one typed shape but not entirely
          // was silently downgraded to text — name the coercion and
          // the first value that forced it.
          const numeric = vals.filter((v) => /^-?\d+(\.\d+)?$/.test(v));
          const boolish = vals.filter((v) => /^(true|false)$/i.test(v));
          const shape = numeric.length >= boolish.length
            ? { hits: numeric, kind: "numeric" }
            : { hits: boolish, kind: "boolean" };
          if (shape.hits.length > 0 && shape.hits.length < vals.length) {
            const offender = vals.find((v) => !/^-?\d+(\.\d+)?$/.test(v) && !/^(true|false)$/i.test(v)) ?? vals.find((v) => !shape.hits.includes(v));
            warnings.push(`column "${dbScrubText(h)}" was typed as text: ${vals.length - shape.hits.length} of ${vals.length} values are not ${shape.kind} (e.g. "${dbScrubText(offender)}")`);
          }
        }
        return { name: h, type };
      });
      if (columns[0].name === "id" && columns[0].type === "integer") columns[0].pk = true;
      ds = { id: dbId("ds"), name, columns, rows: [], rowSeq: 0, x: 40, y: 40 };
      c.datasets.push(ds);
      if (!Array.isArray(c.relations)) c.relations = [];
    }

    let imported = 0;
    const errors = [];
    dataRows.forEach((r, i) => {
      const rowNo = i + 2; // header is row 1
      if (r.length !== header.length) {
        errors.push({ row: rowNo, error: `expected ${header.length} fields, got ${r.length}` });
        return;
      }
      const values = {};
      header.forEach((h, j) => { values[h] = r[j]; });
      const checked = buildRowChecked(ds, values);
      if (checked.error) { errors.push({ row: rowNo, error: checked.error }); return; }
      const pkError = dbPkCheck(ds, checked.row, ds.rows);
      if (pkError) { errors.push({ row: rowNo, error: pkError }); return; }
      checked.row._rid = ++ds.rowSeq;
      ds.rows.push(checked.row);
      imported++;
    });
    saveDatabase();
    return {
      ok: true,
      result: {
        datasetId: ds.id, dataset: ds.name,
        imported, rejected: errors.length, totalRows: dataRows.length,
        errors: errors.slice(0, 20),
        warnings,
      },
    };
  });

  registerLensAction("database", "dataset-rename", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only — make it read-write before renaming a dataset" };
    const ds = c.datasets.find((d) => d.id === params.datasetId);
    if (!ds) return { ok: false, error: "dataset not found" };
    if (typeof params.name !== "string" || params.name.trim().length > 64) return { ok: false, error: "dataset name must be text up to 64 characters" };
    const name = dbIdent(params.name, 64);
    if (!name) return { ok: false, error: "dataset name required" };
    if (c.datasets.some((d) => d.id !== ds.id && d.name === name)) return { ok: false, error: "dataset name already exists" };
    const old = ds.name;
    ds.name = name;
    // Relations and indexes key the dataset by name — cascade.
    for (const r of c.relations || []) {
      if (r.fromDataset === old) r.fromDataset = name;
      if (r.toDataset === old) r.toDataset = name;
    }
    for (const ix of c.indexes || []) {
      if (ix.dataset === old) {
        ix.dataset = name;
        if (ix.name === `idx_${old}_${ix.columns[0]}`) ix.name = `idx_${name}_${ix.columns[0]}`;
      }
    }
    saveDatabase();
    return { ok: true, result: { dataset: { id: ds.id, name: ds.name } } };
  });

  registerLensAction("database", "dataset-relation-delete", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = findConn(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    if (c.readOnly) return { ok: false, error: "connection is read-only — make it read-write before deleting a relation" };
    if (!Array.isArray(c.relations)) c.relations = [];
    const i = c.relations.findIndex((r) => r.id === params.relationId);
    if (i < 0) return { ok: false, error: "relation not found" };
    c.relations.splice(i, 1);
    saveDatabase();
    return { ok: true, result: { deleted: params.relationId } };
  });

  // ── SQL engine: a real interpreter over connection datasets ───────────
  // Supports SELECT (cols / *, WHERE, ORDER BY, LIMIT, COUNT(*)),
  // INSERT INTO, UPDATE, DELETE — all against the in-memory rows.

  function tokenizeWhere(expr) {
    // very small predicate: column OP value [AND/OR column OP value]...
    // Columns may be table-qualified (t.col) for joined queries.
    const clauses = [];
    const parts = expr.split(/\s+(AND|OR)\s+/i);
    for (let i = 0; i < parts.length; i += 2) {
      const seg = parts[i];
      const join = i > 0 ? parts[i - 1].toUpperCase() : "AND";
      const m = seg.match(/^\s*((?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|!=|<>|=|>|<|LIKE)\s*(.+?)\s*$/i);
      if (!m) return null;
      let val = m[3].trim();
      if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
        val = val.slice(1, -1);
      } else if (/^-?\d+(\.\d+)?$/.test(val)) {
        val = parseFloat(val);
      } else if (val.toLowerCase() === "null") {
        val = null;
      } else if (val.toLowerCase() === "true" || val.toLowerCase() === "false") {
        val = val.toLowerCase() === "true";
      }
      clauses.push({ join, col: m[1], op: m[2].toUpperCase(), val });
    }
    return clauses;
  }
  // Resolve a possibly-qualified column reference against a row view.
  // Joined rows carry a __tables map ({ tableName: row }) alongside the
  // merged flat view; a qualified ref reads its own table's row.
  function resolveCol(row, ref) {
    const dot = String(ref).indexOf(".");
    if (dot > 0 && row?.__tables) {
      const t = row.__tables[String(ref).slice(0, dot)];
      if (t) return t[String(ref).slice(dot + 1)];
    }
    return row?.[String(ref).slice(dot + 1)] ?? row?.[ref];
  }
  // Value of an ON-clause reference for a (left, right) row pair. A
  // qualified ref reads its named table; a bare ref reads the side whose
  // schema actually has the column (left wins ties).
  function joinRefValue(ref, leftDs, l, rightDs, r) {
    const dot = String(ref).indexOf(".");
    if (dot > 0) {
      const t = String(ref).slice(0, dot).toLowerCase();
      const col = String(ref).slice(dot + 1);
      return (t === rightDs.name.toLowerCase() ? r : l)[col];
    }
    if (!leftDs.columns.some((cl) => cl.name === ref) && rightDs.columns.some((cl) => cl.name === ref)) return r[ref];
    return l[ref];
  }
  function evalClause(row, cl) {
    const left = resolveCol(row, cl.col);
    const r = cl.val;
    switch (cl.op) {
      // SQL-style operators: loose equality is intentional so a text-typed
      // column value matches a numeric query literal (and vice versa).
      // eslint-disable-next-line eqeqeq
      case "=": return left == r;
      // eslint-disable-next-line eqeqeq
      case "!=": case "<>": return left != r;
      case ">": return left > r;
      case "<": return left < r;
      case ">=": return left >= r;
      case "<=": return left <= r;
      case "LIKE": {
        if (left == null) return false;
        const re = new RegExp("^" + String(r).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$", "i");
        return re.test(String(left));
      }
      default: return false;
    }
  }
  function rowMatches(row, clauses) {
    if (!clauses || clauses.length === 0) return true;
    let acc = evalClause(row, clauses[0]);
    for (let i = 1; i < clauses.length; i++) {
      const cl = clauses[i];
      acc = cl.join === "OR" ? (acc || evalClause(row, cl)) : (acc && evalClause(row, cl));
    }
    return acc;
  }
  // tokenizeWhere with a named failure: an unparseable predicate must
  // surface as an error (S3) — silently treating it as "match everything"
  // is a silent wrong answer.
  function tokenizeWhereChecked(expr) {
    const clauses = tokenizeWhere(expr);
    if (clauses) return { where: clauses };
    const parts = expr.split(/\s+(?:AND|OR)\s+/i);
    const segRe = /^\s*((?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|!=|<>|=|>|<|LIKE)\s*(.+?)\s*$/i;
    const bad = parts.find((seg) => !segRe.test(seg));
    return { where: null, whereInvalid: true, whereBadSegment: bad ? dbScrubText(bad.trim()).slice(0, 60) : "" };
  }
  function parseSql(sql) {
    const trimmed = sql.trim().replace(/;\s*$/, "");
    const verb = (trimmed.split(/\s+/)[0] || "").toUpperCase();
    if (verb === "EXPLAIN") {
      const inner = trimmed.replace(/^EXPLAIN\s+/i, "");
      if (/^EXPLAIN\b/i.test(inner)) return { error: "Unsupported statement: EXPLAIN EXPLAIN" };
      const plan = parseSql(inner);
      if (plan.error) return plan;
      plan.explain = true;
      return plan;
    }
    if (verb === "SELECT") {
      // JOIN form first: FROM t1 [INNER|LEFT] JOIN t2 ON a.x = b.y
      const jm = trimmed.match(/^SELECT\s+(.+?)\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)\s+(INNER\s+|LEFT\s+)?JOIN\s+([A-Za-z_][A-Za-z0-9_]*)\s+ON\s+((?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*)\s*=\s*((?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+((?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*)(\s+DESC|\s+ASC)?)?(?:\s+LIMIT\s+(\d+))?\s*$/i);
      if (jm) {
        return {
          verb, table: jm[2],
          join: {
            kind: (jm[3] || "INNER").trim().toUpperCase() === "LEFT" ? "LEFT" : "INNER",
            table: jm[4], onLeft: jm[5], onRight: jm[6],
          },
          cols: jm[1].trim(),
          ...(jm[7] ? tokenizeWhereChecked(jm[7]) : { where: null }),
          orderBy: jm[8] || null,
          orderDir: (jm[9] || "ASC").trim().toUpperCase(),
          limit: jm[10] ? parseInt(jm[10], 10) : null,
        };
      }
      if (/\bJOIN\b/i.test(trimmed)) return { error: "Unsupported JOIN syntax", position: trimmed.toUpperCase().indexOf("JOIN") };
      const m = trimmed.match(/^SELECT\s+(.+?)\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+WHERE\s+(.+?))?(?:\s+ORDER\s+BY\s+((?:[A-Za-z_][A-Za-z0-9_]*\.)?[A-Za-z_][A-Za-z0-9_]*)(\s+DESC|\s+ASC)?)?(?:\s+LIMIT\s+(\d+))?\s*$/i);
      if (!m) return { error: "Unsupported SELECT syntax" };
      return {
        verb, table: m[2],
        cols: m[1].trim(),
        ...(m[3] ? tokenizeWhereChecked(m[3]) : { where: null }),
        orderBy: m[4] || null,
        orderDir: (m[5] || "ASC").trim().toUpperCase(),
        limit: m[6] ? parseInt(m[6], 10) : null,
      };
    }
    if (verb === "INSERT") {
      const m = trimmed.match(/^INSERT\s+INTO\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]+)\)\s*VALUES\s+(.+)$/is);
      if (!m) return { error: "Unsupported INSERT syntax" };
      const cols = m[2].split(",").map((c) => c.trim());
      // One or more parenthesised value groups: (…), (…), … (S7/F9).
      const groups = splitValueGroups(m[3].trim());
      if (!groups) return { error: "Unsupported INSERT syntax" };
      const rowVals = [];
      for (const g of groups) {
        const vals = splitCsvValues(g);
        if (cols.length !== vals.length) return { error: "column/value count mismatch" };
        rowVals.push(vals);
      }
      return { verb, table: m[1], cols, rowVals, vals: rowVals[0] };
    }
    if (verb === "UPDATE") {
      const m = trimmed.match(/^UPDATE\s+([A-Za-z_][A-Za-z0-9_]*)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+?))?\s*$/i);
      if (!m) return { error: "Unsupported UPDATE syntax" };
      const sets = m[2].split(",").map((p) => {
        const sm = p.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+?)\s*$/);
        return sm ? { col: sm[1], val: parseLiteral(sm[2]) } : null;
      });
      if (sets.some((x) => !x)) return { error: "Unsupported SET clause" };
      return { verb, table: m[1], sets, ...(m[3] ? tokenizeWhereChecked(m[3]) : { where: null }) };
    }
    if (verb === "DELETE") {
      const m = trimmed.match(/^DELETE\s+FROM\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+WHERE\s+(.+?))?\s*$/i);
      if (!m) return { error: "Unsupported DELETE syntax" };
      return { verb, table: m[1], ...(m[2] ? tokenizeWhereChecked(m[2]) : { where: null }) };
    }
    return { error: `Unsupported statement: ${verb || "(empty)"}` };
  }
  function parseLiteral(v) {
    const t = v.trim();
    if ((t.startsWith("'") && t.endsWith("'")) || (t.startsWith('"') && t.endsWith('"'))) return t.slice(1, -1);
    if (/^-?\d+(\.\d+)?$/.test(t)) return parseFloat(t);
    if (t.toLowerCase() === "null") return null;
    if (t.toLowerCase() === "true" || t.toLowerCase() === "false") return t.toLowerCase() === "true";
    return t;
  }
  // Split a VALUES payload into its parenthesised groups, honouring
  // quoted strings (which may contain commas and parentheses).
  function splitValueGroups(str) {
    const groups = [];
    let depth = 0, inq = null, cur = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (inq) { cur += ch; if (ch === inq) inq = null; continue; }
      if (ch === "'" || ch === '"') { inq = ch; cur += ch; continue; }
      if (depth === 0 && ch !== "(") continue; // separators between groups
      if (ch === "(") { depth++; if (depth > 1) return null; cur += ch; continue; }
      if (ch === ")") {
        depth--;
        if (depth < 0) return null;
        cur += ch;
        if (depth === 0) { groups.push(cur); cur = ""; }
        continue;
      }
      cur += ch;
    }
    if (inq || depth !== 0) return null;
    const inner = groups.map((g) => g.trim().replace(/^\(/, "").replace(/\)$/, ""));
    return inner.length ? inner : null;
  }
  function splitCsvValues(str) {
    const out = []; let cur = ""; let inq = null;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (inq) { if (ch === inq) inq = null; else cur += ch; }
      else if (ch === "'" || ch === '"') inq = ch;
      else if (ch === ",") { out.push(parseLiteral(cur)); cur = ""; }
      else cur += ch;
    }
    if (cur.trim() !== "") out.push(parseLiteral(cur));
    return out;
  }

  // Shared plan builder for the query-explain macro and for typed
  // EXPLAIN statements routed through query-run.
  function buildExplainResult(c, plan) {
    const ds = resolveDataset(c, plan.table);
    if (!ds) return { error: `dataset "${plan.table}" not found` };
    const totalRows = ds.rows.length;
    const nodes = [];
    const hasWhere = plan.where && plan.where.length > 0;
    nodes.push({
      id: "scan", label: `Seq Scan on ${ds.name}`, type: "scan",
      rows: totalRows, cost: totalRows,
      detail: `${totalRows} row${totalRows !== 1 ? "s" : ""} read`,
    });
    let estRows = totalRows;
    let lastId = "scan";
    if (plan.join) {
      const rightDs = resolveDataset(c, plan.join.table);
      if (!rightDs) return { error: `dataset "${plan.join.table}" not found` };
      nodes.push({
        id: "scan-right", label: `Seq Scan on ${rightDs.name}`, type: "scan",
        rows: rightDs.rows.length, cost: rightDs.rows.length,
        detail: `${rightDs.rows.length} row${rightDs.rows.length !== 1 ? "s" : ""} read`,
      });
      estRows = Math.max(1, Math.round(totalRows * Math.max(1, rightDs.rows.length) * 0.3));
      nodes.push({
        id: "join", label: `${plan.join.kind === "LEFT" ? "Left" : "Inner"} Join`, type: "join",
        rows: estRows, cost: totalRows + rightDs.rows.length,
        detail: `ON ${plan.join.onLeft} = ${plan.join.onRight}`,
        children: ["scan", "scan-right"],
      });
      lastId = "join";
    }
    if (hasWhere) {
      estRows = Math.max(1, Math.round(estRows * 0.4));
      nodes.push({
        id: "filter", label: "Filter", type: "filter",
        rows: estRows, cost: totalRows,
        detail: plan.where.map((w) => `${w.col} ${w.op} ${dbIsSensitiveLabel(w.col) ? "[masked]" : dbScrubText(w.val)}`).join(` ${plan.where[1]?.join || "AND"} `),
        children: [lastId],
      });
      lastId = "filter";
    }
    if (plan.verb === "SELECT" && plan.orderBy) {
      nodes.push({
        id: "sort", label: `Sort by ${plan.orderBy} ${plan.orderDir}`, type: "sort",
        rows: estRows, cost: Math.round(estRows * Math.log2(Math.max(2, estRows))),
        detail: "in-memory sort", children: [lastId],
      });
      lastId = "sort";
    }
    if (plan.verb === "SELECT" && plan.limit != null) {
      nodes.push({
        id: "limit", label: `Limit ${plan.limit}`, type: "limit",
        rows: Math.min(plan.limit, estRows), cost: 0, detail: "first N rows",
        children: [lastId],
      });
      lastId = "limit";
    }
    const totalCost = nodes.reduce((n, x) => n + x.cost, 0);
    const warnings = [];
    if (totalRows > 1000 && !hasWhere && plan.verb === "SELECT") warnings.push("Full table scan with no filter — consider a WHERE clause.");
    if (plan.verb === "SELECT" && plan.orderBy && !hasWhere) warnings.push("Sorting an unfiltered table is expensive at scale.");
    return {
      verb: plan.verb, table: dbProjText(ds.name, 120), nodes,
      totalCost, estimatedRows: nodes[nodes.length - 1].rows,
      estimateBasis: "heuristic estimate from workspace row counts (filter keeps ~40%, join ~30%), not a measured plan",
      warnings,
    };
  }

  const RESULT_CAP = 1000;
  const SCAN_BUDGET = 2000000;

  // SELECTs the small interpreter above can't read (GROUP BY, SUM/AVG/MIN/
  // MAX, HAVING, DISTINCT, expressions, subqueries, UNION) run on a
  // throwaway in-memory SQLite copy of the connection's tables, in a separate
  // process that is stopped when it takes too long (lib/sql-copy-runner.js).
  // It's a copy, so nothing can change the workspace. Results are not
  // editable (no row ids).
  async function runSelectOnCopy(c, sql) {
    const text = sql.trim().replace(/;\s*$/, "");
    if (/\bRECURSIVE\b/i.test(text)) return { error: "WITH RECURSIVE isn't supported here" };
    const res = await runSelectInChild({
      sql: text, cap: RESULT_CAP,
      datasets: c.datasets.map((d) => ({ name: d.name, columns: d.columns.map((cl) => cl.name), rows: d.rows })),
    });
    if (res.error) return { error: res.error };
    return {
      ...res, engine: "sqlite-copy", editable: false,
      scannedRows: c.datasets.reduce((n, d) => n + d.rows.length, 0),
      ...(res.rowCount > RESULT_CAP ? { truncated: true, cap: RESULT_CAP } : {}),
    };
  }

  function runSqlOnConnection(c, sql, opts = {}) {
    // Features the small interpreter doesn't have go straight to the copy;
    // a plain COUNT(*) and simple filters stay on the editable path.
    const head = sql.trim();
    if (/^(SELECT|WITH)\b/i.test(head)) {
      const colsPart = (head.match(/^SELECT\s+(.+?)\s+FROM\b/is) || [])[1] || "";
      const fullEngine = /^WITH\b/i.test(head)
        || /\b(GROUP\s+BY|HAVING|UNION|INTERSECT|EXCEPT)\b/i.test(head)
        || /^DISTINCT\b/i.test(colsPart.trim())
        || (/\(/.test(colsPart) && !/^count\s*\(\s*\*\s*\)$/i.test(colsPart.trim()));
      if (fullEngine) return { onCopy: true };
    }
    const plan = parseSql(sql);
    if (plan.error && /^SELECT\b/i.test(head) && plan.error === "Unsupported SELECT syntax") {
      return { onCopy: true };
    }
    if (plan.error) return { error: plan.error, position: plan.position ?? 0 };
    if (plan.explain) {
      const ex = buildExplainResult(c, plan);
      if (ex.error) return { error: ex.error };
      return { columns: [], rows: [], rowCount: 0, op: "EXPLAIN", explain: ex };
    }
    const ds = resolveDataset(c, plan.table);
    if (!ds) return { error: `dataset "${plan.table}" not found in connection` };
    if (ds.virtual && plan.verb !== "SELECT") {
      return { error: `dataset "dtus" is read-only in the Database lens` };
    }
    // ── S3 validation: a referenced column that does not exist is an
    // error naming it — never a NULL column under a success banner (F4),
    // and an unparseable WHERE fails instead of matching everything.
    if (plan.whereInvalid) {
      return {
        error: `Unsupported WHERE clause near "${plan.whereBadSegment || ""}"`,
        position: plan.whereBadSegment ? sql.indexOf(plan.whereBadSegment) : sql.toUpperCase().indexOf("WHERE"),
      };
    }
    {
      const bare = new Set();
      const qualified = new Map();
      const addSchema = (d) => {
        qualified.set(d.name.toLowerCase(), new Set(d.columns.map((cl) => cl.name)));
        for (const cl of d.columns) bare.add(cl.name);
      };
      addSchema(ds);
      let joinDs = null;
      if (plan.join) { joinDs = resolveDataset(c, plan.join.table); if (joinDs) addSchema(joinDs); }
      const colError = (ref) => {
        const dot = ref.indexOf(".");
        if (dot > 0) {
          const t = ref.slice(0, dot).toLowerCase();
          return qualified.has(t) && qualified.get(t).has(ref.slice(dot + 1)) ? null : `column "${ref}" does not exist`;
        }
        return bare.has(ref) ? null : `column "${ref}" does not exist on dataset "${ds.name}"${joinDs ? ` or "${joinDs.name}"` : ""}`;
      };
      const posOf = (needle) => Math.max(0, sql.toLowerCase().indexOf(String(needle).toLowerCase()));
      if (plan.verb === "SELECT" && !/^count\s*\(\s*\*\s*\)$/i.test(plan.cols.trim())) {
        for (const spec of plan.cols.split(",").map((x) => x.trim()).filter(Boolean)) {
          if (spec === "*" || spec.endsWith(".*")) continue;
          const e = colError(spec);
          if (e) return { error: e, position: posOf(spec) };
        }
      }
      if (plan.where) {
        for (const cl of plan.where) {
          const e = colError(cl.col);
          if (e) return { error: e, position: posOf(cl.col) };
        }
      }
      if (plan.orderBy) {
        const e = colError(plan.orderBy);
        if (e) return { error: e, position: posOf(plan.orderBy) };
      }
      if (plan.verb === "INSERT") {
        for (const col of plan.cols) {
          if (!ds.columns.some((cl) => cl.name === col)) {
            return { error: `column "${col}" does not exist on dataset "${ds.name}"`, position: posOf(col) };
          }
        }
      }
    }
    // ── S5 destructive-SQL guard: an unscoped DELETE/UPDATE never runs
    // on first ask. The caller must re-send with confirmDestructive —
    // Safe-Mode style, with the connection read-only toggle as rung one.
    if ((plan.verb === "DELETE" || plan.verb === "UPDATE") && !plan.where && !opts.allowDestructive) {
      return {
        error: `${plan.verb} without a WHERE clause affects every row in "${ds.name}" (${ds.rows.length} row${ds.rows.length === 1 ? "" : "s"}). Confirm to run it.`,
        needsConfirm: true, destructive: plan.verb,
      };
    }
    if (plan.verb === "SELECT") {
      const isCount = /^count\s*\(\s*\*\s*\)$/i.test(plan.cols);
      // Candidate row views: the flat (merged) row plus a __tables map so
      // qualified references (t.col) read their own table's row.
      let views;
      let rightDs = null;
      if (plan.join) {
        rightDs = resolveDataset(c, plan.join.table);
        if (!rightDs) return { error: `dataset "${plan.join.table}" not found in connection` };
        views = [];
        const nullRight = {};
        for (const cl of rightDs.columns) nullRight[cl.name] = null;
        // Hash path when each ON ref resolves to one side's plain
        // column: index the right side once (keys stringified, which
        // matches the engine's loose numeric/text equality for cell
        // values). Ambiguous refs (a bare column present in both
        // tables) fall back to the nested loop below.
        const parseRef = (ref) => {
          const s = String(ref);
          const dot = s.indexOf(".");
          return dot > 0
            ? { table: s.slice(0, dot).toLowerCase(), col: s.slice(dot + 1) }
            : { table: null, col: s };
        };
        const sideOf = (ref) => {
          const { table, col } = parseRef(ref);
          if (table) {
            if (table === ds.name.toLowerCase()) return "L";
            if (table === rightDs.name.toLowerCase()) return "R";
            return null;
          }
          const inL = ds.columns.some((cl) => cl.name === col);
          const inR = rightDs.columns.some((cl) => cl.name === col);
          if (inL && !inR) return "L";
          if (inR && !inL) return "R";
          return null;
        };
        const sL = sideOf(plan.join.onLeft);
        const sR = sideOf(plan.join.onRight);
        const hashable = sL && sR && sL !== sR;
        if (hashable) {
          const leftCol = parseRef(sL === "L" ? plan.join.onLeft : plan.join.onRight).col;
          const rightCol = parseRef(sL === "L" ? plan.join.onRight : plan.join.onLeft).col;
          const index = new Map();
          for (const r of rightDs.rows) {
            const k = r[rightCol];
            if (k == null) continue;
            const key = String(k);
            if (!index.has(key)) index.set(key, []);
            index.get(key).push(r);
          }
          for (const l of ds.rows) {
            const k = l[leftCol];
            const hits = k == null ? [] : index.get(String(k)) || [];
            for (const r of hits) {
              views.push({ ...l, ...r, _rid: l._rid, __tables: { [ds.name]: l, [rightDs.name]: r } });
            }
            if (hits.length === 0 && plan.join.kind === "LEFT") {
              views.push({ ...l, ...nullRight, _rid: l._rid, __tables: { [ds.name]: l, [rightDs.name]: nullRight } });
            }
          }
        } else {
          // Execution bound (F13 evidence): the nested loop may visit
          // at most SCAN_BUDGET row pairs before the statement aborts —
          // the in-memory engine's stand-in for a statement timeout.
          let visits = 0;
          for (const l of ds.rows) {
            let matched = false;
            for (const r of rightDs.rows) {
              if (++visits > SCAN_BUDGET) {
                return { error: `query aborted: join scan exceeded the ${SCAN_BUDGET}-row visit budget — narrow the join or add a filter` };
              }
              const lv = joinRefValue(plan.join.onLeft, ds, l, rightDs, r);
              const rv = joinRefValue(plan.join.onRight, ds, l, rightDs, r);
              // eslint-disable-next-line eqeqeq
              if (lv != null && rv != null && lv == rv) {
                matched = true;
                views.push({ ...l, ...r, _rid: l._rid, __tables: { [ds.name]: l, [rightDs.name]: r } });
              }
            }
            if (!matched && plan.join.kind === "LEFT") {
              views.push({ ...l, ...nullRight, _rid: l._rid, __tables: { [ds.name]: l, [rightDs.name]: nullRight } });
            }
          }
        }
      } else {
        views = ds.rows.map((r) => ({ ...r, __tables: { [ds.name]: r } }));
      }
      let rows = views.filter((v) => rowMatches(v, plan.where));
      const scannedRows = ds.rows.length + (rightDs ? rightDs.rows.length : 0);
      if (isCount) {
        return { columns: ["count"], rows: [{ count: rows.length }], rowCount: 1, scannedRows };
      }
      if (plan.orderBy) {
        const dir = plan.orderDir === "DESC" ? -1 : 1;
        rows = [...rows].sort((a, b) => {
          const av = resolveCol(a, plan.orderBy), bv = resolveCol(b, plan.orderBy);
          if (av == null) return 1; if (bv == null) return -1;
          return av < bv ? -dir : av > bv ? dir : 0;
        });
      }
      if (typeof plan.limit === "number") rows = rows.slice(0, plan.limit);
      // Projection. `*` = left table's columns then the joined table's;
      // `t.*` = that table's; `t.col` projects under its bare name. On a
      // bare-name collision the first spec wins (the merged view already
      // carries the right table's value for unqualified reads).
      const specs = plan.cols.trim() === "*"
        ? ["*"]
        : plan.cols.split(",").map((x) => x.trim()).filter(Boolean);
      const columns = [];
      const getters = [];
      const addCol = (name, get) => { if (!columns.includes(name)) { columns.push(name); getters.push(get); } };
      for (const spec of specs) {
        if (spec === "*") {
          for (const cl of [...ds.columns, ...(rightDs ? rightDs.columns : [])]) {
            addCol(cl.name, ((n) => (v) => v[n] ?? null)(cl.name));
          }
        } else if (spec.endsWith(".*")) {
          const tname = spec.slice(0, -2);
          const tds = rightDs && tname.toLowerCase() === rightDs.name.toLowerCase() ? rightDs : ds;
          for (const cl of tds.columns) {
            addCol(cl.name, ((tn, n) => (v) => v.__tables[tn]?.[n] ?? null)(tds.name, cl.name));
          }
        } else {
          const bare = spec.includes(".") ? spec.slice(spec.indexOf(".") + 1) : spec;
          addCol(bare, ((sp) => (v) => resolveCol(v, sp) ?? null)(spec));
        }
      }
      const projected = rows.map((v) => {
        const o = { _rid: v._rid };
        columns.forEach((col, i) => { o[col] = getters[i](v); });
        return o;
      });
      // Result cap (F13): rows past RESULT_CAP are counted, not shipped.
      const truncated = projected.length > RESULT_CAP;
      return {
        columns,
        rows: truncated ? projected.slice(0, RESULT_CAP) : projected,
        rowCount: projected.length,
        scannedRows,
        ...(truncated ? { truncated: true, cap: RESULT_CAP } : {}),
      };
    }
    if (plan.verb === "INSERT") {
      if (c.readOnly) return { error: "connection is read-only" };
      // Multi-row INSERT is all-or-nothing: every row is type-checked
      // before any row lands (statement semantics, S3's rule at scale).
      const built = [];
      for (let gi = 0; gi < plan.rowVals.length; gi++) {
        const vals = {};
        plan.cols.forEach((col, i) => { vals[col] = plan.rowVals[gi][i]; });
        const checked = buildRowChecked(ds, vals);
        if (checked.error) {
          return {
            error: plan.rowVals.length > 1 ? `row ${gi + 1}: ${checked.error}` : checked.error,
            position: sql.toLowerCase().indexOf(checked.error.match(/column "([^"]+)"/)?.[1]?.toLowerCase() || ""),
          };
        }
        const pkError = dbPkCheck(ds, checked.row, [...ds.rows, ...built]);
        if (pkError) {
          return {
            error: plan.rowVals.length > 1 ? `row ${gi + 1}: ${pkError}` : pkError,
            position: sql.toLowerCase().indexOf(dbPkColumns(ds)[0]?.name.toLowerCase() || ""),
          };
        }
        built.push(checked.row);
      }
      for (const row of built) { row._rid = ++ds.rowSeq; ds.rows.push(row); }
      return { columns: [], rows: [], rowCount: built.length, affected: built.length, op: "INSERT" };
    }
    if (plan.verb === "UPDATE") {
      if (c.readOnly) return { error: "connection is read-only" };
      // Validate + coerce every SET before touching a row: an unknown
      // column or a wrong-typed value fails the whole statement (S3).
      const coerced = [];
      for (const set of plan.sets) {
        const col = ds.columns.find((cl) => cl.name === set.col);
        if (!col) return { error: `column "${set.col}" does not exist on dataset "${ds.name}"`, position: sql.toLowerCase().indexOf(set.col.toLowerCase()) };
        const chk = coerceCellStrict(col.type, set.val);
        if (chk.error) return { error: `column "${dbScrubText(col.name)}" expects ${col.type} — the value was refused and nothing was written`, position: sql.toLowerCase().indexOf(col.name.toLowerCase()) };
        coerced.push({ name: col.name, value: chk.value });
      }
      // A pk SET is validated against the post-update state
      // before any row moves: collapsing several rows onto one
      // pk, or onto an untouched row's pk, refuses atomically.
      if (coerced.some((set) => dbPkColumns(ds).some((c) => c.name === set.name))) {
        const matched = ds.rows.filter((r) => rowMatches(r, plan.where));
        const untouched = ds.rows.filter((r) => !matched.includes(r));
        const candidates = matched.map((r) => {
          const cand = { ...r };
          for (const set of coerced) cand[set.name] = set.value;
          return cand;
        });
        for (let i = 0; i < candidates.length; i++) {
          const pkError = dbPkCheck(ds, candidates[i],
            [...untouched, ...candidates.filter((_, j) => j !== i)]);
          if (pkError) return { error: pkError, position: sql.toLowerCase().indexOf(dbPkColumns(ds)[0]?.name.toLowerCase() || "") };
        }
      }
      let affected = 0;
      for (const r of ds.rows) {
        if (rowMatches(r, plan.where)) {
          for (const set of coerced) r[set.name] = set.value;
          affected++;
        }
      }
      return { columns: [], rows: [], rowCount: 0, affected, op: "UPDATE" };
    }
    if (plan.verb === "DELETE") {
      if (c.readOnly) return { error: "connection is read-only" };
      const before = ds.rows.length;
      ds.rows = ds.rows.filter((r) => !rowMatches(r, plan.where));
      return { columns: [], rows: [], rowCount: 0, affected: before - ds.rows.length, op: "DELETE" };
    }
    return { error: "unhandled statement" };
  }

  // ── query-run: live execution against a connected (in-memory) DB ──────

  registerLensAction("database", "query-run", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (typeof params.sql !== "string" || !params.sql.trim()) return { ok: false, error: "sql required" };
    const sql = params.sql.trim();
    if (dbIsAnon(ctx)) {
      // Guests may read the platform dtus table only; no legacy bucket,
      // no writes, no history slip.
      if (!/^SELECT\b/i.test(sql) && !/^EXPLAIN\b/i.test(sql)) return { ok: false, error: "sign in to run anything but a read-only SELECT" };
      const shell = { id: "workspace", name: "Workspace", datasets: [], readOnly: true, ephemeral: true };
      const t0g = Date.now();
      let resG;
      try { resG = runSqlOnConnection(shell, sql, { allowDestructive: false }); }
      catch (e) { resG = { error: e instanceof Error ? e.message : "query failed" }; }
      if (resG.onCopy) {
        return runSelectOnCopy(shell, sql).then((r) => r.error
          ? { ok: true, result: { error: r.error, durationMs: Date.now() - t0g, success: false } }
          : { ok: true, result: { columns: r.columns || [], rows: r.rows || [], rowCount: r.rowCount || 0, affected: null, op: r.op || "SELECT", durationMs: Date.now() - t0g, success: true } });
      }
      if (resG.error || resG.needsConfirm) return { ok: true, result: { error: dbScrubText(resG.error || "statement refused"), durationMs: Date.now() - t0g, success: false } };
      return { ok: true, result: { columns: resG.columns || [], rows: resG.rows || [], rowCount: resG.rowCount || 0, affected: null, op: resG.op || "SELECT", durationMs: Date.now() - t0g, success: true } };
    }
    const c = resolveConnection(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    // DBX-4: a remote Postgres connection executes against the real
    // server (read-only path, async branch). Workspace connections
    // keep the synchronous engine below, unchanged.
    if (dbIsRemotePostgres(c) && process.env.CONCORD_DB_REMOTE_DIAL === "1") return dbRemoteQuery(ctx, s, c, sql);
    const t0 = Date.now();
    let res;
    try { res = runSqlOnConnection(c, sql, { allowDestructive: params.confirmDestructive === true }); }
    catch (e) { res = { error: e instanceof Error ? e.message : "query failed" }; }
    if (res.onCopy) return runSelectOnCopy(c, sql).then((r) => finishQueryRun(s, ctx, c, sql, r, t0));
    return finishQueryRun(s, ctx, c, sql, res, t0);
  });

  // Records the run in history and shapes the answer.
  function finishQueryRun(s, ctx, c, sql, res, t0) {
    const durationMs = Date.now() - t0;
    c.lastUsedAt = new Date().toISOString();
    if (res.needsConfirm) {
      // Not an execution: nothing ran, so nothing is written to history.
      return { ok: true, result: { success: false, needsConfirm: true, destructive: res.destructive, error: res.error, durationMs } };
    }
    // record history
    const hist = dbHist(s, dbActor(ctx));
    const entry = {
      id: dbId("h"), connectionId: c.id, connectionName: dbProjText(c.name, 120),
      sql: (res.error ? dbMaskSqlLiterals(sql) : dbScrubText(sql)).slice(0, 1000), durationMs,
      rowCount: res.error ? 0 : (res.affected != null ? res.affected : res.rowCount || 0),
      success: !res.error, error: res.error ? dbScrubText(res.error).slice(0, 500) : null,
      at: new Date().toISOString(),
    };
    hist.unshift(entry);
    if (hist.length > 200) hist.length = 200;
    saveDatabase();
    if (res.error) return { ok: true, result: { error: dbScrubText(res.position != null ? `${res.error} (at character ${res.position})` : res.error), position: res.position ?? null, durationMs, success: false } };
    return {
      ok: true,
      result: {
        columns: res.columns || [], rows: res.rows || [],
        rowCount: res.rowCount || 0, affected: res.affected ?? null,
        op: res.op || "SELECT", durationMs, success: true,
        ...(res.explain ? { explain: res.explain } : {}),
        ...(res.truncated ? { truncated: true, cap: res.cap } : {}),
        ...(res.engine ? { engine: res.engine, editable: res.editable !== false } : {}),
      },
    };
  }

  // ── query-explain: EXPLAIN / query-plan visualization ─────────────────

  registerLensAction("database", "query-explain", (ctx, _a, params = {}) => {
  try {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (typeof params.sql !== "string" || !params.sql.trim()) return { ok: false, error: "sql required" };
    const sql = params.sql.trim();
    const c = dbIsAnon(ctx)
      ? { id: "workspace", name: "Workspace", datasets: [], readOnly: true, ephemeral: true }
      : resolveConnection(s, ctx, params.connectionId);
    if (!c) return { ok: false, error: "connection not found" };
    // DBX-4: the explain planner reads the workspace store. Against a
    // remote connection its plan would describe the wrong database —
    // refuse honestly and point at the path that works.
    if (dbIsRemotePostgres(c)) return { ok: true, result: { error: "Explain reads the workspace copy of a connection, so it cannot plan a remote server's query. Run EXPLAIN as a query instead — the remote query path executes it read-only.", estimateBasis: "no estimate is made for a remote connection — the workspace planner would describe the wrong database" } };
    const plan = parseSql(sql);
    if (plan.error) return { ok: true, result: { error: dbScrubText(plan.error) } };
    const ex = buildExplainResult(c, plan);
    if (ex.error) return { ok: true, result: { error: dbScrubText(ex.error) } };
    return { ok: true, result: ex };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});

  // ── query-history: persisted live-execution log ───────────────────────

  registerLensAction("database", "query-history", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (params.limit != null && (typeof params.limit !== "number" || !Number.isInteger(params.limit) || params.limit < 1 || params.limit > 200)) {
      return { ok: false, error: "limit must be an integer between 1 and 200" };
    }
    let hist = dbIsAnon(ctx) ? [] : dbHist(s, dbActor(ctx));
    if (params.connectionId) hist = hist.filter((h) => h.connectionId === params.connectionId);
    const limit = params.limit ?? 50;
    return { ok: true, result: { history: hist.slice(0, limit).map(dbHistProj), count: hist.length } };
  });

  registerLensAction("database", "history-clear", (ctx, _a, _params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to clear history" };
    s.history.set(dbActor(ctx), []);
    saveDatabase();
    return { ok: true, result: { cleared: true } };
  });

  // ── query-export: CSV / JSON serialization of a result set ────────────

  registerLensAction("database", "query-export", (ctx, _a, params = {}) => {
    if (!Array.isArray(params.columns) || params.columns.some((c) => typeof c !== "string" || !c)) return { ok: false, error: "columns must be a list of column names" };
    if (!Array.isArray(params.rows)) return { ok: false, error: "rows must be a list" };
    if (params.rows.length > 10000) return { ok: false, error: "export is limited to 10000 rows" };
    if (params.format != null && !["csv", "json"].includes(params.format)) return { ok: false, error: "format must be csv or json" };
    const columns = params.columns;
    let maskedValues = 0;
    const rows = params.rows.map((r) => {
      const o = {};
      for (const col of columns) { const m = dbMaskCell(col, r?.[col] ?? null); if (m.masked) maskedValues++; o[col] = m.value; }
      return o;
    });
    const format = params.format ?? "csv";
    if (columns.length === 0) return { ok: false, error: "columns required" };
    if (format === "json") {
      const slim = rows.map((r) => {
        const o = {};
        for (const col of columns) o[col] = r?.[col] ?? null;
        return o;
      });
      return { ok: true, result: { format: "json", content: JSON.stringify(slim, null, 2), rowCount: slim.length, maskedValues } };
    }
    const esc = (v) => {
      const str = v == null ? "" : String(v);
      return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const lines = [columns.map(esc).join(",")];
    for (const r of rows) lines.push(columns.map((col) => esc(r?.[col])).join(","));
    return { ok: true, result: { format: "csv", content: lines.join("\n"), rowCount: rows.length, maskedValues } };
  });

  // ── sql-autocomplete: schema-aware completion suggestions ─────────────

  registerLensAction("database", "sql-autocomplete", (ctx, _a, params = {}) => {
  try {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    const c = dbIsAnon(ctx) ? null : findConn(s, ctx, params.connectionId);
    if (params.prefix != null && typeof params.prefix !== "string") return { ok: false, error: "prefix must be text" };
    const prefix = String(params.prefix || "").toLowerCase();
    const KEYWORDS = [
      "SELECT", "FROM", "WHERE", "ORDER BY", "LIMIT", "INSERT INTO", "VALUES",
      "UPDATE", "SET", "DELETE FROM", "AND", "OR", "LIKE", "COUNT(*)", "ASC", "DESC",
    ];
    const suggestions = [];
    for (const k of KEYWORDS) {
      if (!prefix || k.toLowerCase().startsWith(prefix)) suggestions.push({ value: k, kind: "keyword" });
    }
    if (c) {
      for (const ds of c.datasets) {
        if (!prefix || ds.name.toLowerCase().startsWith(prefix)) suggestions.push({ value: ds.name, kind: "table" });
        for (const col of ds.columns) {
          if (!prefix || col.name.toLowerCase().startsWith(prefix)) {
            suggestions.push({ value: col.name, kind: "column", table: ds.name, type: col.type });
          }
        }
      }
    }
    return { ok: true, result: { suggestions: suggestions.slice(0, 40), count: suggestions.length } };
    } catch (e) { return { ok: false, error: "handler_error", message: String(e?.message || e) }; }
});
  // ── The Card Index board (approved look 2026-12-22) ─────────────────
  // One aggregate read for the catalogue-drawer surface. Connections
  // are shown BY NAME ONLY: host, username, database, port and any
  // credential material never leave the server on this board (the
  // concept's rule — "Credentials are stored securely and never shown
  // here"). Monitoring derives from the actor's real query history;
  // index advice checks existing indexes before recommending one.
  function cardAdvice(s, ctx) {
    if (dbIsAnon(ctx)) return [];
    const out = [];
    const seen = new Set();
    for (const h of dbHist(s, dbActor(ctx))) {
      if (!h.success) continue;
      const conn = findConn(s, ctx, h.connectionId);
      if (!conn) continue;
      const sql = String(h.sql || "");
      const from = sql.match(/\bFROM\s+([A-Za-z_][A-Za-z0-9_]*)/i);
      if (!from) continue;
      const ds = conn.datasets.find((d) => d.name.toLowerCase() === from[1].toLowerCase());
      if (!ds) continue;
      const cols = [];
      const where = sql.match(/\bWHERE\s+(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z_][A-Za-z0-9_]*)/i);
      if (where) cols.push({ column: where[1], reason: "filtered in a WHERE clause in your history" });
      const order = sql.match(/\bORDER\s+BY\s+(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z_][A-Za-z0-9_]*)/i);
      if (order) cols.push({ column: order[1], reason: "sorted in an ORDER BY in your history" });
      for (const { column, reason } of cols) {
        const col = ds.columns.find((cl) => cl.name.toLowerCase() === column.toLowerCase());
        if (!col) continue;
        const key = `${conn.id}:${ds.name}:${col.name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const existing = (conn.indexes || []).some((x) => x.name === `idx_${ds.name}_${col.name}`);
        out.push({
          connectionId: dbProjId(conn.id), connectionName: dbProjText(conn.name, 120),
          dataset: dbProjText(ds.name, 120), column: dbProjText(col.name, 120), reason, existing,
          note: existing
            ? `idx_${ds.name}_${col.name} already exists — no new index advised.`
            : `No index on ${ds.name}.${col.name} yet.`,
        });
      }
    }
    return out.slice(0, 12);
  }
  function cardBoard(s, ctx) {
    const actor = dbActor(ctx);
    if (dbIsAnon(ctx)) {
      return {
        viewer: { signedIn: false },
        counts: { connections: 0, datasets: 0, rows: 0, schemas: 0, schemaTables: 0, relations: 0, indexes: 0, history: 0 },
        connections: [], schemas: [], history: [], advice: [],
        monitoring: { total: 0, success: 0, failed: 0, avgDurationMs: null, slow: [], byDay: [], lastRunAt: null },
      };
    }
    const conns = dbConns(s, actor);
    const schemas = dbSchemas(s, actor);
    const hist = dbHist(s, actor);
    const connections = conns.map((c) => ({
      id: dbProjId(c.id), name: dbProjText(c.name, 120), engine: dbProjText(c.engine, 40), readOnly: c.readOnly === true,
      hasPassword: !!c.passwordEnc,
      datasetCount: dbArr(c.datasets).length,
      rowTotal: dbArr(c.datasets).reduce((n, d) => n + dbArr(d.rows).length, 0),
      createdAt: dbProjText(c.createdAt, 60) || null, lastUsedAt: dbProjText(c.lastUsedAt, 60) || null,
      datasets: dbArr(c.datasets).map(dbDatasetProj),
      relations: dbArr(c.relations).map(dbRelProj),
      indexes: dbArr(c.indexes).map(dbIndexProj),
    }));
    const success = hist.filter((h) => h.success).length;
    const byDay = [];
    for (let i = 6; i >= 0; i--) {
      const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      const entries = hist.filter((h) => String(h.at || "").slice(0, 10) === day);
      byDay.push({ date: day, count: entries.length, failed: entries.filter((h) => !h.success).length });
    }
    return {
      viewer: { signedIn: true },
      counts: {
        connections: conns.length,
        datasets: connections.reduce((n, c) => n + c.datasetCount, 0),
        rows: connections.reduce((n, c) => n + c.rowTotal, 0),
        schemas: schemas.length,
        schemaTables: schemas.reduce((n, sc) => n + dbArr(sc.tables).length, 0),
        relations: connections.reduce((n, c) => n + c.relations.length, 0)
          + schemas.reduce((n, sc) => n + dbArr(sc.relations).length, 0),
        indexes: connections.reduce((n, c) => n + c.indexes.length, 0),
        history: hist.length,
      },
      connections,
      schemas: schemas.map(dbSchemaProj),
      history: hist.slice(0, 50).map(dbHistProj),
      advice: cardAdvice(s, ctx),
      monitoring: {
        total: hist.length, success, failed: hist.length - success,
        avgDurationMs: hist.length ? Math.round(hist.reduce((n, h) => n + dbProjCount(h.durationMs), 0) / hist.length) : null,
        slow: [...hist].sort((a, b) => dbProjCount(b.durationMs) - dbProjCount(a.durationMs)).slice(0, 5)
          .map((h) => ({ id: dbProjId(h.id), sql: dbScrubText(h.sql), durationMs: dbProjCount(h.durationMs), rowCount: dbProjCount(h.rowCount), success: h.success === true, at: dbProjText(h.at, 60) || null })),
        byDay,
        lastRunAt: dbProjText(hist[0]?.at, 60) || null,
      },
    };
  }

  registerLensAction("database", "cardindex-board", (ctx) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    return { ok: true, result: cardBoard(s, ctx) };
  });

  registerLensAction("database", "cardindex-export", (ctx) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to export your card index" };
    let maskedValues = 0;
    const payload = {
      kind: "concord-card-index", version: 1, exportedAt: new Date().toISOString(),
      provenance: "Card index exported from Concord Database. Connection hosts, usernames and credentials are never included; sensitive-named columns and secret-shaped values are masked; datasets carry their rows, designer schemas carry tables and relations.",
      connections: dbConns(s, dbActor(ctx)).map((c) => ({
        name: dbProjText(c.name, 120), engine: dbProjText(c.engine, 40), readOnly: c.readOnly === true,
        datasets: dbArr(c.datasets).map((d) => ({
          name: dbProjText(d.name, 120), columns: dbArr(d.columns).map((col) => ({ name: dbProjText(col.name, 120), type: COL_TYPES.includes(col.type) ? col.type : "text", ...(col.pk ? { pk: true } : {}) })),
          rows: dbArr(d.rows).map((r) => {
            const o = {};
            for (const col of dbArr(d.columns)) { const m = dbMaskCell(col.name, r?.[col.name] ?? null); if (m.masked) maskedValues++; o[dbProjText(col.name, 120)] = m.value; }
            return o;
          }),
        })),
        relations: dbArr(c.relations).map((r) => ({ fromDataset: dbProjText(r.fromDataset, 120), fromColumn: dbProjText(r.fromColumn, 120), toDataset: dbProjText(r.toDataset, 120), toColumn: dbProjText(r.toColumn, 120) })),
        indexes: dbArr(c.indexes).map((x) => ({ name: dbProjText(x.name, 160), dataset: dbProjText(x.dataset, 120), columns: dbArr(x.columns).filter((col) => typeof col === "string").map((col) => dbProjText(col, 120)) })),
      })),
      schemas: dbSchemas(s, dbActor(ctx)).map((sc) => ({
        name: dbProjText(sc.name, 160),
        tables: dbArr(sc.tables).map((tb) => ({ name: dbProjText(tb.name, 120), columns: dbArr(tb.columns).map((col) => ({ name: dbProjText(col.name, 120), type: COL_TYPES.includes(col.type) ? col.type : "text", pk: !!col.pk, nullable: col.nullable !== false, fk: !!col.fk, references: col.references ? dbScrubText(col.references).slice(0, 130) : null })) })),
        relations: dbArr(sc.relations).map((r) => ({ fromTable: dbProjText(r.fromTable, 120), fromColumn: dbProjText(r.fromColumn, 120), toTable: dbProjText(r.toTable, 120), toColumn: dbProjText(r.toColumn, 120), kind: dbProjText(r.kind, 40) })),
      })),
    };
    return { ok: true, result: { filename: "card-index.json", content: JSON.stringify(payload), maskedValues, note: `Card index exported — hosts, usernames and credentials are never included${maskedValues ? `; ${maskedValues} sensitive value(s) masked` : ""}.` } };
  });

  registerLensAction("database", "cardindex-import", (ctx, _a, params = {}) => {
    const s = getDbStore(); if (!s) return { ok: false, error: "STATE unavailable" };
    if (dbIsAnon(ctx)) return { ok: false, error: "sign in to import a card index" };
    if (typeof params.content !== "string") return { ok: false, error: "import content must be text" };
    let payload;
    try { payload = JSON.parse(params.content); } catch { return { ok: false, error: "import file is not valid JSON" }; }
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.kind !== "concord-card-index") return { ok: false, error: "not a Concord card-index file" };
    const pConns = payload.connections ?? [];
    const pSchemas = payload.schemas ?? [];
    if (!Array.isArray(pConns) || !Array.isArray(pSchemas)) return { ok: false, error: "connections and schemas must be lists" };
    // Over-cap sections refuse the whole import before anything mutates —
    // never silently truncate. Counts below reconcile to the payload.
    if (pConns.length > 50) return { ok: false, error: `import is limited to 50 connections (got ${pConns.length}) — nothing imported` };
    if (pSchemas.length > 50) return { ok: false, error: `import is limited to 50 schemas (got ${pSchemas.length}) — nothing imported` };
    for (const pc of pConns) {
      if (!pc || typeof pc !== "object") continue;
      const ds = pc.datasets ?? [];
      if (!Array.isArray(ds)) return { ok: false, error: "connection datasets must be a list — nothing imported" };
      if (ds.length > 200) return { ok: false, error: `import is limited to 200 datasets per connection (got ${ds.length}) — nothing imported` };
      for (const pd of ds) {
        const rows = pd?.rows ?? [];
        if (!Array.isArray(rows)) return { ok: false, error: "dataset rows must be a list — nothing imported" };
        if (rows.length > 5000) return { ok: false, error: `import is limited to 5000 rows per dataset (got ${rows.length}) — nothing imported` };
      }
      for (const k of ["relations", "indexes"]) {
        const v = pc[k] ?? [];
        if (!Array.isArray(v) || v.length > 200) return { ok: false, error: `import is limited to 200 ${k} per connection — nothing imported` };
      }
    }
    for (const ps of pSchemas) {
      if (!ps || typeof ps !== "object") continue;
      const tables = ps.tables ?? [];
      if (!Array.isArray(tables) || tables.length > 200) return { ok: false, error: "import is limited to 200 tables per schema — nothing imported" };
      const rels = ps.relations ?? [];
      if (!Array.isArray(rels) || rels.length > 200) return { ok: false, error: "import is limited to 200 relations per schema — nothing imported" };
    }
    const added = {
      connections: 0, connectionsSkipped: 0, datasets: 0, datasetsSkipped: 0,
      schemas: 0, schemasSkipped: 0, rows: 0, rejectedRows: 0,
      relations: 0, relationsSkipped: 0, indexes: 0, indexesSkipped: 0,
    };
    const mine = dbConns(s, dbActor(ctx));
    for (const pc of pConns) {
      // Allowlist only: host/username/credentials in a payload never land.
      const nameR = dbStrictStr(pc?.name, 80, "connection name");
      const engineOk = pc?.engine == null || ["sqlite", "postgresql", "mysql", "in-memory"].includes(pc.engine);
      const readOnlyOk = pc?.readOnly == null || typeof pc.readOnly === "boolean";
      if (!pc || typeof pc !== "object" || nameR.error || !nameR.value || !engineOk || !readOnlyOk) {
        added.connectionsSkipped++;
        added.datasetsSkipped += Array.isArray(pc?.datasets) ? pc.datasets.length : 0;
        continue;
      }
      const name = nameR.value;
      let conn = mine.find((c) => c.name.toLowerCase() === name.toLowerCase());
      const isNew = !conn;
      if (!conn) {
        conn = {
          id: dbId("conn"), name, engine: pc.engine ?? "in-memory",
          host: "local", port: null, database: name, username: "", passwordEnc: null,
          readOnly: pc.readOnly !== false, relations: [], indexes: [], color: "#1E3A5F",
          datasets: [], createdAt: new Date().toISOString(), lastUsedAt: null,
        };
        mine.push(conn);
        added.connections++;
      }
      if (!Array.isArray(conn.relations)) conn.relations = [];
      if (!Array.isArray(conn.indexes)) conn.indexes = [];
      for (const pd of pc.datasets ?? []) {
        const dsName = typeof pd?.name === "string" ? dbIdent(pd.name, 64) : "";
        const rawCols = pd?.columns ?? [];
        const colsOk = Array.isArray(rawCols) && rawCols.every((col) =>
          col && typeof col === "object" && typeof col.name === "string" && dbIdent(col.name, 64)
          && (col.type == null || COL_TYPES.includes(col.type)));
        let columns = colsOk
          ? rawCols.map((col) => ({ name: dbIdent(col.name, 64), type: col.type ?? "text", ...(col.pk === true ? { pk: true } : {}) }))
          : [];
        const dupCols = new Set(columns.map((c) => c.name)).size !== columns.length;
        if (!dsName || !colsOk || dupCols || conn.datasets.some((d) => d.name === dsName)
          || (!isNew && conn.readOnly)) {
          added.datasetsSkipped++;
          continue;
        }
        if (columns.length === 0) columns = [{ name: "id", type: "integer", pk: true }];
        // Same leading-integer-id primary-key convention as
        // dataset-create / CSV import, even when the payload
        // omits the pk flag.
        if (columns[0].name === "id" && columns[0].type === "integer") columns[0].pk = true;
        const ds = { id: dbId("ds"), name: dsName, columns, rows: [], rowSeq: 0, x: 40, y: 40 };
        for (const raw of pd.rows ?? []) {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) { added.rejectedRows++; continue; }
          const unknown = Object.keys(raw).filter((k) => !ds.columns.some((cl) => cl.name === k));
          if (unknown.length) { added.rejectedRows++; continue; }
          const checked = buildRowChecked(ds, raw);
          if (checked.error) { added.rejectedRows++; continue; }
          if (dbPkCheck(ds, checked.row, ds.rows)) { added.rejectedRows++; continue; }
          checked.row._rid = ++ds.rowSeq;
          ds.rows.push(checked.row);
          added.rows++;
        }
        conn.datasets.push(ds);
        added.datasets++;
      }
      for (const pr of pc.relations ?? []) {
        if (!isNew && conn.readOnly) { added.relationsSkipped++; continue; }
        const from = conn.datasets.find((d) => d.name === pr?.fromDataset);
        const to = conn.datasets.find((d) => d.name === pr?.toDataset);
        if (!from || !to
          || !from.columns.some((cl) => cl.name === pr.fromColumn)
          || !to.columns.some((cl) => cl.name === pr.toColumn)
          || conn.relations.some((r) => r.fromDataset === from.name && r.fromColumn === pr.fromColumn && r.toDataset === to.name && r.toColumn === pr.toColumn)) {
          added.relationsSkipped++;
          continue;
        }
        conn.relations.push({ id: dbId("drel"), fromDataset: from.name, fromColumn: String(pr.fromColumn), toDataset: to.name, toColumn: String(pr.toColumn) });
        added.relations++;
      }
      for (const px of pc.indexes ?? []) {
        if (!isNew && conn.readOnly) { added.indexesSkipped++; continue; }
        const ds = conn.datasets.find((d) => d.name === px?.dataset);
        const column = Array.isArray(px?.columns) ? String(px.columns[0] || "") : "";
        const ixName = ds ? `idx_${ds.name}_${column}` : "";
        if (!ds || !ds.columns.some((cl) => cl.name === column)
          || conn.indexes.some((x) => x.name === ixName)) {
          added.indexesSkipped++;
          continue;
        }
        conn.indexes.push({
          id: dbId("idx"), name: ixName, dataset: ds.name, columns: [column],
          unique: false, type: "btree",
          sizeBytes: Buffer.byteLength(JSON.stringify(ds.rows.map((r) => r[column] ?? null))),
          rowCount: ds.rows.length, createdAt: new Date().toISOString(),
        });
        added.indexes++;
      }
    }
    const mySchemas = dbSchemas(s, dbActor(ctx));
    for (const ps of pSchemas) {
      const nameR = dbStrictStr(ps?.name, 120, "schema name");
      if (!ps || typeof ps !== "object" || nameR.error || !nameR.value
        || mySchemas.some((sc) => sc.name.toLowerCase() === nameR.value.toLowerCase())) {
        added.schemasSkipped++;
        continue;
      }
      const tables = [];
      const seenTables = new Set();
      for (const t of ps.tables ?? []) {
        const tName = typeof t?.name === "string" ? dbIdent(t.name, 64) : "";
        if (!tName || seenTables.has(tName)) continue;
        seenTables.add(tName);
        const cols = [];
        const seenCols = new Set();
        for (const col of Array.isArray(t.columns) ? t.columns : []) {
          const cName = typeof col?.name === "string" ? dbIdent(col.name, 64) : "";
          if (!cName || seenCols.has(cName)) continue;
          seenCols.add(cName);
          cols.push({
            id: dbId("col"), name: cName,
            type: COL_TYPES.includes(col.type) ? col.type : "text",
            pk: col.pk === true, nullable: col.nullable !== false, fk: col.fk === true,
            references: typeof col.references === "string" ? dbScrubText(col.references).slice(0, 130) || null : null,
          });
        }
        tables.push({ id: dbId("tbl"), name: tName, columns: cols });
      }
      const relations = [];
      for (const r of ps.relations ?? []) {
        const fromT = tables.find((t) => t.name === dbIdent(r?.fromTable, 64));
        const toT = tables.find((t) => t.name === dbIdent(r?.toTable, 64));
        const fromColumn = dbIdent(r?.fromColumn, 64);
        const toColumn = dbIdent(r?.toColumn, 64) || "id";
        if (!fromT || !toT
          || !fromT.columns.some((c) => c.name === fromColumn)
          || !toT.columns.some((c) => c.name === toColumn)) {
          added.relationsSkipped++;
          continue;
        }
        relations.push({
          id: dbId("rel"), fromTable: fromT.name, fromColumn, toTable: toT.name, toColumn,
          kind: ["one_to_one", "one_to_many", "many_to_many"].includes(r.kind) ? r.kind : "one_to_many",
        });
        added.relations++;
      }
      mySchemas.push({ id: dbId("sc"), name: nameR.value, createdAt: new Date().toISOString(), tables, relations });
      added.schemas++;
    }
    saveDatabase();
    const total = added.connections + added.datasets + added.schemas;
    const skipped = added.connectionsSkipped + added.datasetsSkipped + added.schemasSkipped;
    return {
      ok: true,
      result: {
        added, deduped: total === 0, board: cardBoard(s, ctx),
        note: total === 0
          ? "Same card index already filed — nothing duplicated."
          : `Filed ${added.datasets} dataset(s), ${added.schemas} schema(s), ${added.rows} row(s)${added.rejectedRows ? `; ${added.rejectedRows} row(s) rejected (type or primary key)` : ""}${skipped ? `; ${skipped} item(s) skipped (already filed or invalid)` : ""}. Imported connections carry no host or credentials.`,
      },
    };
  });

}
