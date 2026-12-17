namespace ClinicManagement.API.Models;

/// <summary>Body of <c>PUT /api/doctors/{id}/code-professionnel-sante</c>: the CNAM code typed on a form; blank clears it.</summary>
public sealed record SetDoctorCodeProfessionnelSanteRequest(string? Code);
