
namespace Concordia.Aura
{
    /// <summary>CI-09 Housing mirror (server wins;
    /// concordia-housing.js). cf.economy.housing OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class Housing
    {

        public const bool RentExists = false;
        public static string Access(string visibility, bool isOwner,
            bool isFriend)
        {
            if (isOwner) return "owner";
            if (visibility == "public") return "visit-public";
            if (visibility == "friends" && isFriend) return "visit-friend";
            return "denied";
        }
    }
}
