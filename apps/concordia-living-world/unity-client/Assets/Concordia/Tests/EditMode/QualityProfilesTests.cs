using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>PF-02: plan §9 radii/budgets, flag-off = legacy (null),
    /// resolver platform rules, layer selection. EditMode green is
    /// proof-blocked-runner; values pinned headless by pf-02 pin.</summary>
    public class QualityProfilesTests
    {
        [TearDown] public void Reset() => ConcordiaFlags.ResetForTests();

        [Test]
        public void FlagOff_ResolvesNull_LegacyUnchanged()
        {
            Assert.IsFalse(ConcordiaFlags.On(ConcordiaFlags.QualityProfiles));
            Assert.IsNull(QualityProfiles.Resolve(true, false));
            Assert.IsNull(QualityProfiles.Resolve(false, false, QualityProfileId.DesktopUltra));
        }

        [Test]
        public void PlanRadii_AndBudgets()
        {
            var web2 = QualityProfiles.Of(QualityProfileId.Web2);
            Assert.AreEqual(60f, web2.L3RadiusM); Assert.AreEqual(250f, web2.L2RadiusM);
            Assert.AreEqual(1000f, web2.L1RadiusM);
            Assert.AreEqual(400, web2.MaxRenderersInView);
            Assert.AreEqual(30, web2.MaxSkinned);
            Assert.AreEqual(8, web2.MaxRealtimePointLights);
            var gpu = QualityProfiles.Of(QualityProfileId.WebGpu);
            Assert.AreEqual(100f, gpu.L3RadiusM); Assert.AreEqual(400f, gpu.L2RadiusM);
            Assert.AreEqual(1500f, gpu.L1RadiusM); Assert.IsTrue(gpu.WebGpu);
            var desk = QualityProfiles.Of(QualityProfileId.Desktop);
            Assert.AreEqual(200f, desk.L3RadiusM); Assert.AreEqual(800f, desk.L2RadiusM);
            Assert.AreEqual(3000f, desk.L1RadiusM); Assert.IsTrue(desk.ForwardPlus);
            var ultra = QualityProfiles.Of(QualityProfileId.DesktopUltra);
            Assert.AreEqual(300f, ultra.L3RadiusM); Assert.AreEqual(1200f, ultra.L2RadiusM);
            Assert.AreEqual(QualityProfiles.Horizon, ultra.L1RadiusM);
            Assert.AreEqual(0, ultra.MaxRenderersInView); // plan says "more" = unset, not invented
            foreach (var p in QualityProfiles.All)
            {
                Assert.IsTrue(p.EstimatesPendingMeasurement, p.Name);
                Assert.AreEqual(p.L3RadiusM / 4f, p.L4RadiusM, 0.001f, p.Name);
                Assert.IsTrue(p.L4RadiusM < p.L3RadiusM && p.L3RadiusM < p.L2RadiusM, p.Name);
            }
        }

        [Test]
        public void Resolver_PlatformRules_UltraNeverAuto()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.QualityProfiles, true);
            Assert.AreEqual(QualityProfileId.Web2, QualityProfiles.Resolve(true, false).Id);
            Assert.AreEqual(QualityProfileId.WebGpu, QualityProfiles.Resolve(true, true).Id);
            Assert.AreEqual(QualityProfileId.Desktop, QualityProfiles.Resolve(false, false).Id);
            Assert.AreEqual(QualityProfileId.DesktopUltra,
                QualityProfiles.Resolve(false, false, QualityProfileId.DesktopUltra).Id);
        }

        [Test]
        public void LayerAt_RadiiInclusive()
        {
            var web2 = QualityProfiles.Of(QualityProfileId.Web2);
            Assert.AreEqual(4, QualityProfiles.LayerAt(web2, 15f));
            Assert.AreEqual(3, QualityProfiles.LayerAt(web2, 60f));
            Assert.AreEqual(2, QualityProfiles.LayerAt(web2, 250f));
            Assert.AreEqual(1, QualityProfiles.LayerAt(web2, 1000f));
            Assert.AreEqual(0, QualityProfiles.LayerAt(web2, 1001f));
            var ultra = QualityProfiles.Of(QualityProfileId.DesktopUltra);
            Assert.AreEqual(1, QualityProfiles.LayerAt(ultra, 50000f)); // L1 = horizon
        }
    }
}
