using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;

namespace ClinicManagement.UnitTests.Domain;

/// <summary>
/// <c>patient-replies</c>: one answer from the reminder link, and the link's code. The answer never touches the
/// appointment; the code is stored only as a hash and must survive an SMS (GSM-7, autolinked).
/// </summary>
public class PatientReplyTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001");
    private static readonly Guid AppointmentId = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000002");
    private static readonly Guid LinkId = Guid.Parse("aaaaaaaa-0000-0000-0000-000000000003");
    private static readonly DateTime At = new(2026, 12, 9, 8, 0, 0, DateTimeKind.Utc);

    private static PatientReply Record(PatientReplyKind kind, int? late = null, PatientCancelReason? reason = null,
        string? note = null, DateTime? at = null) =>
        PatientReply.Record(ClinicId, AppointmentId, LinkId, kind, late, reason, note, at ?? At);

    [Fact]
    public void A_Confirmation_Carries_No_Delay_And_No_Reason()
    {
        var reply = Record(PatientReplyKind.Confirmed, late: 10, reason: PatientCancelReason.Sick, note: "x");

        Assert.Null(reply.LateMinutes);
        Assert.Null(reply.CancelReason);
        Assert.Null(reply.CancelNote);
        Assert.False(reply.IsOpenCancelRequest);
    }

    [Theory]
    [InlineData(5)]
    [InlineData(10)]
    [InlineData(15)]
    [InlineData(20)]
    [InlineData(30)]
    public void A_Delay_Is_One_Of_The_Offered_Choices(int minutes)
    {
        Assert.Equal(minutes, Record(PatientReplyKind.Late, late: minutes).LateMinutes);
    }

    [Theory]
    [InlineData(null)]
    [InlineData(0)]
    [InlineData(7)]
    [InlineData(45)]
    [InlineData(-5)]
    public void Any_Other_Delay_Is_Refused(int? minutes)
    {
        Assert.Throws<ArgumentOutOfRangeException>(() => Record(PatientReplyKind.Late, late: minutes));
    }

    [Fact]
    public void A_Cancel_Request_Needs_A_Reason()
    {
        Assert.Throws<ArgumentException>(() => Record(PatientReplyKind.CancelRequested));
        Assert.Throws<ArgumentException>(() => Record(PatientReplyKind.CancelRequested, reason: (PatientCancelReason)99));
    }

    [Fact]
    public void A_Cancel_Note_Is_Trimmed_And_Capped()
    {
        var reply = Record(PatientReplyKind.CancelRequested, reason: PatientCancelReason.Other, note: "  en voyage  ");
        Assert.Equal("en voyage", reply.CancelNote);
        Assert.True(reply.IsOpenCancelRequest);

        Assert.Null(Record(PatientReplyKind.CancelRequested, reason: PatientCancelReason.Sick, note: "   ").CancelNote);

        Assert.Throws<ArgumentException>(() => Record(PatientReplyKind.CancelRequested, reason: PatientCancelReason.Other,
            note: new string('a', PatientReply.MaxCancelNoteLength + 1)));
    }

    [Fact]
    public void Keep_Answers_An_Open_Cancel_Request_Once()
    {
        var reply = Record(PatientReplyKind.CancelRequested, reason: PatientCancelReason.AnotherDay);

        reply.Keep("local|desk", At.AddHours(1));

        Assert.False(reply.IsOpenCancelRequest);
        Assert.Equal("local|desk", reply.KeptByUserId);
        Assert.Throws<InvalidOperationException>(() => reply.Keep("local|desk", At.AddHours(2)));
    }

    [Fact]
    public void Keep_Refuses_Anything_But_A_Cancel_Request()
    {
        Assert.Throws<InvalidOperationException>(() => Record(PatientReplyKind.Confirmed).Keep("local|desk", At));
        Assert.Throws<InvalidOperationException>(() => Record(PatientReplyKind.Late, late: 5).Keep("local|desk", At));
    }

    [Fact]
    public void The_Same_Answer_Twice_Is_A_Double_Tap()
    {
        Assert.True(Record(PatientReplyKind.Confirmed).SameAnswerAs(PatientReplyKind.Confirmed, null));
        Assert.True(Record(PatientReplyKind.Late, late: 10).SameAnswerAs(PatientReplyKind.Late, 10));
        Assert.False(Record(PatientReplyKind.Late, late: 10).SameAnswerAs(PatientReplyKind.Late, 15));
        Assert.False(Record(PatientReplyKind.Confirmed).SameAnswerAs(PatientReplyKind.Late, 10));
    }

    [Fact]
    public void Asking_To_Cancel_After_The_Desk_Kept_The_Visit_Is_A_New_Request()
    {
        var reply = Record(PatientReplyKind.CancelRequested, reason: PatientCancelReason.Sick);
        reply.Keep("local|desk", At.AddHours(1));

        Assert.False(reply.SameAnswerAs(PatientReplyKind.CancelRequested, null));
    }

    [Fact]
    public void The_Latest_Answer_Wins_And_A_Tie_Is_Stable()
    {
        var early = Record(PatientReplyKind.Confirmed, at: At);
        var late = Record(PatientReplyKind.Late, late: 5, at: At.AddMinutes(5));

        Assert.Same(late, PatientReply.Latest(new[] { late, early }));
        Assert.Same(late, PatientReply.Latest(new[] { early, late }));
        Assert.Null(PatientReply.Latest(Array.Empty<PatientReply>()));

        var a = Record(PatientReplyKind.Confirmed, at: At);
        var b = Record(PatientReplyKind.Confirmed, at: At);
        Assert.Same(PatientReply.Latest(new[] { a, b }), PatientReply.Latest(new[] { b, a }));
    }

    [Fact]
    public void A_Code_Is_Eight_Base62_Characters_And_Two_Codes_Differ()
    {
        var codes = Enumerable.Range(0, 50).Select(_ => PatientReplyLink.MintCode()).ToList();

        Assert.All(codes, c =>
        {
            Assert.Equal(PatientReplyLink.CodeLength, c.Length);
            Assert.True(PatientReplyLink.IsWellFormed(c));
            // GSM-7 clean and autolink-safe: ASCII letters and digits only.
            Assert.All(c, ch => Assert.True(char.IsAsciiLetterOrDigit(ch)));
        });
        Assert.Equal(codes.Count, codes.Distinct(StringComparer.Ordinal).Count());
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("K7p2Qx9")]
    [InlineData("K7p2Qx9mW")]
    [InlineData("K7p2Qx9-")]
    [InlineData("K7p2Qx9é")]
    public void A_Malformed_Code_Is_Never_Looked_Up(string? code)
    {
        Assert.False(PatientReplyLink.IsWellFormed(code));
    }

    [Fact]
    public void Only_The_Hash_Of_The_Code_Is_Stored()
    {
        const string code = "K7p2Qx9m";
        var link = PatientReplyLink.Issue(ClinicId, AppointmentId, Guid.NewGuid(), code, At);

        Assert.Equal(PatientReplyLink.HashCode(code), link.TokenHash);
        Assert.Equal(64, link.TokenHash.Length);
        Assert.DoesNotContain(code, link.TokenHash);
        // Case matters in base62: a code differing only in case is another code.
        Assert.NotEqual(PatientReplyLink.HashCode("k7p2Qx9m"), link.TokenHash);
    }

    [Fact]
    public void A_Link_Refuses_A_Malformed_Code()
    {
        Assert.Throws<ArgumentException>(() => PatientReplyLink.Issue(ClinicId, AppointmentId, Guid.NewGuid(), "short", At));
    }
}
