using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.Features.Invoices.Commands;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;

namespace ClinicManagement.UnitTests.Features.Invoices;

/// <summary>
/// Cabinet de groupe A6 — a note's attribution is correctable, on any status, and only to this cabinet's roster.
/// A note typed at the desk was credited to whoever typed it, with nothing able to correct it.
/// </summary>
public class SetInvoiceDoctorCommandTests
{
    private static readonly Guid ClinicId = Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");
    private static readonly Guid OtherClinicId = Guid.Parse("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb");

    private readonly Mock<IInvoiceRepository> _invoices = new();
    private readonly Mock<IDoctorRepository> _doctors = new();
    private readonly Mock<IPatientRepository> _patients = new();
    private readonly Mock<ICreditNoteRepository> _creditNotes = new();
    private readonly Mock<ICurrentClinicResolver> _resolver = new();
    private readonly Mock<IUnitOfWork> _uow = new();

    public SetInvoiceDoctorCommandTests()
    {
        _resolver.Setup(r => r.GetClinicIdAsync(It.IsAny<CancellationToken>())).ReturnsAsync(Result<Guid>.Success(ClinicId));
        _creditNotes.Setup(r => r.GetByInvoiceIdAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(Array.Empty<CreditNote>());
    }

    private SetInvoiceDoctorCommandHandler Handler() => new(
        _invoices.Object, _doctors.Object, _patients.Object, _creditNotes.Object, _resolver.Object, _uow.Object,
        NullLogger<SetInvoiceDoctorCommandHandler>.Instance);

    private Invoice NoteOf(Guid clinicId)
    {
        var invoice = new Invoice(Guid.NewGuid(), clinicId, Guid.NewGuid());
        _invoices.Setup(r => r.GetByIdAsync(invoice.Id, It.IsAny<CancellationToken>())).ReturnsAsync(invoice);
        return invoice;
    }

    private Doctor DoctorOf(Guid clinicId)
    {
        var doctor = new Doctor(Guid.NewGuid(), clinicId, "Brahim", "Saïdi", "Dentist");
        _doctors.Setup(r => r.GetByIdAsync(doctor.Id, It.IsAny<CancellationToken>())).ReturnsAsync(doctor);
        return doctor;
    }

    [Fact]
    public async Task The_note_is_credited_to_the_named_dentist_and_says_so()
    {
        var note = NoteOf(ClinicId);
        var drB = DoctorOf(ClinicId);

        var result = await Handler().Handle(
            new SetInvoiceDoctorCommand { Id = note.Id, DoctorId = drB.Id, Version = 7 }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Equal(drB.Id, note.DoctorId);
        Assert.Equal("Brahim Saïdi", result.Value!.DoctorName);
        // Validated against the copy the user was reading, like every other correction.
        _uow.Verify(u => u.SetExpectedVersion(note, 7u), Times.Once);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Once);
    }

    [Fact]
    public async Task A_dentist_of_another_cabinet_is_refused_by_code_and_nothing_is_saved()
    {
        var note = NoteOf(ClinicId);
        var foreign = DoctorOf(OtherClinicId);

        var result = await Handler().Handle(
            new SetInvoiceDoctorCommand { Id = note.Id, DoctorId = foreign.Id }, CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal(SetInvoiceDoctorCommandHandler.DoctorNotFoundCode, result.Code);
        Assert.Null(note.DoctorId);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Another_cabinets_note_reads_as_not_found()
    {
        var note = NoteOf(OtherClinicId);

        var result = await Handler().Handle(
            new SetInvoiceDoctorCommand { Id = note.Id, DoctorId = null }, CancellationToken.None);

        Assert.True(result.IsFailure);
        _uow.Verify(u => u.SaveChangesAsync(It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task Null_clears_the_attribution()
    {
        var note = NoteOf(ClinicId);
        note.SetDoctor(DoctorOf(ClinicId).Id);

        var result = await Handler().Handle(
            new SetInvoiceDoctorCommand { Id = note.Id, DoctorId = null }, CancellationToken.None);

        Assert.True(result.IsSuccess, result.Error);
        Assert.Null(note.DoctorId);
    }
}
