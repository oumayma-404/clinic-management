namespace ClinicManagement.API.Models;

/// <summary>Body of <c>PUT /api/doctors/{id}/agenda-color</c>: one of the agenda colours, or null for automatic.</summary>
public sealed record SetDoctorAgendaColorRequest(string? ColorHex);
