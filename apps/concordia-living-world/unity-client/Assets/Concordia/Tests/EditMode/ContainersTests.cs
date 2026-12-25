
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G08 mirror. EditMode proof-blocked-runner.</summary>
    public class ContainersTests
    {
        [Test] public void FullRefusesNewStack_AllowsStacking()
        {
            var c = new Containers(1);
            Assert.IsTrue(c.CanAccept(false));
            c.NoteAdded(false);
            Assert.IsFalse(c.CanAccept(false));
            Assert.IsTrue(c.CanAccept(true));
        }
    }
}
