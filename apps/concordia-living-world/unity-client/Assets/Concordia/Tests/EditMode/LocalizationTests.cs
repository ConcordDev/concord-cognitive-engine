
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>AU-02 mirror. EditMode proof-blocked-runner.</summary>
    public class LocalizationTests
    {
        [Test] public void Mirror()
        {
            Assert.That(Localization.SourceLocale, Is.EqualTo("en"));
        }
    }
}
