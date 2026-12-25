
using Concordia.Aura;
using NUnit.Framework;
namespace Concordia.Tests
{
    /// <summary>SY-G09 mirror. EditMode proof-blocked-runner.</summary>
    public class ForgePanelTests
    {
        [Test] public void CanCraftExact_HonestEmpty()
        {
            Assert.IsTrue(ForgePanel.CanCraft(new[]{2,1}, new[]{2,1}));
            Assert.IsFalse(ForgePanel.CanCraft(new[]{1,3}, new[]{2,1}));
            Assert.IsFalse(ForgePanel.CanCraft(new int[0], new int[0]));
            Assert.IsNotNull(ForgePanel.EmptyReason);
        }
    }
}
