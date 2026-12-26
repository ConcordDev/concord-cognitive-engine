using System;
using System.Globalization;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// Pass 2 slice consumers of the concordia:system path. Each one
    /// builds its request from real player/world/panel state, applies
    /// the response to a client model line/raw body the HUD and panels
    /// render, and surfaces refusal/offline by name. Nothing here
    /// invents a success: flag-off and no_gateway lines say so, and
    /// raw server bodies are kept verbatim beside every summary.
    /// Money off: storefront intent is record-only; vendor quote moves
    /// nothing (Sparks buy stays the existing REST route in the panel).
    /// </summary>
    public static class ConcordiaSystemConsumers
    {
        public static string VendorLine { get; private set; } = "vendors: not fetched";
        public static string VendorRaw { get; private set; } = "";
        public static string StorefrontLine { get; private set; } = "storefronts: not fetched";
        public static string StorefrontRaw { get; private set; } = "";
        public static string QuestLine { get; private set; } = "quests: not fetched";
        public static string QuestRaw { get; private set; } = "";
        public static string CombatLine { get; private set; } = "combat systems: idle";
        public static string RestLine { get; private set; } = "rest-retry: idle";
        public static string PlayerLine { get; private set; } = "player state: not resumed yet";
        static bool _everReady;

        public static string SystemLine =>
            ConcordiaSystemClient.CatalogLine + " · "
            + (ConcordiaSystemClient.LastResult != null
                ? ConcordiaSystemClient.LastResult.Line : "no system call yet");

        /// <summary>Connection HUD model: real socket/hello state plus
        /// the last system outcome. No invented latency.</summary>
        public static string ConnectionLine
        {
            get
            {
                var c = ConcordClient.Live;
                bool open = c != null && c.Connected;
                bool ready = c != null && c.Ready;
                if (ready) _everReady = true;
                var state = ConnectionHud.Derive(open, ready, _everReady);
                var label = ConnectionHud.Label(state,
                    c != null ? c.WorldId : null, ConcordClient.LastReason);
                if (!ConcordiaSystemClient.MasterOn)
                    return label + " · systems flag_off";
                var last = ConcordiaSystemClient.LastResult;
                return label + " · systems "
                    + (last == null ? "idle" : last.Line);
            }
        }

        static int Count(string raw, string needle)
        {
            if (string.IsNullOrEmpty(raw)) return 0;
            int n = 0, i = 0;
            while ((i = raw.IndexOf(needle, i, StringComparison.Ordinal)) >= 0)
            { n++; i += needle.Length; }
            return n;
        }

        static string Str(string raw, string key)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            var m = Regex.Match(raw, "\"" + key + "\"\\s*:\\s*\"([^\"]*)\"");
            return m.Success ? m.Groups[1].Value : "";
        }

        static string Num(string raw, string key)
        {
            if (string.IsNullOrEmpty(raw)) return "";
            var m = Regex.Match(raw, "\"" + key + "\"\\s*:\\s*(-?[0-9]+(\\.[0-9]+)?)");
            return m.Success ? m.Groups[1].Value : "";
        }

        static string Esc(string s) => ConcordiaSystemClient.Escape(s ?? "");
        static string F(float v) => v.ToString("R", CultureInfo.InvariantCulture);

        /// <summary>Hello/reconnect entry: catalog first, then the
        /// slice fetches whose flags are on. Flag-off master = lines
        /// name flag_off and nothing is sent (legacy hello untouched).</summary>
        public static async Task OnHello()
        {
            RefreshPlayerLine();
            if (!ConcordiaSystemClient.MasterOn)
            {
                VendorLine = "vendors: flag_off (legacy panel path)";
                StorefrontLine = "storefronts: flag_off (legacy panel path)";
                QuestLine = "quests: flag_off";
                return;
            }
            await ConcordiaSystemClient.FetchCatalog();
            await RefreshVendor();
            await RefreshStorefront("");
            await FetchQuestJournal();
            RefreshPlayerLine();
        }

        /// <summary>Player state / reconnect resume model, from the
        /// real hello + player:state ack state (P0-23 / MU-06).</summary>
        public static void RefreshPlayerLine()
        {
            var c = ConcordClient.Live;
            if (c == null || !c.Ready)
            {
                PlayerLine = "player state: no_gateway (not resumed)";
                return;
            }
            var ack = PlayerStateSync.LastAck;
            var anchor = ack != null && ack.state != null && ack.state.position != null
                ? "anchor " + ack.state.worldId + " ("
                  + ack.state.position.x.ToString("F1", CultureInfo.InvariantCulture) + ","
                  + ack.state.position.z.ToString("F1", CultureInfo.InvariantCulture) + ")"
                : (ack != null && !string.IsNullOrEmpty(ack.fallback)
                    ? "fallback " + ack.fallback : "anchor pending");
            PlayerLine = "player state: " + (c.LastHelloResumed ? "resumed" : "fresh hello")
                + " · " + c.WorldId + " · " + anchor;
        }

        // ---- Vendor (CI-03) -------------------------------------------
        public static async Task<ConcordiaSystemClient.Result> RefreshVendor()
        {
            var r = await ConcordiaSystemClient.Invoke(
                "hub-vendors", "catalog", ConcordiaFlags.EconVendors, "{}");
            VendorRaw = r.Ok ? r.Raw : "";
            VendorLine = r.Ok
                ? "vendors: " + Count(r.Raw, "\"inventory\"")
                  + " shops loaded (Sparks only)"
                : "vendors unavailable: " + r.Reason;
            return r;
        }

        /// <summary>Real server quote (scarcity-priced); moves nothing.
        /// The Sparks debit itself stays VendorPanel.Buy's REST route.</summary>
        public static async Task<ConcordiaSystemClient.Result> VendorQuote(
            string npcId, string itemId, int quantity)
        {
            var input = "{\"npcId\":\"" + Esc(npcId) + "\",\"itemId\":\""
                + Esc(itemId) + "\",\"quantity\":" + quantity + "}";
            var r = await ConcordiaSystemClient.Invoke(
                "hub-vendors", "quote", ConcordiaFlags.EconVendors, input);
            VendorLine = r.Ok
                ? "vendor quote: " + itemId + " x" + quantity + " = "
                  + Num(r.Raw, "totalCost") + " Sparks (not bought)"
                : "vendor quote refused: " + r.Reason;
            if (r.Ok) VendorRaw = r.Raw;
            return r;
        }

        // ---- Storefront (CI-04, money off record-only) ----------------
        public static async Task<ConcordiaSystemClient.Result> RefreshStorefront(
            string creatorId)
        {
            var input = "{\"creatorId\":\"" + Esc(creatorId) + "\",\"limit\":50}";
            var r = await ConcordiaSystemClient.Invoke(
                "creator-storefronts", "list", ConcordiaFlags.EconStores, input);
            StorefrontRaw = r.Ok ? r.Raw : "";
            StorefrontLine = r.Ok
                ? "storefronts: " + Num(r.Raw, "total")
                  + " listings (money off: intent only)"
                : "storefronts unavailable: " + r.Reason;
            return r;
        }

        /// <summary>Record-only licence intent. No buyer identity is
        /// sent; the gateway injects the authenticated user and the
        /// server looks the price up itself. Price-0 records free.</summary>
        public static async Task<ConcordiaSystemClient.Result> RecordStorefrontIntent(
            string artifactId)
        {
            var input = "{\"artifactId\":\"" + Esc(artifactId) + "\"}";
            var r = await ConcordiaSystemClient.Invoke(
                "creator-storefronts", "recordIntent", ConcordiaFlags.EconStores, input);
            StorefrontRaw = r.Raw;
            StorefrontLine = r.Ok
                ? (r.Raw.Contains("\"recordOnly\":true")
                    ? "storefront intent recorded — no coin moved (money off)"
                    : "storefront: " + Str(r.Raw, "status"))
                : "storefront intent refused: " + r.Reason;
            return r;
        }

        // ---- Quest fetch / track / report -----------------------------
        public static async Task<ConcordiaSystemClient.Result> FetchQuestJournal()
        {
            var r = await ConcordiaSystemClient.Invoke(
                "quest-journal", "journal", ConcordiaFlags.QuestJournal, "{}");
            QuestRaw = r.Ok ? r.Raw : "";
            QuestLine = r.Ok
                ? "quest journal: " + Count(r.Raw, "\"questId\"") + " entries"
                : "quest journal unavailable: " + r.Reason;
            return r;
        }

        /// <summary>Tracker line from a real journal entry + the
        /// player's actual position; server derives the line.</summary>
        public static async Task<ConcordiaSystemClient.Result> TrackQuest(
            string entryJson, Vector3 playerPos)
        {
            var entry = string.IsNullOrWhiteSpace(entryJson) ? "{}" : entryJson.Trim();
            var input = "{\"entry\":" + entry + ",\"playerPos\":{\"x\":"
                + F(playerPos.x) + ",\"z\":" + F(playerPos.z) + "}}";
            var r = await ConcordiaSystemClient.Invoke(
                "quest-tracker", "track", ConcordiaFlags.QuestTracker, input);
            var line = Str(r.Raw, "line");
            QuestLine = r.Ok
                ? (line == "no-objectives-recorded"
                    ? "quest tracker: no objectives recorded — entry "
                      + "carried no objectives (typed id not in active "
                      + "quest log, or journal entry owed)"
                    : string.IsNullOrEmpty(line)
                        ? "quest tracker: tracked" : line)
                : "quest tracker refused: " + r.Reason;
            if (r.Ok) QuestRaw = r.Raw;
            return r;
        }

        /// <summary>Objective report through quest-sync authority. An
        /// advanced ack fires the existing autosave trigger exactly as
        /// the legacy quest:report ack did; replay/refusal does not.</summary>
        public static async Task<ConcordiaSystemClient.Result> ReportQuest(
            string questId, string type, string target, string reportId)
        {
            var input = "{\"questId\":\"" + Esc(questId) + "\",\"type\":\""
                + Esc(type) + "\",\"target\":\"" + Esc(target)
                + "\",\"reportId\":\"" + Esc(reportId) + "\"}";
            var r = await ConcordiaSystemClient.Invoke(
                "quest-sync", "report", "cf.quest.sync", input);
            if (r.Ok)
            {
                bool already = r.Raw.Contains("\"already\":true");
                QuestSync.OnAck(true, already, Str(r.Raw, "autosaveTrigger"),
                    Time.realtimeSinceStartupAsDouble);
                QuestLine = "quest report: " + questId + " "
                    + (already ? "already recorded" : "advanced");
                QuestRaw = r.Raw;
            }
            else QuestLine = "quest report refused: " + r.Reason;
            return r;
        }

        // ---- Combat dummy / strike ack --------------------------------
        /// <summary>One-hit-per-swing registry + combat-event ack
        /// record for a real strike on a real target. The ack is
        /// recorded, never applied to hp (P0-14 divergence, Ramaj
        /// call) — CombatLine says exactly that.</summary>
        public static async Task<ConcordiaSystemClient.Result> CombatStrike(
            string swingId, string targetId, string attackerId, float damage)
        {
            var begin = await ConcordiaSystemClient.Invoke(
                "swing-registry", "begin", ConcordiaFlags.CombatOneHitPerSwing,
                "{\"swingId\":\"" + Esc(swingId) + "\"}");
            if (!begin.Ok)
            {
                CombatLine = "swing refused: " + begin.Reason;
                return begin;
            }
            var hit = await ConcordiaSystemClient.Invoke(
                "swing-registry", "hit", ConcordiaFlags.CombatOneHitPerSwing,
                "{\"swingId\":\"" + Esc(swingId) + "\",\"targetId\":\""
                + Esc(targetId) + "\"}");
            bool accepted = hit.Ok && hit.Raw.Contains("\"accepted\":true");
            CombatLine = accepted
                ? "swing hit accepted: " + targetId + " (one per swing)"
                : "swing hit refused: " + (hit.Ok ? Str(hit.Raw, "reason") : hit.Reason);
            // Pass 4 (RE-AUDIT-3): server consumer contract is
            // combat:hit/kill + npc:attack (concordia-combat-events.js);
            // the old npc:attack:ack kind refused unconsumed-event on
            // every strike. Send the consumed kind with the real
            // strike fields; ack records applied:false, never hp.
            if (accepted)
            {
                var ack = await ConcordiaSystemClient.Invoke(
                    "combat-events", "consume", ConcordiaFlags.CombatEventConsumer,
                    "{\"kind\":\"combat:hit\",\"payload\":{\"eventId\":\""
                    + Esc(swingId) + "\",\"attackerId\":\""
                    + Esc(string.IsNullOrEmpty(attackerId)
                        ? "unity-local-guest" : attackerId)
                    + "\",\"victimId\":\"" + Esc(targetId)
                    + "\",\"damage\":" + F(Mathf.Max(0f, damage))
                    + ",\"swingId\":\"" + Esc(swingId)
                    + "\",\"accepted\":true}}");
                CombatLine += ack.Ok
                    ? " · ack recorded, not applied (P0-14)"
                    : " · ack record refused: " + ack.Reason;
            }
            else CombatLine += " · ack not recorded (hit not accepted)";
            return hit;
        }

        // ---- REST retry classification (SY-G05) -----------------------
        /// <summary>Server classification of a real ConcordRest result;
        /// the local RestRetryPolicy mirror drives the actual retry
        /// loop in ConcordRest, this keeps the two honest against
        /// each other and surfaces the decision in the HUD model.</summary>
        public static async Task<ConcordiaSystemClient.Result> ClassifyRest(
            bool ok, long status, string reason, string method, int attempt)
        {
            var input = "{\"result\":{\"ok\":" + (ok ? "true" : "false")
                + ",\"status\":" + status + ",\"reason\":\"" + Esc(reason)
                + "\"},\"method\":\"" + Esc(method) + "\",\"attempt\":"
                + attempt + "}";
            var r = await ConcordiaSystemClient.Invoke(
                "rest-retry", "classify", ConcordiaFlags.NetRestRetry, input);
            RestLine = r.Ok
                ? "rest-retry: " + (r.Raw.Contains("\"retry\":true")
                    ? "retry in " + Num(r.Raw, "delayMs") + "ms"
                    : "no retry (" + Str(r.Raw, "reason") + ")")
                : "rest-retry unavailable: " + r.Reason;
            return r;
        }
    }
}
