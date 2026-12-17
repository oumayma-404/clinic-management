using MediatR;
using Microsoft.Extensions.Logging;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Invoices.Commands;

/// <summary>
/// Change which practitioner a note d'honoraires is credited to (cabinet de groupe A6) — the devis' own
/// <c>SetTreatmentPlanDoctorCommand</c>, one aggregate over. A note typed at the desk was credited to whoever typed
/// it and nothing could correct that.
///
/// <para>⚠️ <b>Attribution only, on any status.</b> The cabinet has one matricule fiscal, so the dentist is
/// printed nowhere on the note: correcting who earned it rewrites no fiscal document, which is why an issued or
/// paid note is as correctable as a draft. <c>null</c> clears it — many notes genuinely name nobody.</para>
/// </summary>
public class SetInvoiceDoctorCommand : IRequest<Result<InvoiceDto>>
{
    public Guid Id { get; set; }

    /// <summary>The practitioner, or <c>null</c> to clear the attribution.</summary>
    public Guid? DoctorId { get; set; }

    /// <summary>The <c>Version</c> the client read; <c>0</c> skips the check (see <c>IUnitOfWork.SetExpectedVersion</c>).</summary>
    public uint Version { get; set; }
}

public class SetInvoiceDoctorCommandHandler : IRequestHandler<SetInvoiceDoctorCommand, Result<InvoiceDto>>
{
    /// <summary>The refusal for a practitioner who is not on this cabinet's roster.</summary>
    public const string DoctorNotFoundCode = "practitioner_not_found";

    private readonly IInvoiceRepository _invoiceRepository;
    private readonly IDoctorRepository _doctorRepository;
    private readonly IPatientRepository _patientRepository;
    private readonly ICreditNoteRepository _creditNoteRepository;
    private readonly ICurrentClinicResolver _clinicResolver;
    private readonly IUnitOfWork _unitOfWork;
    private readonly ILogger<SetInvoiceDoctorCommandHandler> _logger;

    public SetInvoiceDoctorCommandHandler(
        IInvoiceRepository invoiceRepository,
        IDoctorRepository doctorRepository,
        IPatientRepository patientRepository,
        ICreditNoteRepository creditNoteRepository,
        ICurrentClinicResolver clinicResolver,
        IUnitOfWork unitOfWork,
        ILogger<SetInvoiceDoctorCommandHandler> logger)
    {
        _invoiceRepository = invoiceRepository;
        _doctorRepository = doctorRepository;
        _patientRepository = patientRepository;
        _creditNoteRepository = creditNoteRepository;
        _clinicResolver = clinicResolver;
        _unitOfWork = unitOfWork;
        _logger = logger;
    }

    public async Task<Result<InvoiceDto>> Handle(SetInvoiceDoctorCommand request, CancellationToken cancellationToken)
    {
        try
        {
            var clinicResult = await _clinicResolver.GetClinicIdAsync(cancellationToken);
            if (clinicResult.IsFailure)
            {
                return Result<InvoiceDto>.Failure(clinicResult.Error ?? "Cabinet introuvable.");
            }
            var clinicId = clinicResult.Value;

            var invoice = await _invoiceRepository.GetByIdAsync(request.Id, cancellationToken);
            if (invoice == null || invoice.ClinicId != clinicId)
            {
                return Result<InvoiceDto>.Failure("Facture introuvable.");
            }

            string? doctorName = null;
            Guid? doctorId = request.DoctorId is { } id && id != Guid.Empty ? id : null;
            if (doctorId is { } chosen)
            {
                // Retired practitioners included: a past note may be credited to a dentist who has since left.
                var doctor = await _doctorRepository.GetByIdAsync(chosen, cancellationToken);
                if (doctor == null || doctor.ClinicId != clinicId)
                {
                    return Result<InvoiceDto>.Failure("Practitioner not found in this clinic.", DoctorNotFoundCode);
                }
                doctorName = doctor.FullName;
            }

            invoice.SetDoctor(doctorId);

            _unitOfWork.SetExpectedVersion(invoice, request.Version);
            await _invoiceRepository.UpdateAsync(invoice, cancellationToken);
            await _unitOfWork.SaveChangesAsync(cancellationToken);

            _logger.LogInformation(
                "Invoice {InvoiceId} attributed to doctor {DoctorId}", invoice.Id, invoice.DoctorId);

            var patient = await _patientRepository.GetByIdAsync(invoice.PatientId, cancellationToken);
            var creditNotes = await _creditNoteRepository.GetByInvoiceIdAsync(invoice.Id, cancellationToken);
            return Result<InvoiceDto>.Success(invoice.ToDto(patient?.GetFullName(), creditNotes, doctorName));
        }
        catch (InvalidOperationException ex)
        {
            return Result<InvoiceDto>.Failure(ex.Message);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            _logger.LogError(ex, "Error setting the doctor of invoice {InvoiceId}", request.Id);
            return Result<InvoiceDto>.Failure("Erreur lors du changement de praticien.");
        }
    }
}
