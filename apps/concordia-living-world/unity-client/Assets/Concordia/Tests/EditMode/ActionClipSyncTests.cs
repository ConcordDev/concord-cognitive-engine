using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F09: solver puts contact mid-Active; clamp reported;
    /// flag off = legacy speed 1. Fixture clip durations/contact points
    /// are TEST values (real clip metadata lands with AN-01 import).
    /// EditMode green proof-blocked-runner.</summary>
    public class ActionClipSyncTests
    {
        [TearDown] public void Reset() => ConcordiaFlags.ResetForTests();

        [Test]
        public void FlagOff_LegacySpeedOne()
        {
            var r = ActionClipSync.Solve(150, 60, 600f, 0.3f);
            Assert.AreEqual(1f, r.Speed);
            Assert.AreEqual(180f, r.ContactMs, 0.01f);
            Assert.IsTrue(r.ContactInsideActive); // 180 in [150,210)
        }

        [Test]
        public void TenFixtureSwings_ContactInsideActive()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.AnimCombat, true);
            // TEST swings: (startup, active, clipMs, contactNorm) spanning
            // CombatMotion windows (startup ~115-269ms, active 60ms).
            var swings = new[]
            {
                (115, 60, 520f, 0.35f), (144, 60, 640f, 0.30f),
                (173, 60, 700f, 0.32f), (187, 60, 800f, 0.28f),
                (209, 60, 900f, 0.30f), (147, 60, 560f, 0.33f),
                (184, 60, 760f, 0.31f), (221, 60, 980f, 0.27f),
                (239, 60, 1050f, 0.29f), (269, 60, 1200f, 0.26f),
            };
            int inside = 0;
            foreach (var (startup, active, clipMs, contact) in swings)
            {
                var r = ActionClipSync.Solve(startup, active, clipMs, contact);
                if (r.ContactInsideActive) inside++;
                Assert.AreEqual(startup + active * 0.5f, r.ContactMs, 0.5f);
                Assert.IsFalse(r.WasClamped);
            }
            Assert.AreEqual(10, inside);
        }

        [Test]
        public void ExtremeClip_ClampedAndHonest()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.AnimCombat, true);
            // Contact at 2.7s into a clip vs 180ms target: raw speed 15x.
            var r = ActionClipSync.Solve(150, 60, 3000f, 0.9f);
            Assert.AreEqual(ActionClipSync.MaxSpeedProposal, r.Speed);
            Assert.IsTrue(r.WasClamped);
            Assert.IsFalse(r.ContactInsideActive);
            var bad = ActionClipSync.Solve(-1, 60, 600f, 0.3f);
            Assert.AreEqual(1f, bad.Speed);
            Assert.IsFalse(bad.ContactInsideActive);
        }
    }
}
