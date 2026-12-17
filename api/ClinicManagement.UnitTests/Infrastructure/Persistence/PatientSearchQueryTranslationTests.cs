using System.Reflection;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using ClinicManagement.Infrastructure.Persistence;
using ClinicManagement.Infrastructure.Repositories;
using Microsoft.EntityFrameworkCore;
using Xunit;

namespace ClinicManagement.UnitTests.Infrastructure.Persistence;

/// <summary>
/// The patients search asks the database for a patient number (« 247 », « N° 247 ») as an exact match OR'd beside the
/// name and telephone matches — compiled by Npgsql with <c>ToQueryString()</c>, never connected (RecallQueryTranslationTests' technique).
/// </summary>
public class PatientSearchQueryTranslationTests
{
    private static ApplicationDbContext Context() =>
        new(new DbContextOptionsBuilder<ApplicationDbContext>()
            .UseNpgsql("Host=localhost;Database=translation_only;Username=none;Password=none")
            .Options);

    private static string WhereClause(string term)
    {
        using var db = Context();

        // The production predicate: the one builder the list, the header search and the pickers share.
        var applySearch = typeof(PatientRepository).GetMethod("ApplySearch", BindingFlags.NonPublic | BindingFlags.Static)
            ?? throw new InvalidOperationException("PatientRepository.ApplySearch not found");
        var query = (IQueryable<Patient>)applySearch.Invoke(null, new object?[] { db.Set<Patient>().AsQueryable(), term })!;
        var sql = query.ToQueryString();

        var where = sql.IndexOf("WHERE", StringComparison.Ordinal);
        Assert.True(where >= 0, sql);
        return sql[where..];
    }

    [Theory]
    [InlineData("247")]
    [InlineData("N° 247")]
    public void A_Number_Term_Matches_The_Patient_Number_Exactly_Beside_The_Name_Match(string term)
    {
        var where = WhereClause(term);

        Assert.Matches("\"Number\" = @", where);
        Assert.Contains(" OR ", where, StringComparison.Ordinal);
        Assert.Contains("ILIKE", where, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("247")]
    [InlineData("ben")]
    public void The_Number_Is_Never_Matched_As_Text(string term)
    {
        var where = WhereClause(term);

        Assert.DoesNotMatch("\"Number\"[^=]*ILIKE", where);
        Assert.DoesNotContain("\"Number\"::text", where, StringComparison.Ordinal);
    }

    [Fact]
    public void A_Name_Term_Adds_No_Number_Predicate()
    {
        var where = WhereClause("ben");

        Assert.Contains("ILIKE", where, StringComparison.Ordinal);
        Assert.DoesNotContain("\"Number\"", where, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(PatientListSort.Name)]
    [InlineData(PatientListSort.RecentlyAdded)]
    public void A_Number_Term_Puts_That_Patient_First_Then_The_Chosen_Sort_Then_The_Id(PatientListSort sort)
    {
        var orderBy = OrderByClause("N° 12", sort);

        Assert.StartsWith("ORDER BY CASE", orderBy, StringComparison.Ordinal);
        Assert.True(orderBy.IndexOf("\"Number\"", StringComparison.Ordinal)
                    < orderBy.IndexOf(sort == PatientListSort.Name ? "\"LastName\"" : "\"CreatedAt\"", StringComparison.Ordinal),
            orderBy);
        Assert.EndsWith("\"Id\"", orderBy.TrimEnd(), StringComparison.Ordinal);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("ben")]
    [InlineData("98765432")]
    public void Any_Other_Term_Keeps_The_Chosen_Sort_Alone(string? term)
    {
        var orderBy = OrderByClause(term, PatientListSort.Name);

        Assert.DoesNotContain("\"Number\"", orderBy, StringComparison.Ordinal);
        Assert.StartsWith("ORDER BY p.\"LastName\"", orderBy, StringComparison.Ordinal);
    }

    private static string OrderByClause(string? term, PatientListSort sort)
    {
        using var db = Context();

        var orderForList = typeof(PatientRepository).GetMethod("OrderForList", BindingFlags.NonPublic | BindingFlags.Static)
            ?? throw new InvalidOperationException("PatientRepository.OrderForList not found");
        var query = (IQueryable<Patient>)orderForList.Invoke(null, new object?[] { db.Set<Patient>().AsQueryable(), sort, term })!;
        var sql = query.ToQueryString();

        var orderBy = sql.IndexOf("ORDER BY", StringComparison.Ordinal);
        Assert.True(orderBy >= 0, sql);
        return sql[orderBy..];
    }
}
