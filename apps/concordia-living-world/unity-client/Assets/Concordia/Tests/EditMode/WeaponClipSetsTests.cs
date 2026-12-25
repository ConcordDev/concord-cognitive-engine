
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-08: weapon clip sets. EditMode proof-blocked-runner.</summary>
    public class WeaponClipSetsTests
    {
        [Test]
        public void MappedAndMissing()
        {
            Assert.AreEqual("Standing_1H_Cast_Spell_01", WeaponClipSets.ClipFor("magic", "cast_1h"));
            Assert.AreEqual("Firing_Rifle", WeaponClipSets.ClipFor("firearm", "rifle_fire"));
            Assert.IsNull(WeaponClipSets.ClipFor("magic", "magic_idle"));
            Assert.IsNull(WeaponClipSets.ClipFor("firearm", "pistol_aim"));
            Assert.IsNull(WeaponClipSets.ClipFor("nope", "cast_1h"));
        }
    }
}
