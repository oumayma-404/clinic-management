namespace ClinicManagement.Application.DTOs;

public class UpdateDoctorsRequest
{
    public List<DoctorDto> Doctors { get; set; } = new();

    /// <summary>
    /// The practitioners the screen loaded and the user took off — the only ones retired. Absent = retire nobody, so a
    /// colleague invited from another tab while the roster was open is never retired by leaving the list.
    /// </summary>
    public List<Guid>? RetiredDoctorIds { get; set; }
}
