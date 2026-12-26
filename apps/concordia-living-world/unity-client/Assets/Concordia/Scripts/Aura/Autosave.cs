using System;
using Concordia.GameplayCore.Persistence;
using UnityEngine;

namespace Concordia
{
    /// <summary>
    /// P0-25 autosave + indicator, behind cf.save.autosave (default
    /// OFF). Flag off: every entry point is a no-op and the legacy
    /// quit save in ConcordiaGame is the only save, unchanged.
    /// Flag on: a save fires on quest step, on travel, every five
    /// minutes, and on quit — each firing logs one line
    /// "[Concordia] autosave trigger=&lt;t&gt; ok=&lt;b&gt;" and drives the
    /// indicator state the HUD draws. The indicator is static under
    /// reduced motion (no pulse), per A-38.
    ///
    /// Call sites: Tick + quit are wired in ConcordiaGame. Quest-step
    /// is wired in QuestSync (AD-A05): a quest:report ack that advanced
    /// progress fires NotifyQuestStep, gated by cf.quest.sync there and
    /// cf.save.autosave in this class; travel callers use NotifyTravel.
    /// The policy itself is fully exercised by EditMode tests with an
    /// injected saver — no save is ever claimed that did not run.
    /// </summary>
    public static class Autosave
    {
        public const double IntervalSeconds = 300.0; // five minutes

        public enum IndicatorState { Idle, Saving, Saved, Failed }

        public static bool Enabled =>
            Aura.ConcordiaFlags.Get(Aura.ConcordiaFlags.SaveAutosave, false);

        public static IndicatorState Indicator { get; private set; } = IndicatorState.Idle;
        public static string LastTrigger { get; private set; }
        public static string LastError { get; private set; }
        public static double LastSavedAtSeconds { get; private set; } = -1;
        public static int SaveCount { get; private set; }

        static double _nextIntervalAt = -1;

        /// <summary>Test seam: replace the real save. Null = real
        /// ConcordiaPersistenceService.TrySave.</summary>
        public static Func<(bool ok, string error)> SaverOverride;

        public static string IndicatorText
        {
            get
            {
                switch (Indicator)
                {
                    case IndicatorState.Saving: return "Saving…";
                    case IndicatorState.Saved: return "Saved";
                    case IndicatorState.Failed: return "Save failed";
                    default: return null;
                }
            }
        }

        /// <summary>Pulse only while saving and only when motion is
        /// allowed; reduced motion gets a static indicator (A-38).</summary>
        public static bool ShouldPulse =>
            Indicator == IndicatorState.Saving && !Aura.ConcordiaSettings.ReducedMotion;

        public static void ResetForTests()
        {
            Indicator = IndicatorState.Idle;
            LastTrigger = null;
            LastError = null;
            LastSavedAtSeconds = -1;
            SaveCount = 0;
            _nextIntervalAt = -1;
            SaverOverride = null;
        }

        static bool Fire(string trigger, double nowSeconds)
        {
            if (!Enabled) return false;
            Indicator = IndicatorState.Saving;
            LastTrigger = trigger;
            bool ok;
            string error;
            if (SaverOverride != null)
            {
                (ok, error) = SaverOverride();
            }
            else
            {
                ok = ConcordiaPersistenceService.TrySave(out error);
            }
            Indicator = ok ? IndicatorState.Saved : IndicatorState.Failed;
            LastError = ok ? null : error;
            if (ok)
            {
                LastSavedAtSeconds = nowSeconds;
                SaveCount++;
                _nextIntervalAt = nowSeconds + IntervalSeconds;
            }
            Debug.Log("[Concordia] autosave trigger=" + trigger + " ok=" + ok
                + (ok ? "" : " error=" + (error ?? "unknown")));
            return ok;
        }

        public static bool NotifyQuestStep(double nowSeconds) => Fire("quest-step", nowSeconds);
        public static bool NotifyTravel(double nowSeconds) => Fire("travel", nowSeconds);
        public static bool NotifyQuit(double nowSeconds) => Fire("quit", nowSeconds);

        /// <summary>Per-frame tick: fires the five-minute interval
        /// save when due. First tick arms the interval; any autosave
        /// re-arms it, so interval saves never bunch behind event
        /// saves.</summary>
        public static bool Tick(double nowSeconds)
        {
            if (!Enabled) return false;
            if (_nextIntervalAt < 0)
            {
                _nextIntervalAt = nowSeconds + IntervalSeconds;
                return false;
            }
            if (nowSeconds < _nextIntervalAt) return false;
            return Fire("interval", nowSeconds);
        }
    }
}
