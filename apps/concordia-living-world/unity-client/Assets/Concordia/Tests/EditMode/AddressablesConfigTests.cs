using Concordia.Aura;
using Concordia.World;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>WF-04: flag off / no base / invalid base = null (legacy
    /// BuildAssets path); valid base joins escaped addresses.</summary>
    public class AddressablesConfigTests
    {
        [TearDown] public void Reset() => ConcordiaFlags.ResetForTests();

        [Test]
        public void FlagOff_AlwaysNull()
        {
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl("https://cdn.example/assets/"));
            Assert.IsNull(AddressablesConfig.EntryUrl("https://cdn.example/", "a/b.glb"));
        }

        [Test]
        public void FlagOn_Validation()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.WorldAddressables, true);
            Assert.AreEqual("https://cdn.example/assets/",
                AddressablesConfig.ResolveBaseUrl("https://cdn.example/assets"));
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl(null));
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl(""));
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl("ftp://cdn.example/"));
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl("https://user:pw@cdn.example/"));
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl("https://cdn.example/?x=1"));
            Assert.IsNull(AddressablesConfig.ResolveBaseUrl("not a url"));
            Assert.AreEqual("https://cdn.example/a%20b/c.glb",
                AddressablesConfig.EntryUrl("https://cdn.example/", "a b/c.glb"));
        }
    }
}
