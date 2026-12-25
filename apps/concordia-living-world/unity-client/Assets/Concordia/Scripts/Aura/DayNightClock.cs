
using System;

namespace Concordia.Aura
{
    public enum DayPhase { Night, Dawn, Day, Dusk }

    public struct SunState
    {
        public bool Valid;
        public string Error;
        public double ElevationDeg;
        public double AzimuthDeg;
        public double Intensity;
        public DayPhase Phase;
        public bool Rising;
    }

    /// <summary>
    /// AR-W28 day/night. Deterministic solar state from epoch ms +
    /// latitude/longitude (NOAA low-precision approximation), mirror
    /// of scripts/concordia/day-night.mjs. State math only: applying
    /// to sky/lights is editor work (AR-W09 cross-lane,
    /// proof-blocked-editor). Behind cf.world.dayNight (default OFF):
    /// flag off, nothing reads this and legacy lighting stands.
    /// </summary>
    public static class DayNightClock
    {
        static double Rad(double d) { return d * Math.PI / 180.0; }
        static double Deg(double r) { return r * 180.0 / Math.PI; }

        public static SunState Compute(long epochMs, double latitudeDeg,
            double longitudeDeg)
        {
            var s = new SunState { Valid = false };
            if (double.IsNaN(latitudeDeg) || Math.Abs(latitudeDeg) > 90)
            { s.Error = "invalid-latitude"; return s; }
            if (double.IsNaN(longitudeDeg) || Math.Abs(longitudeDeg) > 180)
            { s.Error = "invalid-longitude"; return s; }
            var d = DateTimeOffset.FromUnixTimeMilliseconds(epochMs).UtcDateTime;
            int dayOfYear = d.DayOfYear;
            double utcHours = d.Hour + d.Minute / 60.0 + d.Second / 3600.0;
            double gamma = (2 * Math.PI / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);
            double eqTimeMin = 229.18 * (0.000075 + 0.001868 * Math.Cos(gamma)
                - 0.032077 * Math.Sin(gamma) - 0.014615 * Math.Cos(2 * gamma)
                - 0.040849 * Math.Sin(2 * gamma));
            double decl = 0.006918 - 0.399912 * Math.Cos(gamma)
                + 0.070257 * Math.Sin(gamma) - 0.006758 * Math.Cos(2 * gamma)
                + 0.000907 * Math.Sin(2 * gamma) - 0.002697 * Math.Cos(3 * gamma)
                + 0.00148 * Math.Sin(3 * gamma);
            double trueSolarMin = ((utcHours * 60 + eqTimeMin + 4 * longitudeDeg) % 1440 + 1440) % 1440;
            double hourAngleDeg = trueSolarMin / 4 - 180;
            double lat = Rad(latitudeDeg), ha = Rad(hourAngleDeg);
            double cosZenith = Math.Sin(lat) * Math.Sin(decl)
                + Math.Cos(lat) * Math.Cos(decl) * Math.Cos(ha);
            double zenith = Math.Acos(Math.Min(1, Math.Max(-1, cosZenith)));
            s.ElevationDeg = 90 - Deg(zenith);
            double az = Deg(Math.Atan2(Math.Sin(ha),
                Math.Cos(ha) * Math.Sin(lat) - Math.Tan(decl) * Math.Cos(lat))) + 180;
            s.AzimuthDeg = ((az % 360) + 360) % 360;
            s.Rising = hourAngleDeg < 0;
            s.Phase = s.ElevationDeg > 6 ? DayPhase.Day
                : s.ElevationDeg > -6
                    ? (s.Rising ? DayPhase.Dawn : DayPhase.Dusk)
                    : DayPhase.Night;
            s.Intensity = Math.Min(1, Math.Max(0, Math.Sin(Rad(s.ElevationDeg))));
            s.Valid = true;
            return s;
        }
    }
}
