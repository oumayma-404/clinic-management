using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.PatientReplies.Commands;
using ClinicManagement.Application.Features.PatientReplies.Queries;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace ClinicManagement.API.Controllers;

/// <summary>
/// The cabinet's side of <c>patient-replies</c>: what patients answered from their reminder link, and « Garder le
/// rendez-vous ». <c>AnyClinicRole</c> — the desk is who reads and answers them.
/// </summary>
[ApiController]
[Route("api/patient-replies")]
[Authorize(Policy = AuthorizationPolicies.AnyClinicRole)]
public class PatientRepliesController : ApiControllerBase
{
    private readonly IMediator _mediator;

    public PatientRepliesController(IMediator mediator)
    {
        _mediator = mediator;
    }

    /// <summary>The latest answer of every visit starting in [from, to) — at most 62 days.</summary>
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<PatientReplySummaryDto>>> List(
        [FromQuery] DateTime from, [FromQuery] DateTime to, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new GetPatientRepliesQuery { FromUtc = from, ToUtc = to }, cancellationToken);
        return result.IsFailure ? HandleFailure(result) : Ok(result.Value);
    }

    /// <summary>« Garder le rendez-vous »: the desk answers a patient's cancel request by keeping the visit.</summary>
    [HttpPost("{appointmentId:guid}/keep")]
    public async Task<ActionResult<PatientReplySummaryDto>> Keep(Guid appointmentId, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new KeepAppointmentCommand { AppointmentId = appointmentId }, cancellationToken);
        if (result.IsFailure)
            return HandleFailure(result, result.Code == PatientReplyRefusals.NothingToKeepCode
                ? StatusCodes.Status409Conflict
                : StatusCodes.Status400BadRequest);
        return Ok(result.Value);
    }
}
