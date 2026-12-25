
using Concordia.Aura;
using NUnit.Framework;

namespace Concordia.Tests
{
    /// <summary>AN-F23: deadzone/expo/sensitivity. EditMode proof-blocked-runner.</summary>
    public class GamepadLookTests
    {
        [Test]
        public void DeadzoneAndExpo()
        {
            float ox, oy;
            GamepadLook.ShapeStick(0.1f, 0f, 0.15f, 1.6f, out ox, out oy);
            Assert.AreEqual(0f, ox, 1e-6f);
            GamepadLook.ShapeStick(1f, 0f, 0.15f, 1f, out ox, out oy);
            Assert.AreEqual(1f, ox, 1e-6f);
            GamepadLook.ShapeStick(0.5f, 0f, 0f, 2f, out ox, out oy);
            Assert.AreEqual(0.25f, ox, 1e-6f);
        }

        [Test]
        public void LookDelta_FlagOffRaw_FlagOnShaped()
        {
            float yaw, pitch;
            GamepadLook.LookDelta(0.05f, 0f, 1f, 2f, 0.15f, 1.6f, false, false, out yaw, out pitch);
            Assert.AreEqual(9f, yaw, 1e-4f);
            GamepadLook.LookDelta(0.05f, 0f, 1f, 2f, 0.15f, 1.6f, false, true, out yaw, out pitch);
            Assert.AreEqual(0f, yaw, 1e-6f);
        }
    }
}
