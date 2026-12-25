
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AD-A12 mirror. EditMode proof-blocked-runner.</summary>
    public class AttendEventObjectiveTests
    {
        [Test] public void Mirror()
        {

            Assert.IsTrue(AttendEventObjective.Attends(true, true));
            Assert.IsFalse(AttendEventObjective.Attends(false, true));
        }
    }
}
