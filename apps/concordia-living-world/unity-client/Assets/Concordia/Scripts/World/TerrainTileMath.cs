using System;

namespace Concordia.World
{
    /// <summary>
    /// WF-03 terrain tile math (C# mirror of scripts/concordia/
    /// terrain-tiles.mjs — same constants, same edge-inclusive sampling
    /// so neighbouring tiles share edge heights exactly). Behind
    /// cf.world.cells (default OFF); legacy ContinentStream untouched.
    /// The batchmode baker that writes tile assets is Editor work
    /// (proof-blocked-runner); this pure math is EditMode-testable.
    /// </summary>
    public static class TerrainTileMath
    {
        public const float TileSizeM = 512f;
        public const float HeightToleranceM = 0.1f;

        public struct Tile
        {
            public int Tx, Tz;
            public float MinX, MinZ, MaxX, MaxZ;
            public float CenterX => (MinX + MaxX) * 0.5f;
            public float CenterZ => (MinZ + MaxZ) * 0.5f;
            public string Id => "t" + Tx + "_" + Tz;
        }

        public static int TilesPerSide(float sideM, float tileM = TileSizeM) =>
            sideM > 0f && tileM > 0f ? (int)Math.Ceiling(sideM / tileM) : 0;

        /// <summary>Tile containing x,z in a land centred on origin, or
        /// false when outside the land (never clamped into a tile).</summary>
        public static bool TryTileAt(float sideM, float x, float z, out Tile tile,
            float tileM = TileSizeM)
        {
            tile = default;
            if (x < -sideM / 2f || x >= sideM / 2f || z < -sideM / 2f || z >= sideM / 2f)
                return false;
            int tx = (int)Math.Floor((x + sideM / 2f) / tileM);
            int tz = (int)Math.Floor((z + sideM / 2f) / tileM);
            tile = MakeTile(sideM, tx, tz, tileM);
            return true;
        }

        public static Tile MakeTile(float sideM, int tx, int tz, float tileM = TileSizeM)
        {
            float minX = -sideM / 2f + tx * tileM;
            float minZ = -sideM / 2f + tz * tileM;
            return new Tile
            {
                Tx = tx, Tz = tz, MinX = minX, MinZ = minZ,
                MaxX = Math.Min(minX + tileM, sideM / 2f),
                MaxZ = Math.Min(minZ + tileM, sideM / 2f),
            };
        }

        /// <summary>Bilinear sample of a baked height grid (row-major z
        /// then x, edges inclusive), clamped to the tile.</summary>
        public static float SampleBaked(Tile tile, float[] heights, int samplesPerSide,
            float x, float z)
        {
            int n = samplesPerSide;
            float fx = Clamp01((x - tile.MinX) / (tile.MaxX - tile.MinX)) * (n - 1);
            float fz = Clamp01((z - tile.MinZ) / (tile.MaxZ - tile.MinZ)) * (n - 1);
            int ix = Math.Min(n - 2, (int)Math.Floor(fx));
            int iz = Math.Min(n - 2, (int)Math.Floor(fz));
            float dx = fx - ix, dz = fz - iz;
            return heights[iz * n + ix] * (1 - dx) * (1 - dz)
                 + heights[iz * n + ix + 1] * dx * (1 - dz)
                 + heights[(iz + 1) * n + ix] * (1 - dx) * dz
                 + heights[(iz + 1) * n + ix + 1] * dx * dz;
        }

        public static int LodStride(int layer) =>
            layer >= 3 ? 1 : layer == 2 ? 2 : layer == 1 ? 4 : 8;

        static float Clamp01(float v) => v < 0f ? 0f : v > 1f ? 1f : v;
    }
}
