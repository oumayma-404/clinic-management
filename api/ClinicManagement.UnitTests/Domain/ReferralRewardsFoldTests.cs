using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Services;
using Xunit;

namespace ClinicManagement.UnitTests.Domain;

/// <summary>
/// The parrainage fold (<c>clinic-referral</c>): a friend's first payment earns a 20 % remise, remises stack on the
/// referrer's next payment, at most five are ever earned, and a cancelled payment on either side corrects the answer
/// with nothing stored.
///
/// <para>The load-bearing case is <see cref="Seven_Friends_Paying_Earn_Five_Remises_In_The_Order_They_Paid"/>: the
/// limit is decided by who PAID first, never by who signed up first — a friend who joins early and pays late must not
/// take the place of one who paid.</para>
/// </summary>
public class ReferralRewardsFoldTests
{
    private static readonly DateTime T0 = new(2026, 10, 1, 9, 0, 0, DateTimeKind.Utc);

    private static ReferralFacts Friend(
        int signedUpDay, int? paidDay = null, Guid? spentOn = null, bool spentStillStands = true, int percent = 20) =>
        new(Guid.NewGuid(), T0.AddDays(signedUpDay), percent,
            paidDay is { } p ? T0.AddDays(p) : null,
            spentOn,
            spentOn is not null && spentStillStands);

    [Fact]
    public void Nobody_Has_Paid_Yet_So_Every_Friend_Is_In_Trial()
    {
        var fold = ReferralRewards.Fold(new[] { Friend(0), Friend(1) });

        Assert.All(fold.Lines, l => Assert.Equal(ReferralRewardStatus.Trial, l.Status));
        Assert.Equal(0, fold.AvailableCount);
        Assert.Equal(0, fold.AvailablePercent);
    }

    [Fact]
    public void Three_Paying_Friends_Stack_To_Sixty_Percent()
    {
        var fold = ReferralRewards.Fold(new[] { Friend(0, 3), Friend(1, 4), Friend(2, 5), Friend(3) });

        Assert.Equal(3, fold.AvailableCount);
        Assert.Equal(60, fold.AvailablePercent);
        Assert.Equal(3, fold.AvailableReferralIds.Count);
    }

    [Fact]
    public void Seven_Friends_Paying_Earn_Five_Remises_In_The_Order_They_Paid()
    {
        // Signed up 0..6, but paid in the REVERSE order: the last two to pay are the first two who signed up.
        var friends = Enumerable.Range(0, 7).Select(i => Friend(i, 20 - i)).ToList();

        var fold = ReferralRewards.Fold(friends);

        Assert.Equal(5, fold.AvailableCount);
        Assert.Equal(100, fold.AvailablePercent);
        Assert.Equal(ReferralRewardStatus.BeyondLimit, fold.Lines[0].Status);
        Assert.Equal(ReferralRewardStatus.BeyondLimit, fold.Lines[1].Status);
        Assert.All(fold.Lines.Skip(2), l => Assert.Equal(ReferralRewardStatus.Earned, l.Status));
    }

    [Fact]
    public void Spent_Remises_Count_Toward_The_Limit()
    {
        var payment = Guid.NewGuid();
        var friends = Enumerable.Range(0, 5).Select(i => Friend(i, i + 1, spentOn: payment)).ToList();
        friends.Add(Friend(6, 10));

        var fold = ReferralRewards.Fold(friends);

        Assert.Equal(5, fold.UsedCount);
        Assert.Equal(0, fold.AvailableCount);
        Assert.Equal(ReferralRewardStatus.BeyondLimit, fold.Lines[5].Status);
    }

    [Fact]
    public void A_Remise_Spent_On_A_Payment_Since_Cancelled_Comes_Back()
    {
        var fold = ReferralRewards.Fold(new[] { Friend(0, 1, spentOn: Guid.NewGuid(), spentStillStands: false) });

        Assert.Equal(ReferralRewardStatus.Earned, fold.Lines[0].Status);
        Assert.Equal(0, fold.UsedCount);
        Assert.Equal(1, fold.AvailableCount);
    }

    [Fact]
    public void A_Friend_Whose_Only_Payment_Was_Cancelled_Is_Back_In_Trial()
    {
        // The repository derives « paid » from live payments only, so a cancelled one reaches the fold as no payment.
        var fold = ReferralRewards.Fold(new[] { Friend(0, paidDay: null) });

        Assert.Equal(ReferralRewardStatus.Trial, fold.Lines[0].Status);
    }

    [Fact]
    public void A_Spent_Remise_Stays_Spent_Even_If_The_Friends_Payment_Was_Cancelled_Since()
    {
        // The money was already given: the limit counts remises given, not friends still paying.
        var fold = ReferralRewards.Fold(new[] { Friend(0, paidDay: null, spentOn: Guid.NewGuid()) });

        Assert.Equal(ReferralRewardStatus.Used, fold.Lines[0].Status);
        Assert.Equal(1, fold.UsedCount);
    }

    [Fact]
    public void The_Percent_Promised_When_The_Friend_Signed_Up_Is_The_One_Applied()
    {
        var fold = ReferralRewards.Fold(new[] { Friend(0, 1, percent: 15), Friend(1, 2) });

        Assert.Equal(35, fold.AvailablePercent);
    }

    [Fact]
    public void Referral_Cannot_Name_The_Same_Cabinet_On_Both_Sides()
    {
        var id = Guid.NewGuid();

        Assert.Throws<ArgumentException>(() =>
            Referral.Create(id, id, "K7M4QX", 20, ReferralSource.Signup, T0));
    }

    [Theory]
    [InlineData("k7m4-qx", "K7M4QX")]
    [InlineData(" K7 M4 QX ", "K7M4QX")]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void A_Typed_Code_Is_Normalised(string? typed, string? expected) =>
        Assert.Equal(expected, ReferralCodeFormat.Normalize(typed));

    [Theory]
    [InlineData("K7M4QX", true)]
    [InlineData("K7M4Q0", false)] // 0 is not in the alphabet
    [InlineData("K7M4QO", false)] // nor O
    [InlineData("K7M4Q1", false)] // nor 1
    [InlineData("K7M4QI", false)] // nor I
    [InlineData("K7M4Q", false)]
    [InlineData("K7M4QXY", false)]
    public void Only_Six_Unambiguous_Symbols_Make_A_Code(string code, bool wellFormed) =>
        Assert.Equal(wellFormed, ReferralCodeFormat.IsWellFormed(code));

    [Fact]
    public void A_Cabinet_Keeps_The_Code_It_Was_Given()
    {
        var clinic = new Clinic(Guid.NewGuid(), "Cabinet Ben Ali", null, null, null, null, "Tunis");
        clinic.AssignReferralCode("K7M4QX");

        Assert.Throws<InvalidOperationException>(() => clinic.AssignReferralCode("ABCDEF"));
        Assert.Equal("K7M4QX", clinic.ReferralCode);
    }
}
