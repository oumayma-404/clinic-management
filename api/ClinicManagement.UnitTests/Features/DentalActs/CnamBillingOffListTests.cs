using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Services;
using ClinicManagement.Domain.Common;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.DentalActs;

/// <summary>
/// The invoice's CNAM split and the annual ceiling read go through the same calculator as the editor's estimate, so
/// an act CNAM's list does not carry must count for nothing there too — with the STMDLP cotations seeded, an old
/// invoice line naming an implant would otherwise show a « part CNAM ».
/// </summary>
public class CnamBillingOffListTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly DateTime CareDate = new(2026, 7, 21, 0, 0, 0, DateTimeKind.Utc);

    private static (CnamBillingCalculator Calculator, Guid Implant, Guid Capuchon) Build()
    {
        var implant = new DentalActCode(Guid.NewGuid(), ClinicId, "DCH090010", "Implant", "Implantologie", "D", 200m);
        var capuchon = new DentalActCode(Guid.NewGuid(), ClinicId, "DCH020010", "Capuchon", "Soins chirurgicaux", "D", 10m);

        var acts = new Mock<IDentalActCodeRepository>();
        acts.Setup(r => r.GetAllAsync(
                It.IsAny<bool>(), It.IsAny<string?>(), It.IsAny<string?>(), It.IsAny<PageRequest?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new PagedResult<DentalActCode>([implant, capuchon], 1, 2, 2));

        var catalog = new Mock<ICnamCatalogRepository>();
        catalog.Setup(r => r.GetAllLetterValuesAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync([new CnamLetterValue(Guid.NewGuid(), ClinicId, "D", 3m)]);

        return (new CnamBillingCalculator(acts.Object, catalog.Object), implant.Id, capuchon.Id);
    }

    [Fact]
    public async Task An_Implant_Line_Is_Wholly_Out_Of_Pocket()
    {
        var (calculator, implant, capuchon) = Build();

        var split = await calculator.ComputeAsync(
            [new CnamBillingLine(implant, 900m), new CnamBillingLine(capuchon, 50m)],
            documentTotal: 950m, patientDateOfBirth: null, CareDate);

        Assert.Equal(10m * 3m * 0.60m, split.Reimbursable);
        Assert.Equal(950m - 18m, split.OutOfPocket);
    }

    [Fact]
    public async Task An_Implant_Line_Consumes_No_Ceiling()
    {
        var (calculator, implant, _) = Build();

        var consumption = await calculator.ComputeCeilingConsumptionAsync(
            [new CnamBillingLine(implant, 900m)], patientDateOfBirth: null, CareDate);

        Assert.Equal(0m, consumption.Consuming);
        Assert.Equal(0m, consumption.HorsPlafond);
    }
}
