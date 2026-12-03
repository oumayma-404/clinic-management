using ClinicManagement.API.Startup;
using ClinicManagement.Application.Common.Authorization;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Features.PatientReplies;
using ClinicManagement.Application.Features.PatientReplies.Commands;
using ClinicManagement.Application.Features.PatientReplies.Queries;
using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;

namespace ClinicManagement.API.Controllers;

/// <summary>
/// The patient's side of <c>patient-replies</c>: the page a reminder SMS links to. Nobody is signed in — the 8-character
/// code in the body IS the credential (only its hash is stored), every « no » about it is one 404, and both actions are
/// rate-limited per address. The class policy keeps any future action here closed; each anonymous one is on the reviewed
/// list. The code travels in the body, never the API's URL, so it is in no access log.
/// </summary>
[ApiController]
[Route("api/public/replies")]
[Authorize(Policy = AuthorizationPolicies.Authenticated)]
public class PublicPatientRepliesController : ApiControllerBase
{
    private readonly IMediator _mediator;

    public PublicPatientRepliesController(IMediator mediator)
    {
        _mediator = mediator;
    }

    /// <summary>The visit the code opens and the answers offered now.</summary>
    [HttpPost("lookup")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.PatientReplyPolicy)]
    public async Task<ActionResult<PatientReplyPageDto>> Lookup(
        [FromBody] PatientReplyLookupRequest request, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new GetPatientReplyPageQuery { Code = request.Code }, cancellationToken);
        return result.IsFailure ? HandleFailure(result, StatusFor(result.Code)) : Ok(result.Value);
    }

    /// <summary>« Je confirme » · « Je serai en retard » · « J'annule ». Answers with the page as it now stands.</summary>
    [HttpPost("answer")]
    [AllowAnonymous]
    [EnableRateLimiting(RateLimiting.PatientReplyPolicy)]
    public async Task<ActionResult<PatientReplyPageDto>> Answer(
        [FromBody] AnswerReminderRequest request, CancellationToken cancellationToken)
    {
        var result = await _mediator.Send(new AnswerReminderCommand
        {
            Code = request.Code,
            Kind = request.Kind,
            LateMinutes = request.LateMinutes,
            CancelReason = request.CancelReason,
            CancelNote = request.CancelNote,
        }, cancellationToken);
        return result.IsFailure ? HandleFailure(result, StatusFor(result.Code)) : Ok(result.Value);
    }

    internal static int StatusFor(string? code) => code switch
    {
        PatientReplyRefusals.LinkUnknownCode => StatusCodes.Status404NotFound,
        PatientReplyRefusals.NotAllowedNowCode or PatientReplyRefusals.AlreadyCancelRequestedCode
            => StatusCodes.Status409Conflict,
        PatientReplyRefusals.CabinetUnavailableCode => StatusCodes.Status423Locked,
        PatientReplyRefusals.InvalidCode or PatientReplyRefusals.LateOutOfRangeCode
            or PatientReplyRefusals.CancelReasonRequiredCode or PatientReplyRefusals.CancelNoteTooLongCode
            => StatusCodes.Status400BadRequest,
        _ => StatusCodes.Status500InternalServerError,
    };
}
