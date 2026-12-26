
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G05 mirror. EditMode proof-blocked-runner.</summary>
    public class RestRetryPolicyTests
    {
        [Test] public void RetryMatrix()
        {
            int d;
            Assert.IsFalse(RestRetryPolicy.ShouldRetry(false, 0, "no_gateway", 1, "GET", false, out d));
            Assert.IsFalse(RestRetryPolicy.ShouldRetry(false, 404, "http_404", 1, "GET", false, out d));
            Assert.IsTrue(RestRetryPolicy.ShouldRetry(false, 0, "unreachable", 1, "GET", false, out d));
            Assert.AreEqual(500, d);
            Assert.IsFalse(RestRetryPolicy.ShouldRetry(false, 0, "timeout", 1, "POST", false, out d));
            Assert.IsTrue(RestRetryPolicy.ShouldRetry(false, 0, "timeout", 1, "POST", true, out d));
        }
    }
}
