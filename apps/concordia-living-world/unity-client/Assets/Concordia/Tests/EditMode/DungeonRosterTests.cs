
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-03 mirror. EditMode proof-blocked-runner.</summary>
    public class DungeonRosterTests
    {
        [Test] public void Mirror()
        {
            Assert.That(DungeonRoster.Authored + DungeonRoster.Gap,
                Is.EqualTo(DungeonRoster.Target));
        }
    }
}
