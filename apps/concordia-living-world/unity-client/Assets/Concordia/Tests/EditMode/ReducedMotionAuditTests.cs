
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-P14 mirror. EditMode proof-blocked-runner.</summary>
    public class ReducedMotionAuditTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(ReducedMotionAudit.Guarded("reducedMotion ? 0 : 1"));
            Assert.IsFalse(ReducedMotionAudit.Guarded("cameraShake = 2"));
            Assert.AreEqual("static",
                ReducedMotionAudit.Gate(true, "anim", "static"));
        }
    }
}
