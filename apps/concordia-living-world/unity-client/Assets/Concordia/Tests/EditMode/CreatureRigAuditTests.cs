
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AN-06 mirror. EditMode proof-blocked-runner.</summary>
    public class CreatureRigAuditTests
    {
        [Test] public void Mirror()
        {

            Assert.AreEqual("direct", CreatureRigAudit.Retarget("biped", "biped"));
            Assert.AreEqual("partial",
                CreatureRigAudit.Retarget("winged-biped", "biped"));
            Assert.AreEqual("refused",
                CreatureRigAudit.Retarget("aquatic-fish", "biped"));
        }
    }
}
