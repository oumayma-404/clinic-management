using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Authorization;
using MediatR;
using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.Invoices.Queries;
using ClinicManagement.Application.Features.Patients.Commands;
using ClinicManagement.Application.Features.Patients.Queries;

namespace ClinicManagement.API.Controllers;

/// <summary>
/// Fiches de soins. <b><c>AnyClinicRole</c> for reading and recording, <c>AdminOrDoctor</c> to delete.</b>
///
/// <para>This controller was <c>AdminOrDoctor</c> outright, which made « Dossiers médicaux » — the tab, not just
/// its buttons — return 403 for a secretary. That boundary was never true in the code it was drawn around:
/// <c>PUT /api/patients/{id}</c> is <c>AnyClinicRole</c> and writes <c>Allergies</c>, <c>MedicalHistory</c> and
/// the patient's notes, and <c>POST /api/patients</c> inserts <c>PatientMedicalHistory</c> rows — so reception
/// could always type a patient's medical history through « Modifier » and was refused reading it one tab over.
/// Practice settled it: in a Tunisian cabinet the assistant(e) is who fills much of the record in.</para>
///
/// <para>Recording is open; <b>erasing is not</b> (see <see cref="DeleteDentalRecord"/>). Every write is
/// attributable — <c>AuditSaveChangesInterceptor</c> stamps the actor on the aggregate — and the practitioner
/// credited is resolved by <c>PractitionerAttribution</c>, which puts the caller <b>last</b>, so a secretary
/// recording a dentist's work never credits themselves.</para>
/// </summary>
[ApiController]
[Route("api/patients/{patientId}/dental-records")]
[Authorize(Policy = AuthorizationPolicies.AnyClinicRole)]
public class DentalRecordsController : ApiControllerBase
{
    private readonly IMediator _mediator;

    public DentalRecordsController(IMediator mediator)
    {
        _mediator = mediator;
    }

    [HttpGet]
    public async Task<ActionResult<IEnumerable<DentalRecordDto>>> GetDentalRecords(Guid patientId)
    {
        var query = new GetDentalRecordsQuery { PatientId = patientId };
        var result = await _mediator.Send(query);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Every act this patient's fiches have recorded, priced as billable lines — what the note d'honoraires
    /// editor's « Reprendre des actes réalisés » offers.
    /// <para>
    /// ⚠️ Read-only, and it mints nothing: the editor writes a printable <c>MedicalDocument</c>, never an
    /// <c>Invoice</c>. It lives on this route because the acts are the fiches' — and the pricing rule is
    /// <c>DentalRecordInvoiceLines</c>', which is why this is a server read and not a helper in the browser.
    /// </para>
    /// <para>
    /// Placed <b>above</b> <c>[HttpPut("{id}")]</c>'s sibling literal routes for readability only; a literal
    /// segment outranks a parameterised one in ASP.NET routing whatever the declaration order.
    /// </para>
    /// </summary>
    [HttpGet("billable-lines")]
    public async Task<ActionResult<IEnumerable<BillableActLineDto>>> GetBillableActLines(Guid patientId)
    {
        var result = await _mediator.Send(new GetPatientBillableActLinesQuery { PatientId = patientId });

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// « Remplir la fiche »: reads the doctor's typed or dictated text into the fiche's fields and returns them.
    /// Persists nothing — the fiche is saved by <see cref="CreateDentalRecord"/> / <see cref="UpdateDentalRecord"/>.
    /// <para>⚠️ Not <c>[AllowsWithoutSubscription]</c>: it fills a fiche an expired cabinet cannot save, the
    /// reasoning <c>MedicalDocumentsController.PreviewFicheOrdonnance</c> states for its aperçu.</para>
    /// </summary>
    [AllowedInDemo("« Remplir la fiche »: reads the text into the open fiche and persists nothing.")]
    [RecordsNothing("Reads the text into the open fiche; its answer is the doctor's own words, never kept.")]
    [RequestSizeLimit(64 * 1024)]
    [HttpPost("read-text")]
    public async Task<ActionResult<FicheReadingDto>> ReadText(
        Guid patientId,
        [FromBody] ReadFicheTextQuery query,
        CancellationToken cancellationToken = default)
    {
        query.PatientId = patientId;
        var result = await _mediator.Send(query, cancellationToken);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// « Remplir la fiche », second reading: the notes <see cref="ReadText"/> could not place, rewritten by this
    /// installation's own model and read again. Answers suggestions the doctor taps; persists nothing.
    /// <para>⚠️ A refusal (not available · busy · failed) is a 400 with its <c>code</c>, never a 5xx: the browser
    /// reads 502–504 as « outcome unknown », and here the outcome is known — the fiche simply keeps what was read.</para>
    /// </summary>
    [AllowedInDemo("« Remplir la fiche »: suggests fields for the open fiche and persists nothing.")]
    [RecordsNothing("Suggests fields for the open fiche; its answer quotes the doctor's words, never kept.")]
    [RequestSizeLimit(64 * 1024)]
    [HttpPost("suggest")]
    public async Task<ActionResult<FicheSuggestionsDto>> Suggest(
        Guid patientId,
        [FromBody] SuggestFromFicheTextQuery query,
        CancellationToken cancellationToken = default)
    {
        query.PatientId = patientId;
        var result = await _mediator.Send(query, cancellationToken);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    [HttpPost]
    public async Task<ActionResult<DentalRecordDto>> CreateDentalRecord(
        Guid patientId,
        [FromBody] CreateDentalRecordCommand command)
    {
        command.PatientId = patientId;
        var result = await _mediator.Send(command);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    [HttpPut("{id}")]
    public async Task<ActionResult<DentalRecordDto>> UpdateDentalRecord(
        Guid patientId,
        Guid id,
        [FromBody] UpdateDentalRecordCommand command)
    {
        command.Id = id;
        command.PatientId = patientId;
        var result = await _mediator.Send(command);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    /// <summary>
    /// Delete a fiche de soins. `AdminOrDoctor` — a fiche is the clinical assertion an invoice line and a devis
    /// act are built from, and deleting it detaches both, so it belongs to the same class as amending a plan or
    /// cancelling an issued invoice. The class-level <c>[Authorize]</c> was the only gate (audit adjacent defect
    /// A-12), which let a secretary destroy clinical records.
    ///
    /// <para>⚠️ Now that the class admits every clinic role, this attribute is the <b>only</b> thing gating the
    /// delete — it is load-bearing, not the redundant restatement of the class it used to be. Recording a visit
    /// is reversible by editing; destroying the record it was billed from is not.</para>
    /// </summary>
    /// <summary>
    /// What deleting this fiche would undo, so the confirmation can say it <b>before</b> the user commits.
    /// Same policy as the delete itself — it is a preview of that verb and it names money.
    /// <para>
    /// ⚠️ It shares <c>DentalRecordDeletionReversal.InspectAsync</c> with the delete rather than reading the
    /// money a second way: a warning that can disagree with what follows is worse than no warning.
    /// </para>
    /// </summary>
    [HttpGet("{id}/deletion-preview")]
    public async Task<ActionResult<DentalRecordDeletionPreviewDto>> PreviewDentalRecordDeletion(
        Guid patientId, Guid id)
    {
        var result = await _mediator.Send(new GetDentalRecordDeletionPreviewQuery
        {
            PatientId = patientId,
            Id = id,
        });

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return Ok(result.Value);
    }

    [HttpDelete("{id}")]
    public async Task<ActionResult> DeleteDentalRecord(Guid patientId, Guid id)
    {
        var command = new DeleteDentalRecordCommand
        {
            PatientId = patientId,
            Id = id
        };
        var result = await _mediator.Send(command);

        if (result.IsFailure)
        {
            return HandleFailure(result);
        }

        return NoContent();
    }
}

