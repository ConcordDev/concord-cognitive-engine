
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>MU-M03 mirror. EditMode proof-blocked-runner.</summary>
    public class NameplatesTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(3, Nameplates.MenuActions.Length);
            Assert.IsNull(Nameplates.PlateName(""));
        }
    }
}
