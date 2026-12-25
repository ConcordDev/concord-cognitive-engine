
namespace Concordia.Aura
{
    /// <summary>AU-04 Character creator + HUD unification mirror (server wins;
    /// concordia-character-creator.js). cf.play.characterCreator OFF. Editor/runner proof
    /// labelled in server lib; no scene/prefab/baked claim.</summary>
    public static class CharacterCreatorModel
    {

        public static double ClampSlider(double v, double lo, double hi)
        {
            return v < lo ? lo : (v > hi ? hi : v);
        }
        public static bool HairKnown(int index, int count)
        {
            return index >= 0 && index < count;
        }
    }
}
