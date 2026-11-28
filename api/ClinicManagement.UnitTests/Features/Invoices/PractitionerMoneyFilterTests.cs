using ClinicManagement.UnitTests.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Domain.Common;
using ClinicManagement.Application.Features.Dashboard;
using ClinicManagement.Application.Features.Dashboard.Readers;
using ClinicManagement.Application.Features.Invoices.Queries;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Invoices;

/// <summary>
/// cabinet-de-groupe round 2, C5 and C6 — under « Praticien : Dr B » the money totals are Dr B's. /factures' totals
/// ignored the filter its own list applied; the dashboard's « Remboursements » (and so « Net ») stayed whole-cabinet.
/// Both now narrow through the NOTE's practitioner, the one rule the list, « Encaissé » and « Facturé » already use.
/// </summary>
public class PractitionerMoneyFilterTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid DoctorB = Guid.Parse("bbbbbbbb-0000-0000-0000-000000000002");
    private static readonly DateTime FixedNow = new(2026, 6, 15, 10, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime From = new(2026, 6, 1, 0, 0, 0, DateTimeKind.Utc);
    private static readonly DateTime To = new(2026, 6, 30, 23, 59, 59, DateTimeKind.Utc);

    private readonly Mock<IInvoiceRepository> _invoices = new();
    private readonly Mock<ITreatmentPlanRepository> _plans = new();
    private readonly Mock<ICreditNoteRepository> _creditNotes = new();
    private readonly Mock<IExpenseRepository> _expenses = new();
    private readonly Mock<ICurrentClinicResolver> _clinicResolver = new();

    public PractitionerMoneyFilterTests()
    {
        _clinicResolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(Result<Guid>.Success(ClinicId));
        _invoices.Setup(r => r.GetTreatmentPlanLinksAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<(Guid, Guid, string?, InvoiceStatus, decimal TotalTtc, decimal Outstanding)>());
        _creditNotes.Setup(r => r.GetTotalsForInvoicesAsync(It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, decimal>());

        // Whole cabinet vs Dr B, per read. A read that forgets the filter answers the cabinet's figure.
        _invoices.Setup(r => r.GetCollectedBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(1000m);
        _invoices.Setup(r => r.GetCollectedBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), DoctorB, It.IsAny<CancellationToken>()))
            .ReturnsAsync(400m);
        _creditNotes.Setup(r => r.GetRefundedBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(300m);
        _creditNotes.Setup(r => r.GetRefundedBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), DoctorB, It.IsAny<CancellationToken>()))
            .ReturnsAsync(50m);
        _invoices.Setup(r => r.GetInvoicedBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<Guid?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(0m);
        _plans.Setup(r => r.GetInstallmentCollectedBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(200m);
        _expenses.Setup(r => r.GetTotalBetweenAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(100m);
        _invoices.Setup(r => r.GetOutstandingByPatientAsync(ClinicId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<(Guid, decimal, DateTime?)>());
        _plans.Setup(r => r.GetInstallmentOutstandingByPatientAsync(ClinicId, It.IsAny<DateTime>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<(Guid, decimal, DateTime?)>());
    }

    private static Invoice Issued(decimal total, Guid? doctorId, decimal paid)
    {
        var invoice = new Invoice(Guid.NewGuid(), ClinicId, Guid.NewGuid());
        invoice.SetDoctor(doctorId);
        invoice.SetLines(new[] { ("Couronne", 1, total) });
        invoice.Issue($"2026-{Random.Shared.Next(1000, 9999)}");
        if (paid > 0)
        {
            invoice.RecordPayment(paid, PaymentMethod.Cash, From.AddDays(2));
        }

        return invoice;
    }

    private GetInvoiceRevenueQueryHandler Revenue() => new(
        _invoices.Object, _plans.Object, _creditNotes.Object, _clinicResolver.Object,
        NullLogger<GetInvoiceRevenueQueryHandler>.Instance);

    // C5 — the list's own semantics: the invoice read is asked for Dr B's notes, the cash and the avoirs too.
    [Fact]
    public async Task Factures_Totals_Follow_The_Praticien_Filter()
    {
        var hers = Issued(500m, DoctorB, paid: 400m);
        _invoices.Setup(r => r.GetFilteredAsync(
                ClinicId, From, To, null, null, It.IsAny<string?>(), It.IsAny<PageRequest?>(), DoctorB, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { hers }.AsPage());

        var result = await Revenue().Handle(new GetInvoiceRevenueQuery { From = From, To = To, DoctorId = DoctorB }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(500m, result.Value!.TotalInvoiced);
        Assert.Equal(100m, result.Value.Outstanding);
        // 400 on her notes − 50 refunded on her notes; the devis échéances are not hers to claim (dashboard's rule).
        Assert.Equal(350m, result.Value.TotalCollected);
        Assert.Equal(0m, result.Value.CollectedOnTreatmentPlans);
    }

    // C5 — no filter: the whole cabinet, exactly as before.
    [Fact]
    public async Task Factures_Totals_Without_A_Filter_Are_The_Cabinets()
    {
        var a = Issued(700m, null, paid: 700m);
        _invoices.Setup(r => r.GetFilteredAsync(
                ClinicId, From, To, null, null, It.IsAny<string?>(), It.IsAny<PageRequest?>(), null, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { a }.AsPage());

        var result = await Revenue().Handle(new GetInvoiceRevenueQuery { From = From, To = To }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(1000m + 200m - 300m, result.Value!.TotalCollected);
        Assert.Equal(200m, result.Value.CollectedOnTreatmentPlans);
    }

    // C5 — the page's arrival branch (no dates) narrows too, through the notes it reads.
    [Fact]
    public async Task Factures_Totals_Without_Dates_Follow_The_Filter()
    {
        var hers = Issued(500m, DoctorB, paid: 500m);
        _invoices.Setup(r => r.GetFilteredAsync(
                ClinicId, null, null, null, null, It.IsAny<string?>(), It.IsAny<PageRequest?>(), DoctorB, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new[] { hers }.AsPage());

        var result = await Revenue().Handle(new GetInvoiceRevenueQuery { DoctorId = DoctorB }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(500m, result.Value!.TotalCollected);
        _plans.Verify(r => r.GetInstallmentCollectedBetweenAsync(
            It.IsAny<Guid>(), It.IsAny<DateTime>(), It.IsAny<DateTime>(), It.IsAny<IReadOnlyCollection<Guid>>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    // C6 — under « Dr B », « Remboursements » are the avoirs on Dr B's notes, and « Net » subtracts those only.
    [Fact]
    public async Task Dashboard_Refunds_And_Net_Follow_The_Praticien_Filter()
    {
        var reader = new DashboardMoneyReader(_invoices.Object, _plans.Object, _expenses.Object, _creditNotes.Object);

        var (money, _) = await reader.ReadAsync(
            ClinicId, DashboardPeriod.Resolve(DashboardPeriodKey.Month, FixedNow), FixedNow, DoctorB, CancellationToken.None);

        Assert.Equal(400m, money.Collected.Current);
        Assert.Equal(50m, money.Refunds.Current);
        Assert.Equal(400m - 50m - 100m, money.Net.Current);
        Assert.True(money.ClinicWideOutgoings);
    }

    [Fact]
    public async Task Dashboard_Refunds_Without_A_Filter_Are_The_Cabinets()
    {
        var reader = new DashboardMoneyReader(_invoices.Object, _plans.Object, _expenses.Object, _creditNotes.Object);

        var (money, _) = await reader.ReadAsync(
            ClinicId, DashboardPeriod.Resolve(DashboardPeriodKey.Month, FixedNow), FixedNow, null, CancellationToken.None);

        Assert.Equal(300m, money.Refunds.Current);
        Assert.Equal(1000m + 200m - 300m - 100m, money.Net.Current);
    }
}
