using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// Pass 2 client adoption: typed concordia:system request/response
    /// over the EXISTING ConcordClient gateway socket (no parallel
    /// socket). Master gate cf.net.systemClient (default OFF) plus the
    /// per-system catalog flag must both be on, or nothing is sent and
    /// the caller gets a local flag_off result — never a fake success.
    /// Identity is server-injected from the authenticated socket; this
    /// client never asserts who the player is or any server truth in
    /// the payload. Offline / not-ready answers no_gateway by name;
    /// unknown_system / unknown_action / flag_off / auth_required and
    /// every module refusal keep their server reason verbatim.
    /// C# compile is proof-blocked-runner (no Unity runner this pass).
    /// </summary>
    public static class ConcordiaSystemClient
    {
        [Serializable]
        public class CatalogEntry
        {
            public string id;
            public string ticket;
            public string flag;
            public int phase;
            public List<string> actions = new List<string>();
        }

        [Serializable]
        class CatalogDoc
        {
            public bool ok;
            public string reason;
            public string requestId;
            public List<CatalogEntry> systems = new List<CatalogEntry>();
        }

        [Serializable]
        class ResultDoc
        {
            public bool ok;
            public string reason;
            public string error;
            public string system;
            public string action;
            public string requestId;
            public string flag;
            public string note;
        }

        /// <summary>One dispatch outcome. Raw is the server body verbatim
        /// (or the local refusal body when nothing was sent).</summary>
        public class Result
        {
            public bool Ok;
            public string Reason = "";
            public string System = "";
            public string Action = "";
            public string RequestId = "";
            public string Flag = "";
            public string Raw = "";
            public bool Sent;
            public string Line => Ok
                ? "system " + System + "." + Action + " ok"
                : "system " + System + "." + Action + " refused: " + Reason
                  + (Sent ? "" : " (not sent)");
        }

        public static Result LastResult { get; private set; }
        public static string LastReason { get; private set; } = "";
        public static List<CatalogEntry> LastCatalog { get; private set; } =
            new List<CatalogEntry>();
        public static string CatalogLine { get; private set; } =
            "systems catalog not fetched";

        public static bool MasterOn => ConcordiaFlags.On(ConcordiaFlags.NetSystemClient);

        public static string Escape(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"")
                    .Replace("\n", "\\n").Replace("\r", "\\r").Replace("\t", "\\t");
        }

        /// <summary>Wire shape pinned against the gateway contract:
        /// {system, action, worldId, requestId, input}. No identity
        /// field exists here by construction.</summary>
        public static string BuildSystemDataJson(string system, string action,
            string worldId, string inputJson, string requestId)
        {
            var input = string.IsNullOrWhiteSpace(inputJson) ? "{}" : inputJson.Trim();
            if (!input.StartsWith("{")) input = "{}";
            return "{\"system\":\"" + Escape(system)
                + "\",\"action\":\"" + Escape(action)
                + "\",\"worldId\":\"" + Escape(worldId)
                + "\",\"requestId\":\"" + Escape(requestId)
                + "\",\"input\":" + input + "}";
        }

        public static string BuildCatalogDataJson(string requestId)
        {
            return "{\"requestId\":\"" + Escape(requestId) + "\"}";
        }

        /// <summary>Local refusal body for flag_off / no_gateway /
        /// timeout: same shape the server returns, ok:false always.</summary>
        public static string LocalRefusalJson(string reason, string system,
            string action, string requestId, string flag = "")
        {
            return "{\"ok\":false,\"reason\":\"" + Escape(reason)
                + "\",\"system\":\"" + Escape(system)
                + "\",\"action\":\"" + Escape(action)
                + "\",\"requestId\":\"" + Escape(requestId)
                + "\",\"flag\":\"" + Escape(flag) + "\",\"local\":true}";
        }

        public static Result ParseResult(string raw, string system,
            string action, string requestId, bool sent)
        {
            var r = new Result
            {
                System = system ?? "", Action = action ?? "",
                RequestId = requestId ?? "", Raw = raw ?? "", Sent = sent,
            };
            if (string.IsNullOrEmpty(raw))
            {
                r.Ok = false; r.Reason = "no_gateway";
                return r;
            }
            try
            {
                var doc = JsonUtility.FromJson<ResultDoc>(raw);
                if (doc != null)
                {
                    r.Ok = doc.ok;
                    r.Reason = !string.IsNullOrEmpty(doc.reason) ? doc.reason
                        : (!string.IsNullOrEmpty(doc.error) ? doc.error
                        : (doc.ok ? "" : "refused"));
                    if (!string.IsNullOrEmpty(doc.system)) r.System = doc.system;
                    if (!string.IsNullOrEmpty(doc.action)) r.Action = doc.action;
                    if (!string.IsNullOrEmpty(doc.requestId)) r.RequestId = doc.requestId;
                    r.Flag = doc.flag ?? "";
                    return r;
                }
            }
            catch { /* fall through to named refusal */ }
            r.Ok = false; r.Reason = "unparseable_result";
            return r;
        }

        static Result Record(Result r)
        {
            LastResult = r;
            LastReason = r.Ok ? "" : r.Reason;
            return r;
        }

        /// <summary>Invoke one catalog operation. systemFlag is the
        /// catalog flag for the system; both gates must be on.</summary>
        public static async Task<Result> Invoke(string system, string action,
            string systemFlag, string inputJson = "{}", int timeoutMs = 8000)
        {
            var client = ConcordClient.Live;
            if (client == null)
                return Record(ParseResult(
                    LocalRefusalJson("no_gateway", system, action, "", systemFlag),
                    system, action, "", false));
            var raw = await client.SystemRunAwait(system, action, systemFlag,
                inputJson, timeoutMs);
            var sent = !(raw != null && raw.Contains("\"local\":true"));
            return Record(ParseResult(raw, system, action, "", sent));
        }

        public static CatalogEntry FindEntry(string systemId)
        {
            foreach (var e in LastCatalog)
                if (e != null && e.id == systemId) return e;
            return null;
        }

        /// <summary>Generic-panel path: invoke a catalog entry by id.
        /// Unknown id / unknown action refuse by name, nothing sent.</summary>
        public static async Task<Result> InvokeCatalog(string systemId,
            string action, string inputJson = "{}", int timeoutMs = 8000)
        {
            var entry = FindEntry(systemId);
            if (entry == null)
                return Record(ParseResult(
                    LocalRefusalJson("unknown_system", systemId, action, ""),
                    systemId, action, "", false));
            if (entry.actions == null || !entry.actions.Contains(action))
                return Record(ParseResult(
                    LocalRefusalJson("unknown_action", systemId, action, "", entry.flag),
                    systemId, action, "", false));
            return await Invoke(entry.id, action, entry.flag, inputJson, timeoutMs);
        }

        /// <summary>Fetch the server catalog (concordia:systems).
        /// Flag-off / offline: catalog stays as-is, line names why.</summary>
        public static async Task<bool> FetchCatalog(int timeoutMs = 8000)
        {
            var client = ConcordClient.Live;
            if (client == null)
            {
                CatalogLine = "systems catalog unavailable: no_gateway";
                LastReason = "no_gateway";
                return false;
            }
            var raw = await client.SystemsCatalogAwait(timeoutMs);
            if (string.IsNullOrEmpty(raw) || raw.Contains("\"local\":true"))
            {
                var r = ParseResult(raw, "concordia:systems", "catalog", "", false);
                CatalogLine = "systems catalog unavailable: " + r.Reason;
                LastReason = r.Reason;
                return false;
            }
            try
            {
                var doc = JsonUtility.FromJson<CatalogDoc>(raw);
                if (doc != null && doc.ok && doc.systems != null)
                {
                    LastCatalog = doc.systems;
                    CatalogLine = "systems catalog: " + LastCatalog.Count
                        + " systems (flag-gated; invoke by id)";
                    LastReason = "";
                    return true;
                }
                CatalogLine = "systems catalog refused: "
                    + (doc != null && !string.IsNullOrEmpty(doc.reason)
                        ? doc.reason : "refused");
                LastReason = CatalogLine;
                return false;
            }
            catch
            {
                CatalogLine = "systems catalog unavailable: unparseable_result";
                LastReason = "unparseable_result";
                return false;
            }
        }
    }
}
