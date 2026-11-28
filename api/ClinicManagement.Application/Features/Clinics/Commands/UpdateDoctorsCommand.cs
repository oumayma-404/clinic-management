using ClinicManagement.Application.Common;
using MediatR;
using ClinicManagement.Application.Common.Models;
using ClinicManagement.Application.DTOs;
using ClinicManagement.Application.Common.Exceptions;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Repositories;

namespace ClinicManagement.Application.Features.Clinics.Commands;

public class UpdateDoctorsCommand : IRequest<Result<List<DoctorDto>>>
{
    public List<DoctorDto> Doctors { get; set; } = new();

    /// <summary>See <see cref="UpdateDoctorsRequest.RetiredDoctorIds"/>: only these are retired; absent = none.</summary>
    public List<Guid>? RetiredDoctorIds { get; set; }
}

public class UpdateDoctorsCommandHandler : IRequestHandler<UpdateDoctorsCommand, Result<List<DoctorDto>>>
{
    private readonly IDoctorRepository _doctorRepository;
    private readonly IUserRepository _userRepository;
    private readonly IClinicContext _clinicContext;
    private readonly IUnitOfWork _unitOfWork;

    public UpdateDoctorsCommandHandler(
        IDoctorRepository doctorRepository,
        IUserRepository userRepository,
        IClinicContext clinicContext,
        IUnitOfWork unitOfWork)
    {
        _doctorRepository = doctorRepository;
        _userRepository = userRepository;
        _clinicContext = clinicContext;
        _unitOfWork = unitOfWork;
    }

    public async Task<Result<List<DoctorDto>>> Handle(UpdateDoctorsCommand request, CancellationToken cancellationToken)
    {
        try
        {
            // Get user ID from token
            var userId = _clinicContext.GetUserId();
            if (string.IsNullOrEmpty(userId))
            {
                return Result<List<DoctorDto>>.Failure("Session invalide, veuillez vous reconnecter.");
            }

            // Get user from database to get clinic ID
            var user = await _userRepository.GetByAuth0SubAsync(userId, cancellationToken);
            if (user == null)
            {
                return Result<List<DoctorDto>>.Failure("Utilisateur introuvable.");
            }

            var clinicId = user.ClinicId;

            // Get existing doctors for the clinic
            var existingDoctors = (await _doctorRepository.GetByClinicIdAsync(clinicId, cancellationToken)).ToList();

            // Filter out empty doctors
            var validDoctors = request.Doctors
                .Where(d => 
                    (!string.IsNullOrWhiteSpace(d.FirstName) && !string.IsNullOrWhiteSpace(d.LastName) || !string.IsNullOrWhiteSpace(d.Name)) 
                    && !string.IsNullOrWhiteSpace(d.Specialty))
                .ToList();

            // Process doctors: create, update, or delete
            var doctorIdsToKeep = new HashSet<Guid>();

            foreach (var doctorDto in validDoctors)
            {
                if (doctorDto.Id.HasValue)
                {
                    // Update existing doctor
                    var existingDoctor = existingDoctors.FirstOrDefault(d => d.Id == doctorDto.Id.Value);
                    if (existingDoctor != null)
                    {
                        // Use FirstName/LastName if provided, otherwise parse from Name
                        var firstName = doctorDto.FirstName ?? (doctorDto.Name?.Split(' ', 2)[0] ?? "");
                        var lastName = doctorDto.LastName ?? (doctorDto.Name?.Split(' ', 2).Length > 1 ? doctorDto.Name.Split(' ', 2)[1] : "");
                        
                        existingDoctor.Update(firstName, lastName, doctorDto.Specialty, doctorDto.Phone, doctorDto.Email, doctorDto.CodeProfessionnelSante);
                        // Sent back on the roster = on the roster: a retired practitioner put back keeps their history.
                        existingDoctor.Reinstate();
                        _doctorRepository.Update(existingDoctor);
                        doctorIdsToKeep.Add(existingDoctor.Id);
                    }
                    // If doctor with this ID doesn't exist, treat as new doctor
                    else
                    {
                        // Use FirstName/LastName if provided, otherwise parse from Name
                        var firstName = doctorDto.FirstName ?? (doctorDto.Name?.Split(' ', 2)[0] ?? "");
                        var lastName = doctorDto.LastName ?? (doctorDto.Name?.Split(' ', 2).Length > 1 ? doctorDto.Name.Split(' ', 2)[1] : "");
                        
                        var newDoctor = new Doctor(
                            Guid.NewGuid(),
                            clinicId,
                            firstName,
                            lastName,
                            doctorDto.Specialty,
                            doctorDto.Phone,
                            doctorDto.Email);
                        await _doctorRepository.AddAsync(newDoctor, cancellationToken);
                        doctorIdsToKeep.Add(newDoctor.Id);
                    }
                }
                else
                {
                    // Create new doctor
                    // Use FirstName/LastName if provided, otherwise parse from Name
                    var firstName = doctorDto.FirstName ?? (doctorDto.Name?.Split(' ', 2)[0] ?? "");
                    var lastName = doctorDto.LastName ?? (doctorDto.Name?.Split(' ', 2).Length > 1 ? doctorDto.Name.Split(' ', 2)[1] : "");
                    
                    var newDoctor = new Doctor(
                        Guid.NewGuid(),
                        clinicId,
                        firstName,
                        lastName,
                        doctorDto.Specialty,
                        doctorDto.Phone,
                        doctorDto.Email,
                        doctorDto.CodeProfessionnelSante);
                    await _doctorRepository.AddAsync(newDoctor, cancellationToken);
                    doctorIdsToKeep.Add(newDoctor.Id);
                }
            }

            // Retire — never delete — the practitioners no longer on the roster (I3). Every FK to a doctor is
            // SetNull, so a delete took « who did this » off every visit, fiche, note and devis they ever did.
            // ⚠️ Only the ids the screen says it removed (cabinet-de-groupe C1): « everyone not sent back » also
            // retired a colleague invited from « Utilisateurs » after this screen had loaded.
            var retiredIds = (request.RetiredDoctorIds ?? new List<Guid>()).ToHashSet();
            foreach (var retired in existingDoctors.Where(d => retiredIds.Contains(d.Id) && !doctorIdsToKeep.Contains(d.Id)))
            {
                retired.Retire();
                _doctorRepository.Update(retired);
            }

            await _unitOfWork.SaveChangesAsync(cancellationToken);

            // Get updated list of doctors
            var updatedDoctors = await _doctorRepository.GetByClinicIdAsync(clinicId, cancellationToken);
            var doctorDtos = Doctors.DoctorRosterProjection.ToDtos(updatedDoctors);

            return Result<List<DoctorDto>>.Success(doctorDtos);
        }
        catch (Exception ex) when (ex is not ConflictException)
        {
            return Result<List<DoctorDto>>.Failure(ErrorMessages.Generic, ex);
        }
    }
}

