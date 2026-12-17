using ClinicManagement.Application.Features.Platform;
using ClinicManagement.Infrastructure.Persistence;
using ClinicManagement.Infrastructure.Repositories;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary>The « Utilisation » reads filter and aggregate in SQL; compiled through Npgsql, never connected (<c>RecallQueryTranslationTests</c>' technique).</summary>
public class PlatformUsageQueryTranslationTests
{
    private static ApplicationDbContext Context() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Database=translation_only;Username=none;Password=none")
            .Options);

    [Fact]
    public void The_Audit_Read_Filters_Cabinets_Actors_And_Types_In_Sql()
    {
        using var db = Context();
        var criteria = PlatformUsageRules.AuditCriteria(
            [Guid.Parse("aaaaaaaa-0000-0000-0000-000000000001")],
            new DateTime(2026, 12, 7, 23, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 17, 23, 0, 0, DateTimeKind.Utc));

        var sql = PlatformUsageRepository.AuditRowsQuery(db, criteria).ToQueryString();

        Assert.Contains("\"ClinicId\" = ANY (", sql);
        Assert.Contains("\"EntityType\" = ANY (", sql);
        Assert.Equal(criteria.ExcludedActorPrefixes.Count, CountOf(sql, "\"UserId\" NOT LIKE"));
    }

    [Fact]
    public void The_Waiting_Room_Is_One_Aggregated_Row_Per_Cabinet()
    {
        using var db = Context();

        var sql = PlatformUsageRepository.WaitingRoomQuery(db).ToQueryString();

        Assert.Contains("GROUP BY", sql);
        Assert.Contains("avg(", sql, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("max(", sql, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("DentalRecords", sql);
    }

    private static int CountOf(string text, string fragment) =>
        (text.Length - text.Replace(fragment, string.Empty, StringComparison.Ordinal).Length) / fragment.Length;
}
