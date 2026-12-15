using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Application.Common;

/// <summary>
/// A role's French name, the server's one copy — paired with <c>USER_ROLE_LABELS_FR</c> in <c>web/lib/api/users.ts</c>
/// (<c>check:responsive</c>'s role-labels guard holds the two equal).
/// </summary>
public static class RoleLabels
{
    public const string Secretary = "Assistant(e) / Secrétaire";

    /// <summary>The French name of a stored role key; an unknown role passes through.</summary>
    public static string French(string? role) => User.NormalizeRole(role) switch
    {
        User.RoleAdmin => "Administrateur",
        User.RoleDoctor => "Médecin",
        User.RoleSecretary => Secretary,
        User.RoleManager => "Gestionnaire",
        _ => role ?? string.Empty,
    };
}
