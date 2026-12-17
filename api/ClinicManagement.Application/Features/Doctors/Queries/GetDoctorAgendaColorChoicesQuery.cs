using MediatR;
using ClinicManagement.Application.Common.Models;

namespace ClinicManagement.Application.Features.Doctors.Queries;

/// <summary>The colours a practitioner may pick for the agenda, in default order — served so the browser keeps no copy.</summary>
public sealed record GetDoctorAgendaColorChoicesQuery : IRequest<Result<IReadOnlyList<string>>>;

public sealed class GetDoctorAgendaColorChoicesQueryHandler
    : IRequestHandler<GetDoctorAgendaColorChoicesQuery, Result<IReadOnlyList<string>>>
{
    public Task<Result<IReadOnlyList<string>>> Handle(GetDoctorAgendaColorChoicesQuery request, CancellationToken cancellationToken) =>
        Task.FromResult(Result<IReadOnlyList<string>>.Success(DoctorAgendaColor.Choices));
}
