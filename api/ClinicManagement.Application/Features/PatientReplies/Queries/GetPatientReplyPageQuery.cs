using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using MediatR;

namespace ClinicManagement.Application.Features.PatientReplies.Queries;

/// <summary>
/// <b>Anonymous.</b> The patient's reply page: the visit as it stands now and which answers are offered. The code is
/// the only credential, and every « no » is one refusal (<see cref="PatientReplyRefusals.LinkUnknownCode"/>).
/// </summary>
public sealed class GetPatientReplyPageQuery : IRequest<Result<PatientReplyPageDto>>
{
    public string? Code { get; init; }
}

public sealed class GetPatientReplyPageQueryHandler : IRequestHandler<GetPatientReplyPageQuery, Result<PatientReplyPageDto>>
{
    private readonly PatientReplyPages _pages;

    public GetPatientReplyPageQueryHandler(PatientReplyPages pages)
    {
        _pages = pages;
    }

    public async Task<Result<PatientReplyPageDto>> Handle(GetPatientReplyPageQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var visit = await _pages.OpenAsync(request.Code, cancellationToken);
            if (visit is null)
                return Result<PatientReplyPageDto>.Failure(PatientReplyRefusals.LinkUnknown, PatientReplyRefusals.LinkUnknownCode);

            return Result<PatientReplyPageDto>.Success(
                await _pages.PageAsync(visit, visit.Answers, DateTime.UtcNow, cancellationToken));
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<PatientReplyPageDto>.Failure("Erreur lors de l'ouverture de la page de réponse.", ex);
        }
    }
}
