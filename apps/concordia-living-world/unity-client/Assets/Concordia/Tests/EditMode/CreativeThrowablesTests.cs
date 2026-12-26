
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-04 mirror. EditMode proof-blocked-runner.</summary>
    public class CreativeThrowablesTests
    {
        [Test] public void Mirror()
        {
            Assert.AreEqual(false, CreativeThrowables.Gore);
        }
    }
}
