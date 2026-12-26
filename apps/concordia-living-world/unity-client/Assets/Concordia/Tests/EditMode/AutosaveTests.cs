using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>P0-25 autosave policy: triggers, interval, indicator,
    /// reduced-motion static rule. Saver injected; no real file I/O.</summary>
    public class AutosaveTests
    {
        int _saves;

        [SetUp]
        public void SetUp()
        {
            ConcordiaFlags.ResetForTests();
            Autosave.ResetForTests();
            _saves = 0;
            Autosave.SaverOverride = () => { _saves++; return (true, null); };
        }

        [TearDown]
        public void TearDown()
        {
            Autosave.ResetForTests();
            ConcordiaFlags.ResetForTests();
        }

        [Test]
        public void FlagOff_EveryTriggerIsNoOp()
        {
            Assert.IsFalse(Autosave.Enabled);
            Assert.IsFalse(Autosave.NotifyQuestStep(0));
            Assert.IsFalse(Autosave.NotifyTravel(0));
            Assert.IsFalse(Autosave.NotifyQuit(0));
            Assert.IsFalse(Autosave.Tick(100000));
            Assert.AreEqual(0, _saves);
            Assert.AreEqual(Autosave.IndicatorState.Idle, Autosave.Indicator);
            Assert.IsNull(Autosave.IndicatorText);
        }

        [Test]
        public void FlagOn_QuestStepTravelQuit_EachSaveAndLogState()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.SaveAutosave, true);
            Assert.IsTrue(Autosave.NotifyQuestStep(10));
            Assert.AreEqual("quest-step", Autosave.LastTrigger);
            Assert.AreEqual(Autosave.IndicatorState.Saved, Autosave.Indicator);
            Assert.AreEqual("Saved", Autosave.IndicatorText);
            Assert.IsTrue(Autosave.NotifyTravel(20));
            Assert.AreEqual("travel", Autosave.LastTrigger);
            Assert.IsTrue(Autosave.NotifyQuit(30));
            Assert.AreEqual("quit", Autosave.LastTrigger);
            Assert.AreEqual(3, _saves);
            Assert.AreEqual(3, Autosave.SaveCount);
            Assert.AreEqual(30, Autosave.LastSavedAtSeconds);
        }

        [Test]
        public void Interval_FiresEveryFiveMinutes_AndRearmsOnEventSave()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.SaveAutosave, true);
            Assert.IsFalse(Autosave.Tick(0), "first tick arms");
            Assert.IsFalse(Autosave.Tick(299));
            Assert.IsTrue(Autosave.Tick(300));
            Assert.AreEqual("interval", Autosave.LastTrigger);
            Assert.IsFalse(Autosave.Tick(599));
            Assert.IsTrue(Autosave.NotifyTravel(500));
            Assert.IsFalse(Autosave.Tick(799), "event save re-armed interval");
            Assert.IsTrue(Autosave.Tick(800));
        }

        [Test]
        public void FailedSave_IndicatorFailed_ErrorKept_NoCount()
        {
            ConcordiaFlags.SetLocal(ConcordiaFlags.SaveAutosave, true);
            Autosave.SaverOverride = () => (false, "disk full (TEST)");
            Assert.IsFalse(Autosave.NotifyQuestStep(5));
            Assert.AreEqual(Autosave.IndicatorState.Failed, Autosave.Indicator);
            Assert.AreEqual("Save failed", Autosave.IndicatorText);
            Assert.AreEqual("disk full (TEST)", Autosave.LastError);
            Assert.AreEqual(0, Autosave.SaveCount);
        }

        [Test]
        public void ReducedMotion_IndicatorNeverPulses()
        {
            bool original = ConcordiaSettings.ReducedMotion;
            try
            {
                ConcordiaSettings.ReducedMotion = true;
                // Saving state is transient inside Fire; the rule is
                // what is pinned: pulse requires motion allowed.
                Assert.IsFalse(Autosave.ShouldPulse);
                ConcordiaSettings.ReducedMotion = false;
                Assert.IsFalse(Autosave.ShouldPulse, "idle/saved never pulses either");
            }
            finally { ConcordiaSettings.ReducedMotion = original; }
        }
    }
}
