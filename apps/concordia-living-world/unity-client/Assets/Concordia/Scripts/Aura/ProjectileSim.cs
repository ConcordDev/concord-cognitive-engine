
using System;
namespace Concordia.Aura
{
    /// <summary>SY-C25 projectile step mirror (server sim wins;
    /// concordia-projectile.js). Gravity 9.81, max range 80m cites
    /// combat-netcode ranged reach. cf.combat.projectiles OFF.</summary>
    public static class ProjectileSim
    {
        public const float GravityMps2 = 9.81f;
        public const float MaxRangeM = 80f;
        /// <summary>Segment-point distance (collision core).</summary>
        public static float SegmentPointDistance(
            float p0x, float p0y, float p0z,
            float p1x, float p1y, float p1z,
            float cx, float cy, float cz)
        {
            float dx = p1x-p0x, dy = p1y-p0y, dz = p1z-p0z;
            float len2 = dx*dx + dy*dy + dz*dz;
            float t = len2 == 0f ? 0f
                : ((cx-p0x)*dx + (cy-p0y)*dy + (cz-p0z)*dz) / len2;
            t = t < 0f ? 0f : (t > 1f ? 1f : t);
            float ox = cx - (p0x + dx*t), oy = cy - (p0y + dy*t),
                  oz = cz - (p0z + dz*t);
            return (float)Math.Sqrt(ox*ox + oy*oy + oz*oz);
        }
    }
}
