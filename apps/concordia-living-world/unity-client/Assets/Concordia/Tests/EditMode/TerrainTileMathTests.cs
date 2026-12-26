using Concordia.World;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>WF-03: 2x2 km land = 16 tiles of 512 m, outside = refused,
    /// baked sample matches the source function at grid points and within
    /// 0.1 m between them (TEST height function, labelled).</summary>
    public class TerrainTileMathTests
    {
        static float TestHeight(float x, float z) => 10f + 0.01f * x + 0.02f * z; // TEST plane

        [Test]
        public void TwoKmLand_SixteenTiles()
        {
            Assert.AreEqual(4, TerrainTileMath.TilesPerSide(2000f));
            Assert.AreEqual(16, TerrainTileMath.TilesPerSide(2000f) * TerrainTileMath.TilesPerSide(2000f));
            Assert.AreEqual(512f, TerrainTileMath.TileSizeM);
        }

        [Test]
        public void TileAt_InsideAndOutside()
        {
            Assert.IsTrue(TerrainTileMath.TryTileAt(2000f, -999f, -999f, out var a));
            Assert.AreEqual("t0_0", a.Id);
            Assert.IsTrue(TerrainTileMath.TryTileAt(2000f, 999f, 999f, out var b));
            Assert.AreEqual("t3_3", b.Id);
            Assert.AreEqual(1000f, b.MaxX, 0.001f); // edge tile clipped to land
            Assert.IsFalse(TerrainTileMath.TryTileAt(2000f, 1000f, 0f, out _));
            Assert.IsFalse(TerrainTileMath.TryTileAt(2000f, 0f, -1001f, out _));
        }

        [Test]
        public void BakedSample_MatchesSourceWithinTolerance()
        {
            var tile = TerrainTileMath.MakeTile(2000f, 1, 2);
            const int n = 65;
            var heights = new float[n * n];
            for (int iz = 0; iz < n; iz++)
                for (int ix = 0; ix < n; ix++)
                {
                    float x = tile.MinX + (tile.MaxX - tile.MinX) * ix / (n - 1);
                    float z = tile.MinZ + (tile.MaxZ - tile.MinZ) * iz / (n - 1);
                    heights[iz * n + ix] = TestHeight(x, z);
                }
            // Plane is bilinear-exact: every sample matches the source.
            for (float x = tile.MinX; x <= tile.MaxX; x += 37.5f)
                for (float z = tile.MinZ; z <= tile.MaxZ; z += 41.25f)
                    Assert.AreEqual(TestHeight(x, z),
                        TerrainTileMath.SampleBaked(tile, heights, n, x, z),
                        TerrainTileMath.HeightToleranceM);
            Assert.AreEqual(1, TerrainTileMath.LodStride(3));
            Assert.AreEqual(2, TerrainTileMath.LodStride(2));
            Assert.AreEqual(4, TerrainTileMath.LodStride(1));
            Assert.AreEqual(8, TerrainTileMath.LodStride(0));
        }
    }
}
