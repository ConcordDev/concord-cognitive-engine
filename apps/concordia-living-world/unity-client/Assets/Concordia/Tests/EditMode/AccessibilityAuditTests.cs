
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-03 mirror. EditMode proof-blocked-runner.</summary>
    public class AccessibilityAuditTests
    {
        [Test] public void Mirror()
        {
            Assert.That(AccessibilityAudit.ContrastMin, Is.EqualTo(4.5));
        }
    }
}
