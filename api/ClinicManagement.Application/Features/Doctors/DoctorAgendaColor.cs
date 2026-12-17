using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.ValueObjects;

namespace ClinicManagement.Application.Features.Doctors;

/// <summary>
/// Each practitioner's agenda colour in a cabinet de groupe: the one they chose, else a default by order of arrival.
/// The one owner of that answer — <c>DoctorDto.AgendaColorHex</c>, the colour picker and the « taken » refusal all ask it.
/// </summary>
public static class DoctorAgendaColor
{
    public const string TakenCode = "agenda_color_taken";
    public const string OffPaletteCode = "agenda_color_off_palette";

    /// <summary>
    /// The colours a dentist may wear, in default order: the palette's « Moyen » tones, well-separated hues first.
    /// ⚠️ « Ardoise » (#6C757D) is not one — it is the agenda's « sans praticien » grey.
    /// </summary>
    public static readonly IReadOnlyList<string> Choices = new[]
    {
        "#4F83CC", // blue
        "#E76F51", // coral
        "#2A9D8F", // teal
        "#9B8EDC", // violet
        "#E9A23B", // amber
        "#6BAA75", // green
        "#FB7185", // rose
        "#7E9E3C", // olive
        "#60A5FA", // sky
        "#6366F1", // indigo
        "#2DD4BF", // mint
    };

    /// <summary>The canonical « #RRGGBB » for one of <see cref="Choices"/>, or null when it is not one.</summary>
    public static string? AsChoice(string? value)
    {
        if (string.IsNullOrWhiteSpace(value) || !ColorHex.IsValid(value)) return null;
        var hex = new ColorHex(value).Value;
        return Choices.Contains(hex, StringComparer.OrdinalIgnoreCase) ? hex : null;
    }

    /// <summary>
    /// Every practitioner's colour, retired ones included.
    /// <para>
    /// A stored colour wins. Otherwise the dentist's rank by arrival (<c>CreatedAt</c>, then <c>Id</c>) picks a
    /// starting colour, moved on past one an active colleague holds — so joining repaints nobody (the newcomer is
    /// last), and picking a free colour repaints no active colleague. A retired dentist keeps a rank but holds
    /// nothing: their colour only paints history.
    /// </para>
    /// </summary>
    public static IReadOnlyDictionary<Guid, string> Resolve(IEnumerable<Doctor> doctors)
    {
        var ordered = doctors.OrderBy(d => d.CreatedAt).ThenBy(d => d.Id).ToList();
        var result = new Dictionary<Guid, string>();

        var chosen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var doctor in ordered)
        {
            var stored = Stored(doctor);
            if (stored is null) continue;
            result[doctor.Id] = stored;
            if (doctor.IsActive) chosen.Add(stored);
        }

        var heldByActive = new HashSet<string>(chosen, StringComparer.OrdinalIgnoreCase);
        for (var rank = 0; rank < ordered.Count; rank++)
        {
            var doctor = ordered[rank];
            if (result.ContainsKey(doctor.Id)) continue;

            var colour = FirstFree(rank, doctor.IsActive ? heldByActive : chosen);
            result[doctor.Id] = colour;
            if (doctor.IsActive) heldByActive.Add(colour);
        }

        return result;
    }

    private static string? Stored(Doctor doctor) =>
        doctor.AgendaColorHex is { } hex && ColorHex.IsValid(hex) ? new ColorHex(hex).Value : null;

    // Past every colour held, the rank's own colour again: a 12th dentist shares rather than going blank.
    private static string FirstFree(int rank, IReadOnlySet<string> held)
    {
        var start = rank % Choices.Count;
        for (var step = 0; step < Choices.Count; step++)
        {
            var candidate = Choices[(start + step) % Choices.Count];
            if (!held.Contains(candidate)) return candidate;
        }

        return Choices[start];
    }
}
