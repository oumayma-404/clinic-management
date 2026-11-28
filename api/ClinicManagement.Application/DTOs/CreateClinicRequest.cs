namespace ClinicManagement.Application.DTOs;

public class CreateClinicRequest
{
    public string Name { get; set; } = string.Empty;
    public string? Address { get; set; }
    public string? City { get; set; }
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public bool GenerateCode { get; set; } = true;
    public string Role { get; set; } = "doctor"; // "doctor" or "secretary"
    public DoctorPersonalInfoDto? DoctorInfo { get; set; } // Required if Role is "doctor"
    public List<DoctorDto>? Doctors { get; set; } // Legacy: additional doctors (not the creator)
    public string? WorkingHoursJson { get; set; } // Optional onboarding working hours (finding #16)
}

public class DoctorDto
{
    public Guid? Id { get; set; }
    public string? UserId { get; set; } // Auth0 sub / local user id this doctor is linked to (Doctor.LinkToUser); lets the client resolve "my doctor" authoritatively
    public string Name { get; set; } = string.Empty; // Kept for backward compatibility, maps to FullName
    public string? FirstName { get; set; } // New field
    public string? LastName { get; set; } // New field
    public string Specialty { get; set; } = string.Empty;
    public string? Phone { get; set; }
    public string? Email { get; set; }
    public string? CodeProfessionnelSante { get; set; } // CNAM provider code (prints on the bulletin)
    public string? OrdreNumberCnomdt { get; set; } // CNOMDT registration number (pre-filled on certificats/liaisons)
    public bool HasCachet { get; set; } // whether a cachet/signature image is on file (FR-3.1)
    /// <summary>False for a retired practitioner (I3): off the pickers, still named on history. Ignored on a roster save.</summary>
    public bool IsActive { get; set; } = true;
    /// <summary>
    /// When the practitioner joined the roster — the stable order the agenda tints dentists by (cabinet-de-groupe
    /// D7), so a colleague arriving later never repaints the others. Ignored on a roster save.
    /// </summary>
    public DateTime? CreatedAt { get; set; }
    /// <summary>The colour the agenda paints this practitioner's RDV at 2+ dentists — chosen, else automatic. Always filled on a read; ignored on a roster save.</summary>
    public string? AgendaColorHex { get; set; }
    /// <summary>True when <see cref="AgendaColorHex"/> is the automatic one (nobody picked). Ignored on a roster save.</summary>
    public bool AgendaColorIsAutomatic { get; set; } = true;
}

