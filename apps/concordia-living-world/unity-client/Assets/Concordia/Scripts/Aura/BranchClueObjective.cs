
namespace Concordia.Aura
{
    /// <summary>AD-A10 branch_decision + perceive_clue mirror (server wins;
    /// concordia-branch-clue.js). cf.quest.branchClue OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class BranchClueObjective
    {

        public static string Decide(string existing, string attempted)
        {
            if (existing == null) return "record";
            return existing == attempted ? "idempotent"
                                         : "branch-already-decided";
        }
    }
}
