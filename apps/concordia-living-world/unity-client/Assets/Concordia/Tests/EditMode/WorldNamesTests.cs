using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>WF-01: every alias maps to its canonical name; unknown
    /// names are refused; country total reconciles to 70 (CP-01).</summary>
    public class WorldNamesTests
    {
        [Test]
        public void TenLands_EachResolvesByCanonicalFolderAndId()
        {
            Assert.AreEqual(10, WorldNames.Lands.Length);
            foreach (var land in WorldNames.Lands)
            {
                Assert.IsTrue(WorldNames.TryResolve(land.Canonical, out var a));
                Assert.AreEqual(land.Id, a);
                Assert.IsTrue(WorldNames.TryResolve(land.Folder, out var b));
                Assert.AreEqual(land.Id, b);
                Assert.AreEqual(land.Canonical, WorldNames.CanonicalName(land.Id));
            }
        }

        [Test]
        public void EveryAlias_MapsToCanonical()
        {
            foreach (var land in WorldNames.Lands)
                foreach (var alias in land.Aliases)
                {
                    Assert.IsTrue(WorldNames.TryResolve(alias, out var id), alias);
                    Assert.AreEqual(land.Id, id, alias);
                    Assert.AreEqual(land.Canonical, WorldNames.CanonicalName(id));
                }
            Assert.IsTrue(WorldNames.TryResolve("Iron Coast", out var crime));
            Assert.AreEqual("Crime World", WorldNames.CanonicalName(crime));
            Assert.IsTrue(WorldNames.TryResolve("aegis", out var dawn));
            Assert.AreEqual("The Permanent Dawn", WorldNames.CanonicalName(dawn));
        }

        [Test]
        public void CanonicalNames_MatchCanonGateDefs()
        {
            foreach (var gate in Canon.Gates)
                Assert.AreEqual(gate.name, WorldNames.CanonicalName(gate.world));
            Assert.AreEqual(Canon.Get(WorldId.Hub).title, WorldNames.CanonicalName(WorldId.Hub));
            Assert.AreEqual(Canon.Get(WorldId.Sere).title, WorldNames.CanonicalName(WorldId.Sere));
        }

        [Test]
        public void UnknownName_RefusedNotGuessed()
        {
            Assert.IsFalse(WorldNames.TryResolve("Atlantis", out _));
            Assert.IsFalse(WorldNames.TryResolve("", out _));
            Assert.IsFalse(WorldNames.TryResolve(null, out _));
        }

        [Test]
        public void Countries_Total70_AndScaleNeedsMeasuredExtent()
        {
            Assert.AreEqual(70, WorldNames.TotalCountries);
            Assert.IsTrue(float.IsNaN(WorldNames.Scale(WorldId.Tunya, 0f)));
            Assert.AreEqual(1f, WorldNames.Scale(WorldId.Tunya, 2500f), 0.0001f);
            Assert.AreEqual(0.5f, WorldNames.Scale(WorldId.Fantasy, 4000f), 0.0001f);
        }
    }
}
