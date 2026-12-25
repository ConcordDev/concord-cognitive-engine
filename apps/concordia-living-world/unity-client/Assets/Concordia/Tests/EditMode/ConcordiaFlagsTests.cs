using System.Collections.Generic;
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>
    /// P0-20 acceptance, EditMode: unknown = off; server-advertised flag
    /// overrides local. Every test starts and ends from the shipped
    /// defaults (ResetForTests in SetUp/TearDown) so order cannot leak.
    /// </summary>
    public class ConcordiaFlagsTests
    {
        [SetUp]
        public void SetUp() { ConcordiaFlags.ResetForTests(); }

        [TearDown]
        public void TearDown() { ConcordiaFlags.ResetForTests(); }

        [Test]
        public void UnknownFlagIsOff()
        {
            Assert.False(ConcordiaFlags.On("cf.nope.neverHeardOfIt"));
            Assert.False(ConcordiaFlags.On(""));
            Assert.False(ConcordiaFlags.On(null));
        }

        [Test]
        public void ShippedDefaultsRespected()
        {
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.LocomotionPolish));
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.SettingsTabs));
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.Mature));
            // Batch-1 flags ship default OFF (flag off = legacy behaviour).
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.CombatServerAuthority));
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.NetLivingHub), "landed live; flag is kill-switch");
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.SaveServerFirst));
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.SaveAutosave));
        }

        [Test]
        public void GetWithFallback_KnownFlagResolves_UnknownUsesFallback()
        {
            // HUD (P0-11) and Hostile (P0-14) read flags in this shape.
            Assert.False(ConcordiaFlags.Get(ConcordiaFlags.SettingsTabs, true));
            Assert.True(ConcordiaFlags.Get(ConcordiaFlags.LocomotionPolish, false));
            Assert.True(ConcordiaFlags.Get("cf.nope.neverHeardOfIt", true));
            Assert.False(ConcordiaFlags.Get("cf.nope.neverHeardOfIt", false));
            Assert.False(ConcordiaFlags.Get(null, false));
            // Server value still wins over the fallback.
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>
            {
                { ConcordiaFlags.SettingsTabs, true },
            });
            Assert.True(ConcordiaFlags.Get(ConcordiaFlags.SettingsTabs, false));
        }

        [Test]
        public void LocalOverrideRespected()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.Mature, true);
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.Mature));
            ConcordiaFlags.SetLocal(ConcordiaFlags.LocomotionPolish, false);
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.LocomotionPolish));
        }

        [Test]
        public void ServerOverridesLocal_BothDirections()
        {
            // Local on, server says off -> off.
            ConcordiaFlags.SetLocal(ConcordiaFlags.LocomotionPolish, true);
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>
            {
                { ConcordiaFlags.LocomotionPolish, false },
            });
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.LocomotionPolish));

            // Local off, server says on -> on.
            ConcordiaFlags.SetLocal(ConcordiaFlags.SettingsTabs, false);
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>
            {
                { ConcordiaFlags.SettingsTabs, true },
            });
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.SettingsTabs));
        }

        [Test]
        public void ServerAdvertisedNewFlagDefinesIt()
        {
            Assert.False(ConcordiaFlags.On("cf.experimental.thing"));
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>
            {
                { "cf.experimental.thing", true },
            });
            Assert.True(ConcordiaFlags.On("cf.experimental.thing"));
            Assert.True(ConcordiaFlags.HasServerValue("cf.experimental.thing"));
        }

        [Test]
        public void FreshHelloSupersedesTheLast()
        {
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>
            {
                { ConcordiaFlags.Mature, true },
            });
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.Mature));
            // A hello that does not advertise the flag: local/default rules again.
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>());
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.Mature));
            Assert.False(ConcordiaFlags.HasServerValue(ConcordiaFlags.Mature));
        }

        [Test]
        public void NonFlagNamesAreIgnored()
        {
            ConcordiaFlags.ApplyServerFlags(new Dictionary<string, bool>
            {
                { "not-a-flag", true },
                { "xx.anim.locomotionPolish", true },
            });
            Assert.False(ConcordiaFlags.On("not-a-flag"));
            Assert.False(ConcordiaFlags.HasServerValue("not-a-flag"));
        }

        [Test]
        public void JsonForm_AppliesBooleanEntries()
        {
            ConcordiaFlags.ApplyServerFlagsJson(
                "{\"cf.anim.locomotionPolish\":false,\"cf.mature\":true}");
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.LocomotionPolish));
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.Mature));
        }

        [Test]
        public void JsonForm_MalformedEntriesIgnored_WellFormedStillLand()
        {
            ConcordiaFlags.ApplyServerFlagsJson(
                "{\"cf.mature\":\"yes\",\"cf.ui.settingsTabs\":1,\"cf.anim.locomotionPolish\":false,\"cf.broken\":null}");
            // The one literal-boolean entry landed...
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.LocomotionPolish));
            Assert.True(ConcordiaFlags.HasServerValue(ConcordiaFlags.LocomotionPolish));
            // ...the string/number/null-valued entries did not.
            Assert.False(ConcordiaFlags.HasServerValue(ConcordiaFlags.Mature));
            Assert.False(ConcordiaFlags.HasServerValue(ConcordiaFlags.SettingsTabs));
            Assert.False(ConcordiaFlags.HasServerValue("cf.broken"));
        }

        [Test]
        public void JsonForm_EmptyOrMissingLeavesDefaults()
        {
            ConcordiaFlags.ApplyServerFlagsJson("");
            ConcordiaFlags.ApplyServerFlagsJson(null);
            Assert.True(ConcordiaFlags.On(ConcordiaFlags.LocomotionPolish));
            Assert.False(ConcordiaFlags.On(ConcordiaFlags.Mature));
        }
    }
}
