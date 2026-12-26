using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;

namespace Concordia
{
    /// <summary>
    /// P0-22 server-first restore: after relaunch, the sections the
    /// server owns come back by re-fetch, never from the local save
    /// (P0-21 stopped writing them there). Authority table (§2.5),
    /// endpoints verified in current server code:
    ///   wallet     GET /api/world/balances            {sparks, concordiaCredits}
    ///   inventory  GET /api/world/sim/inventory/:uid  {inventory:{items,equipped}}
    ///   quests     GET /api/worlds/:w/quests/active   {quests:[{id,title,status}]}
    ///   standing   GET /api/worlds/:w/reputation      {tier,avg_opinion,sample_size}
    /// Skills arrive over the socket (skill:progress), housing and
    /// crafted items ride their own systems; neither is faked here.
    ///
    /// Flag cf.save.serverFirst OFF: FetchAndApply refuses with
    /// reason "flag_off" and sends nothing. No session/gateway: the
    /// ConcordRest no_gateway shape propagates — {ok:false,
    /// reason:"no_gateway"} — and nothing local is touched. A section
    /// that fails keeps its reason and does not block the others;
    /// values are recorded verbatim from the server, never invented.
    /// Standing is the server's world aggregate; FactionStandingBook
    /// (per-faction local cache) is left untouched until the server
    /// sends per-faction rows — named, not smoothed.
    /// </summary>
    public static class ServerFirstRestore
    {
        public sealed class Section
        {
            public bool ok;
            public string reason;
        }

        public sealed class Report
        {
            public bool ok;
            public string reason;
            public Section wallet = new Section();
            public Section inventory = new Section();
            public Section quests = new Section();
            public Section standing = new Section();
            public long sparks;
            public long concordiaCredits;
            public List<string> inventoryItemIds = new List<string>();
            public Dictionary<string, string> equippedBySlot = new Dictionary<string, string>();
            public List<string> activeQuestIds = new List<string>();
            public string reputationTier;
            public double reputationAvgOpinion;
            public int reputationSampleSize;
        }

        public static Report LastReport { get; private set; }
        static bool _ranThisSession;

        public static void ResetForTests()
        {
            LastReport = null;
            _ranThisSession = false;
        }

        /// <summary>Called from the hello handler once userId is known.
        /// Runs at most once per session; flag off is a silent no-op
        /// there (the explicit FetchAndApply still reports flag_off).</summary>
        public static void MaybeRunOnHello()
        {
            if (_ranThisSession) return;
            if (!Aura.ConcordiaFlags.Get(Aura.ConcordiaFlags.SaveServerFirst, false)) return;
            var client = ConcordClient.Live;
            if (!client || string.IsNullOrEmpty(client.UserId)) return;
            _ranThisSession = true;
            _ = FetchAndApply(client.WorldId, client.UserId);
        }

        public static async Task<Report> FetchAndApply(string worldId, string userId)
        {
            var report = new Report();
            if (!Aura.ConcordiaFlags.Get(Aura.ConcordiaFlags.SaveServerFirst, false))
            {
                report.ok = false;
                report.reason = "flag_off";
                LastReport = report;
                return report;
            }
            if (string.IsNullOrEmpty(worldId) || string.IsNullOrEmpty(userId))
            {
                report.ok = false;
                report.reason = "no_gateway";
                LastReport = report;
                return report;
            }

            var balances = await ConcordRest.Get("/api/world/balances");
            ApplyBalances(report, balances);
            var inventory = await ConcordRest.Get(
                "/api/world/sim/inventory/" + Uri.EscapeDataString(userId));
            ApplyInventory(report, inventory);
            var quests = await ConcordRest.Get(
                "/api/worlds/" + Uri.EscapeDataString(worldId) + "/quests/active");
            ApplyQuests(report, quests);
            var standing = await ConcordRest.Get(
                "/api/worlds/" + Uri.EscapeDataString(worldId) + "/reputation");
            ApplyStanding(report, standing);

            report.ok = report.wallet.ok && report.inventory.ok
                && report.quests.ok && report.standing.ok;
            if (!report.ok)
            {
                // Offline shape first: if nothing reached a server the
                // whole report is the no_gateway refusal.
                bool anyReached = balances.status != 0 || inventory.status != 0
                    || quests.status != 0 || standing.status != 0;
                report.reason = anyReached ? "partial" : "no_gateway";
            }
            LastReport = report;
            Debug.Log("[Concordia] server-first restore ok=" + report.ok
                + (report.ok ? "" : " reason=" + report.reason)
                + " sparks=" + report.sparks
                + " items=" + report.inventoryItemIds.Count
                + " quests=" + report.activeQuestIds.Count
                + " standing=" + (report.reputationTier ?? "unknown"));
            return report;
        }

        static void Fail(Section section, ConcordRest.Result result)
        {
            section.ok = false;
            section.reason = string.IsNullOrEmpty(result.reason) ? "unreachable" : result.reason;
        }

        [Serializable] class BalancesDoc { public long sparks; public long concordiaCredits; }

        public static void ApplyBalances(Report report, ConcordRest.Result result)
        {
            if (!result.ok) { Fail(report.wallet, result); return; }
            try
            {
                var doc = JsonUtility.FromJson<BalancesDoc>(result.body);
                report.sparks = doc.sparks;
                report.concordiaCredits = doc.concordiaCredits;
                report.wallet.ok = true;
            }
            catch { report.wallet.ok = false; report.wallet.reason = "bad_body"; }
        }

        [Serializable] class ItemMeta { public string name; public string type; }
        [Serializable] class InvItem { public string id; public int quantity; public string slot; public ItemMeta metadata; }
        [Serializable] class InvDoc { public List<InvItem> items; }
        [Serializable] class InventoryDoc { public InvDoc inventory; }

        public static void ApplyInventory(Report report, ConcordRest.Result result)
        {
            if (!result.ok) { Fail(report.inventory, result); return; }
            try
            {
                var doc = JsonUtility.FromJson<InventoryDoc>(result.body);
                var items = doc?.inventory?.items ?? new List<InvItem>();
                report.equippedBySlot = ParseEquippedMap(result.body);
                report.inventoryItemIds.Clear();
                // KitBag is the client's kit cache; under server-first
                // it is rebuilt from the server answer alone.
                KitBag.Reset();
                foreach (var item in items)
                {
                    if (item == null || string.IsNullOrEmpty(item.id)) continue;
                    report.inventoryItemIds.Add(item.id);
                    KitBag.Items.Add(new KitBag.Item
                    {
                        id = item.id,
                        name = !string.IsNullOrEmpty(item.metadata?.name) ? item.metadata.name : item.id,
                        kind = !string.IsNullOrEmpty(item.metadata?.type) ? item.metadata.type
                            : (!string.IsNullOrEmpty(item.slot) ? item.slot : "item"),
                        stem = item.id,
                    });
                }
                string held = null;
                foreach (var pair in report.equippedBySlot)
                {
                    if (pair.Key.IndexOf("weapon", StringComparison.OrdinalIgnoreCase) >= 0)
                        held = pair.Value;
                    else if (held == null) held = pair.Value;
                }
                KitBag.Equipped = held;
                var player = ConcordiaPlayer.Live;
                if (player && !string.IsNullOrEmpty(held)) player.kitWeapon = held;
                report.inventory.ok = true;
            }
            catch { report.inventory.ok = false; report.inventory.reason = "bad_body"; }
        }

        /// <summary>The equipped slot map is a JSON object; JsonUtility
        /// has no dictionary, so scan its span for string pairs.</summary>
        public static Dictionary<string, string> ParseEquippedMap(string body)
        {
            var map = new Dictionary<string, string>();
            if (string.IsNullOrEmpty(body)) return map;
            int at = body.IndexOf("\"equipped\"", StringComparison.Ordinal);
            if (at < 0) return map;
            int open = body.IndexOf('{', at);
            if (open < 0) return map;
            int depth = 0;
            var strings = new List<string>();
            for (int i = open; i < body.Length; i++)
            {
                char c = body[i];
                if (c == '"')
                {
                    int j = i + 1;
                    var sb = new System.Text.StringBuilder();
                    while (j < body.Length && body[j] != '"')
                    {
                        if (body[j] == '\\' && j + 1 < body.Length) j++;
                        sb.Append(body[j]);
                        j++;
                    }
                    strings.Add(sb.ToString());
                    i = j;
                    continue;
                }
                if (c == '{') depth++;
                else if (c == '}' && --depth == 0) break;
            }
            for (int i = 0; i + 1 < strings.Count; i += 2)
                map[strings[i]] = strings[i + 1];
            return map;
        }

        [Serializable] class QuestRow { public string id; public string title; public string status; }
        [Serializable] class QuestsDoc { public List<QuestRow> quests; }

        public static void ApplyQuests(Report report, ConcordRest.Result result)
        {
            if (!result.ok) { Fail(report.quests, result); return; }
            try
            {
                var doc = JsonUtility.FromJson<QuestsDoc>(result.body);
                report.activeQuestIds.Clear();
                if (doc?.quests != null)
                    foreach (var q in doc.quests)
                        if (q != null && !string.IsNullOrEmpty(q.id))
                            report.activeQuestIds.Add(q.id);
                report.quests.ok = true;
            }
            catch { report.quests.ok = false; report.quests.reason = "bad_body"; }
        }

        [Serializable] class StandingDoc
        {
            public string tier;
            public double avg_opinion;
            public int sample_size;
        }

        public static void ApplyStanding(Report report, ConcordRest.Result result)
        {
            if (!result.ok) { Fail(report.standing, result); return; }
            try
            {
                var doc = JsonUtility.FromJson<StandingDoc>(result.body);
                report.reputationTier = doc.tier;
                report.reputationAvgOpinion = doc.avg_opinion;
                report.reputationSampleSize = doc.sample_size;
                report.standing.ok = true;
            }
            catch { report.standing.ok = false; report.standing.reason = "bad_body"; }
        }
    }
}
