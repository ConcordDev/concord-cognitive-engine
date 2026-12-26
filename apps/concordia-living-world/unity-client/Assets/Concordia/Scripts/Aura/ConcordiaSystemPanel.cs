using System;
using System.Threading.Tasks;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// Pass 2 generic system panel: fetch the concordia:systems
    /// catalog, list systems/actions/flags, invoke any catalog
    /// operation by id with player-typed JSON input, and render the
    /// result or named refusal. Also lists composition descriptors
    /// with their explicit kind (method-invoke / construct-property /
    /// descriptor-const / library) so const mirrors are never
    /// presented as behaviour. Master flag off: panel draws the
    /// honest disabled line and sends nothing. IMGUI code only;
    /// editor look/feel is proof-blocked-editor.
    /// </summary>
    public class ConcordiaSystemPanel : MonoBehaviour
    {
        public bool Visible;
        string _systemId = "";
        string _action = "";
        string _inputJson = "{}";
        string _descriptorTicket = "";
        string _questId = "";
        string _questType = "";
        string _questTarget = "";
        Vector2 _scroll;
        public string ResultLine { get; private set; } = "no invocation yet";
        public string ResultRaw { get; private set; } = "";
        bool _busy;

        public static bool Enabled => ConcordiaSystemClient.MasterOn;

        public async Task<bool> FetchCatalog()
        {
            if (_busy) return false;
            _busy = true;
            try
            {
                bool ok = await ConcordiaSystemClient.FetchCatalog();
                ResultLine = ConcordiaSystemClient.CatalogLine;
                return ok;
            }
            finally { _busy = false; }
        }

        /// <summary>Invoke by catalog id; result applied to the panel
        /// model (ResultLine/ResultRaw) and the shared LastResult.</summary>
        public async Task<ConcordiaSystemClient.Result> InvokeCatalog(
            string systemId, string action, string inputJson)
        {
            if (_busy) return ConcordiaSystemClient.LastResult;
            _busy = true;
            try
            {
                var r = await ConcordiaSystemClient.InvokeCatalog(
                    systemId, action, inputJson);
                ResultLine = r.Line;
                ResultRaw = r.Raw;
                return r;
            }
            finally { _busy = false; }
        }

        /// <summary>Descriptor invocation by ticket: method-invoke
        /// descriptors run their method and the result is rendered;
        /// descriptor-const entries render their descriptor data
        /// labelled as such; library entries name their consumer.
        /// Flag-off descriptors refuse by name, nothing runs.</summary>
        public string InvokeDescriptor(string ticket)
        {
            ResultLine = ConcordiaAuraComposition.InvokeDescriptor(ticket);
            ResultRaw = ResultLine;
            return ResultLine;
        }

        void OnGUI()
        {
            if (!Visible) return;
            float w = Mathf.Min(640f, Screen.width - 32f);
            float h = Mathf.Min(680f, Screen.height - 32f);
            var rect = new Rect(16f, 16f, w, h);
            GUI.Box(rect, "Concordia systems");
            GUILayout.BeginArea(new Rect(rect.x + 12f, rect.y + 28f,
                rect.width - 24f, rect.height - 40f));
            if (!Enabled)
            {
                GUILayout.Label("systems disabled (cf.net.systemClient off) — nothing sent");
                GUILayout.Label(ConcordiaSystemConsumers.ConnectionLine);
                GUILayout.EndArea();
                return;
            }
            GUILayout.Label(ConcordiaSystemConsumers.ConnectionLine);
            GUILayout.Label(ConcordiaSystemClient.CatalogLine);
            // Pass 3: consumer model lines rendered here too (HUD
            // renders the same lines); refusal/offline verbatim.
            GUILayout.Label(ConcordiaSystemConsumers.VendorLine);
            GUILayout.Label(ConcordiaSystemConsumers.StorefrontLine);
            GUILayout.Label(ConcordiaSystemConsumers.QuestLine);
            GUILayout.Label(ConcordiaSystemConsumers.CombatLine);
            GUILayout.Label(ConcordiaSystemConsumers.RestLine);
            GUILayout.Label(ConcordiaSystemConsumers.PlayerLine);
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Vendor panel", GUILayout.Width(120f)))
            {
                ConcordiaAuraComposition.EnsurePanels(gameObject);
                var vp = GetComponent<VendorPanel>();
                if (vp != null) vp.Visible = !vp.Visible;
                else ResultLine = "vendor panel absent (cf.econ.vendors off)";
            }
            if (GUILayout.Button("Storefront panel", GUILayout.Width(140f)))
            {
                ConcordiaAuraComposition.EnsurePanels(gameObject);
                var sp = GetComponent<StorefrontPanel>();
                if (sp != null) sp.Visible = !sp.Visible;
                else ResultLine = "storefront panel absent (cf.econ.stores off)";
            }
            if (GUILayout.Button("Fetch quest journal", GUILayout.Width(150f)) && !_busy)
            {
                _busy = true;
                _ = ConcordiaSystemConsumers.FetchQuestJournal()
                    .ContinueWith(_ => _busy = false);
            }
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            GUILayout.Label("quest id");
            _questId = GUILayout.TextField(_questId, GUILayout.Width(120f));
            GUILayout.Label("type");
            _questType = GUILayout.TextField(_questType, GUILayout.Width(100f));
            GUILayout.Label("target");
            _questTarget = GUILayout.TextField(_questTarget, GUILayout.Width(100f));
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Track quest", GUILayout.Width(110f)) && !_busy)
            {
                var player = FindObjectOfType<ConcordiaPlayer>();
                var pos = player != null ? player.transform.position : Vector3.zero;
                _busy = true;
                // Pass 4: typed id matching an active quest sends its
                // real objectives entry; otherwise objectivesKnown:false
                // and the consumer line names no-objectives-recorded.
                string entryJson = null;
                foreach (var a in QuestLog.Active)
                    if (a?.quest != null && a.quest.id == _questId.Trim())
                        entryJson = a.TrackerEntryJson();
                entryJson ??= "{\"questId\":\""
                    + ConcordiaSystemClient.Escape(_questId.Trim())
                    + "\",\"objectivesKnown\":false,\"objectives\":[]}";
                _ = ConcordiaSystemConsumers.TrackQuest(entryJson, pos)
                    .ContinueWith(_ => _busy = false);
            }
            if (GUILayout.Button("Report quest", GUILayout.Width(110f)) && !_busy)
            {
                _busy = true;
                _ = ConcordiaSystemConsumers.ReportQuest(
                    _questId.Trim(), _questType.Trim(), _questTarget.Trim(),
                    Guid.NewGuid().ToString("N"))
                    .ContinueWith(_ => _busy = false);
            }
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            if (GUILayout.Button("Fetch catalog", GUILayout.Width(120f)) && !_busy)
                _ = FetchCatalog();
            GUILayout.Label("system id");
            _systemId = GUILayout.TextField(_systemId, GUILayout.Width(180f));
            GUILayout.Label("action");
            _action = GUILayout.TextField(_action, GUILayout.Width(120f));
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            GUILayout.Label("input JSON");
            _inputJson = GUILayout.TextField(_inputJson);
            if (GUILayout.Button("Invoke", GUILayout.Width(80f)) && !_busy)
                _ = InvokeCatalog(_systemId.Trim(), _action.Trim(), _inputJson);
            GUILayout.EndHorizontal();
            GUILayout.BeginHorizontal();
            GUILayout.Label("descriptor ticket");
            _descriptorTicket = GUILayout.TextField(_descriptorTicket,
                GUILayout.Width(140f));
            if (GUILayout.Button("Run descriptor", GUILayout.Width(130f)))
                InvokeDescriptor(_descriptorTicket.Trim());
            GUILayout.EndHorizontal();
            GUILayout.Label(ResultLine);
            _scroll = GUILayout.BeginScrollView(_scroll);
            foreach (var e in ConcordiaSystemClient.LastCatalog)
            {
                if (e == null) continue;
                GUILayout.Label(e.id + "  ·  " + e.ticket + "  ·  " + e.flag
                    + (ConcordiaFlags.On(e.flag) ? " [on]" : " [off]")
                    + "  ·  " + string.Join(", ", e.actions));
            }
            if (ConcordiaSystemClient.LastCatalog.Count == 0)
                GUILayout.Label("(catalog empty — fetch it; nothing invented)");
            GUILayout.Label("— descriptors (kind-labelled) —");
            foreach (var d in ConcordiaAuraComposition.Descriptors)
                GUILayout.Label(d.Ticket + "  ·  " + d.KindLabel + "  ·  "
                    + d.Consumer);
            GUILayout.EndScrollView();
            GUILayout.EndArea();
        }
    }
}
