using System;
using System.Collections.Generic;
using UnityEngine;

namespace Concordia.Aura
{
    /// <summary>
    /// Concordia Aura composition: client descriptor registry for
    /// integrated Aura systems, consumed on ConcordClient hello
    /// (OnHello), by ConcordiaHUD (debug line + EnsurePanels), and by
    /// ConcordiaSystemPanel (kind-labelled list + InvokeDescriptor).
    ///
    /// Pass 2 honesty (re-audit defect 2): every descriptor carries
    /// an explicit ProbeKind. Method-invoke descriptors call a real
    /// mirror method and the result is STORED (LastProbeResults) and
    /// rendered by the panel. Descriptor-const entries are
    /// const/property mirrors with no method to call: descriptor
    /// data, listed and rendered as such; their behaviour (where
    /// any) is the server catalog operation invoked through
    /// concordia:system. Library entries are listed with a named
    /// consumer and no gameplay claim. Flag-off descriptors never
    /// run: legacy client behaviour unchanged.
    /// Recount: Phase1-4 basis 183 = 112 method-invoke + 1
    /// construct-property + 56 descriptor-const + 14 library;
    /// Phase5 adds 6 = 3 + 1 + 1 + 1; total 189 = 115/2/57/15.
    /// Inventory of record: docs/concordia/CLIENT-ADOPTION-INVENTORY.csv.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        public enum ProbeKind
        {
            MethodInvoke,
            ConstructProperty,
            DescriptorConst,
            Library,
        }

        public struct Descriptor
        {
            public string Ticket;
            public string Flag;
            public Type SystemType;
            public Func<object> Probe;
            public string Consumer;
            public bool Library;
            public ProbeKind Kind;
            public string KindLabel => Kind == ProbeKind.MethodInvoke
                ? "method-invoke"
                : Kind == ProbeKind.ConstructProperty
                ? "construct-property"
                : Kind == ProbeKind.DescriptorConst
                ? "descriptor-const"
                : "library";
        }

        public static string LastSnapshotLine { get; private set; } = "";
        public static int LastEnabledCount { get; private set; }
        public static int LastRegisteredCount { get; private set; }
        /// <summary>Method/construct results from the last hello or
        /// panel invocation, by ticket — applied to the panel/HUD
        /// model, never thrown away.</summary>
        public static readonly Dictionary<string, string> LastProbeResults =
            new Dictionary<string, string>();

        static List<Descriptor> _all;
        public static List<Descriptor> Descriptors => _all ?? (_all = All());

        static partial void AddPhase1(List<Descriptor> systems);
        static partial void AddPhase2(List<Descriptor> systems);
        static partial void AddPhase3(List<Descriptor> systems);
        static partial void AddPhase4(List<Descriptor> systems);
        static partial void AddPhase5(List<Descriptor> systems);
        // Phase 2: flag-gated vendor/storefront refresh after hello flags
        // are applied; elided if the Phase 2 file is absent.
        static partial void RefreshPanelsOnHello();

        public static List<Descriptor> All()
        {
            var systems = new List<Descriptor>();
            AddPhase1(systems);
            AddPhase2(systems);
            AddPhase3(systems);
            AddPhase4(systems);
            AddPhase5(systems);
            return systems;
        }

        /// <summary>Run enabled method-invoke/construct descriptors
        /// once per hello and store every result. Descriptor-const
        /// and library entries are counted and listed, never run as
        /// behaviour. The HUD line names the kind split so the count
        /// can never overclaim.</summary>
        public static string OnHello()
        {
            var systems = Descriptors;
            LastRegisteredCount = systems.Count;
            LastProbeResults.Clear();
            var enabled = 0;
            var ran = 0;
            var constListed = 0;
            var libraryListed = 0;
            var failed = 0;
            foreach (var s in systems)
            {
                if (s.Kind == ProbeKind.Library) { libraryListed++; continue; }
                if (string.IsNullOrEmpty(s.Flag) || !ConcordiaFlags.On(s.Flag)) continue;
                enabled++;
                if (s.Kind == ProbeKind.DescriptorConst) { constListed++; continue; }
                try
                {
                    var result = s.Probe?.Invoke();
                    LastProbeResults[s.Ticket] =
                        result != null ? result.ToString() : "(null)";
                    ran++;
                }
                catch (Exception e)
                {
                    failed++;
                    LastProbeResults[s.Ticket] = "probe-failed: " + e.GetType().Name;
                }
            }
            LastEnabledCount = enabled;
            LastSnapshotLine = "aura " + enabled + "/" + systems.Count + " on ("
                + ran + " method results stored, " + constListed
                + " descriptor-const listed, " + libraryListed + " library"
                + (failed > 0 ? ", " + failed + " probe-failed" : "") + ")";
            RefreshPanelsOnHello();
            return LastSnapshotLine;
        }

        /// <summary>Panel invocation by ticket. Method/construct:
        /// runs and renders the result. Descriptor-const: renders
        /// the descriptor data labelled as data. Library: names the
        /// consumer, runs nothing. Unknown/flag-off refuse by name.</summary>
        public static string InvokeDescriptor(string ticket)
        {
            foreach (var s in Descriptors)
            {
                if (s.Ticket != ticket) continue;
                if (s.Kind == ProbeKind.Library)
                    return ticket + " library — " + s.Consumer;
                if (string.IsNullOrEmpty(s.Flag) || !ConcordiaFlags.On(s.Flag))
                    return ticket + " refused: flag_off (" + s.Flag + ")";
                try
                {
                    var result = s.Probe?.Invoke();
                    var text = result != null ? result.ToString() : "(null)";
                    LastProbeResults[ticket] = text;
                    return ticket + " " + s.KindLabel + " → " + text
                        + (s.Kind == ProbeKind.DescriptorConst
                            ? " (descriptor data; behaviour via concordia:system catalog op where registered)"
                            : "");
                }
                catch (Exception e)
                {
                    return ticket + " probe-failed: " + e.GetType().Name;
                }
            }
            return ticket + " refused: unknown_descriptor";
        }

        /// <summary>Flag-gated panel wiring consumed from ConcordiaHUD.Awake:
        /// vendor/storefront panels exist only when their flags are on;
        /// the generic system panel only under cf.net.systemClient.</summary>
        public static void EnsurePanels(GameObject host)
        {
            if (host == null) return;
            if (ConcordiaFlags.On(ConcordiaFlags.EconVendors)
                && host.GetComponent<VendorPanel>() == null)
                host.AddComponent<VendorPanel>();
            if (ConcordiaFlags.On(ConcordiaFlags.EconStores)
                && host.GetComponent<StorefrontPanel>() == null)
                host.AddComponent<StorefrontPanel>();
            if (ConcordiaFlags.On(ConcordiaFlags.NetSystemClient)
                && host.GetComponent<ConcordiaSystemPanel>() == null)
                host.AddComponent<ConcordiaSystemPanel>();
        }
    }
}
