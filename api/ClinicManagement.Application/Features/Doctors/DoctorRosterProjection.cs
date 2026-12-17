using ClinicManagement.Application.DTOs;
using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Application.Features.Doctors;

/// <summary>
/// The one place a <see cref="DoctorDto"/> is built from the roster, so every read carries the same fields —
/// <see cref="DoctorDto.AgendaColorHex"/> needs the whole roster, which one-doctor mappers cannot see.
/// <c>DoctorDtoProjectionCoverageTests</c> fails on a second builder.
/// </summary>
public static class DoctorRosterProjection
{
    public static List<DoctorDto> ToDtos(IEnumerable<Doctor> roster)
    {
        var doctors = roster.ToList();
        var colours = DoctorAgendaColor.Resolve(doctors);
        return doctors.Select(d => new DoctorDto
        {
            Id = d.Id,
            UserId = d.UserId, // authoritative link so the client can resolve the current user's doctor by id
            Name = d.FullName, // Map FullName to Name for backward compatibility
            FirstName = d.FirstName,
            LastName = d.LastName,
            Specialty = d.Specialty,
            Phone = d.Phone,
            Email = d.Email,
            CodeProfessionnelSante = d.CodeProfessionnelSante,
            OrdreNumberCnomdt = d.OrdreNumberCnomdt,
            HasCachet = d.CachetStorageKey != null,
            IsActive = d.IsActive,
            CreatedAt = d.CreatedAt,
            AgendaColorHex = colours[d.Id],
            AgendaColorIsAutomatic = d.AgendaColorHex is null,
        }).ToList();
    }
}
