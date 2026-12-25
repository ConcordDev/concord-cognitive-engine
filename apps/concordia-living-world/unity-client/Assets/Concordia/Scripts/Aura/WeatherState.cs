
using System;

namespace Concordia.Aura
{
    public enum WeatherKind { Clear, Overcast, Rain, Storm, Snow, Fog }
    public enum Season { Spring, Summer, Autumn, Winter }

    /// <summary>
    /// AR-W29 weather state machine + season derivation. Mirror of
    /// scripts/concordia/weather.mjs (machine/season half). No live
    /// feed is configured in tree — nothing here claims observed
    /// weather. Behind cf.world.weather (default OFF); applying
    /// state to sky/particles is editor work (proof-blocked-editor).
    /// </summary>
    public static class WeatherState
    {
        public static bool CanTransition(WeatherKind from, WeatherKind to)
        {
            if (from == to) return true;
            switch (from)
            {
                case WeatherKind.Clear:
                    return to == WeatherKind.Overcast || to == WeatherKind.Fog;
                case WeatherKind.Overcast:
                    return to == WeatherKind.Clear || to == WeatherKind.Rain
                        || to == WeatherKind.Snow || to == WeatherKind.Fog;
                case WeatherKind.Rain:
                    return to == WeatherKind.Overcast || to == WeatherKind.Storm
                        || to == WeatherKind.Clear;
                case WeatherKind.Storm:
                    return to == WeatherKind.Rain || to == WeatherKind.Overcast;
                case WeatherKind.Snow:
                    return to == WeatherKind.Overcast || to == WeatherKind.Clear;
                case WeatherKind.Fog:
                    return to == WeatherKind.Clear || to == WeatherKind.Overcast;
                default: return false;
            }
        }

        /// <summary>Meteorological season from a UTC date; southern
        /// hemisphere flips. Month is 1..12.</summary>
        public static Season SeasonFor(int utcMonth, bool southernHemisphere)
        {
            Season north;
            switch (utcMonth)
            {
                case 12: case 1: case 2: north = Season.Winter; break;
                case 3: case 4: case 5: north = Season.Spring; break;
                case 6: case 7: case 8: north = Season.Summer; break;
                default: north = Season.Autumn; break;
            }
            if (!southernHemisphere) return north;
            switch (north)
            {
                case Season.Winter: return Season.Summer;
                case Season.Summer: return Season.Winter;
                case Season.Spring: return Season.Autumn;
                default: return Season.Spring;
            }
        }
    }
}
