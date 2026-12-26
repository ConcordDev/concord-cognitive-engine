
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-09 mirror. EditMode proof-blocked-runner.</summary>
    public class HousingTests
    {
        [Test] public void Mirror()
        {

            Assert.IsFalse(Housing.RentExists);
            Assert.AreEqual("owner", Housing.Access("private", true, false));
            Assert.AreEqual("denied", Housing.Access("private", false, true));
            Assert.AreEqual("visit-friend", Housing.Access("friends", false, true));
        }
    }
}
