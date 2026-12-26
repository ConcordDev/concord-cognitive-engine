
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>CI-08 mirror. EditMode proof-blocked-runner.</summary>
    public class CreativeBridgeTests
    {
        [Test] public void LicenceAndLabel()
        {
            Assert.IsTrue(CreativeBridge.LicenceGatePasses("creator-owned"));
            Assert.IsFalse(CreativeBridge.LicenceGatePasses("none"));
            Assert.IsFalse(CreativeBridge.LicenceGatePasses(null));
            Assert.IsTrue(CreativeBridge.LabelOk(CreativeBridge.CreativeLabel));
            Assert.IsFalse(CreativeBridge.LabelOk("gun"));
        }
    }
}
