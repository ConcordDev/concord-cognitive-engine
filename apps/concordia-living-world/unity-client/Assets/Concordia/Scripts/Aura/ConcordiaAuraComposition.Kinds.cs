using System.Collections.Generic;

namespace Concordia.Aura
{
    /// <summary>
    /// Pass 2 probe-kind classification (re-audit defect 2). Recount
    /// over the 183 Phase1-4 descriptors, by parsing each probe
    /// lambda: 112 method-invoke, 1 construct-property (SY-C22),
    /// 56 descriptor-const, 14 library. Const mirrors expose no
    /// method to call; they are descriptor DATA rendered by
    /// ConcordiaSystemPanel and, where a server catalog operation
    /// exists, invoked for real through concordia:system — never
    /// counted as behaviour invocation. Full per-ticket inventory:
    /// docs/concordia/CLIENT-ADOPTION-INVENTORY.csv.
    /// Construct definition (Pass 3, re-audit-2 note): 10 lambdas
    /// construct an object by construction; only 2 are labelled
    /// construct-property — those whose lambda constructs then reads
    /// a property with NO method call on the constructed object
    /// (SY-C22, SY-G08). The other 8 are construct+call lambdas
    /// labelled method-invoke because the method invocation on the
    /// constructed object is the behaviour being probed. The Pass 3
    /// pin parses lambdas and fails if kind drifts from lambda shape
    /// or if this set/inventory diverge.
    /// </summary>
    public static partial class ConcordiaAuraComposition
    {
        static readonly HashSet<string> DescriptorConstTickets =
            new HashSet<string>
            {
                "CI-04", "CI-03", "SY-C23", "SY-10", "AN-09", "CP-W05",
                "AN-02", "CP-W21", "WF-08", "WF-W24", "CP-INT-02", "WF-07",
                "WF-W23", "CP-W13", "SY-C28", "SY-C29", "CP-W15", "CP-W16",
                "SY-W34", "SY-C32", "AD-A30", "SY-W33", "CP-W14", "SY-C30",
                "CP-W22", "CP-W19", "CP-W18", "AD-A28", "CP-W17", "AD-06",
                "WF-W25", "CP-W20", "SY-C33", "CP-W27", "SY-C34", "AU-P06",
                "CI-14", "CI-16", "SY-W35", "CI-10", "SY-07", "AD-A18",
                "AD-A20", "AD-A17", "AD-A19", "SY-05", "SY-08", "MU-M05",
                "MU-M06", "MU-M04", "AU-03", "CP-11", "AD-03", "AU-02",
                "CP-12", "AD-04",
                // Pass 2 Phase5 additions:
                "AD-A27",
            };

        static ProbeKind KindOf(string ticket, bool library)
        {
            if (library) return ProbeKind.Library;
            if (ticket == "SY-C22" || ticket == "SY-G08")
                return ProbeKind.ConstructProperty;
            if (DescriptorConstTickets.Contains(ticket))
                return ProbeKind.DescriptorConst;
            return ProbeKind.MethodInvoke;
        }

        static string ConsumerOf(string ticket, ProbeKind kind)
        {
            switch (kind)
            {
                case ProbeKind.Library:
                    return ticket == "SY-06"
                        ? "library: vehicle mesh pipeline record; meshes honest-missing, no runtime claim"
                        : "library-by-design: listed in ConcordiaSystemPanel, no gameplay claim";
                case ProbeKind.DescriptorConst:
                    return ticket == "CI-03"
                        ? "VendorPanel + hub-vendors catalog op via concordia:system; C# mirror is descriptor data"
                        : ticket == "CI-04"
                        ? "StorefrontPanel + creator-storefronts ops via concordia:system; C# mirror is descriptor data"
                        : "ConcordiaSystemPanel descriptor display (descriptor data, not behaviour); server op via concordia:system where catalogued";
                case ProbeKind.ConstructProperty:
                    return "ConcordiaSystemPanel InvokeDescriptor (construct + result rendered)";
                default:
                    return "ConcordiaSystemPanel InvokeDescriptor (method result rendered) + OnHello result stored";
            }
        }
    }
}
