using ClinicManagement.Application.Common;
using ClinicManagement.Domain.Entities;
using Xunit;

namespace ClinicManagement.UnitTests.Common;

/// <summary>A role's French name: the stored key never changes, only what the screens and e-mails call it.</summary>
public class RoleLabelsTests
{
    [Theory]
    [InlineData(User.RoleAdmin, "Administrateur")]
    [InlineData(User.RoleDoctor, "Médecin")]
    [InlineData(User.RoleSecretary, "Assistant(e) / Secrétaire")]
    [InlineData(User.RoleManager, "Gestionnaire")]
    public void Each_Stored_Role_Has_Its_French_Name(string role, string expected)
    {
        Assert.Equal(expected, RoleLabels.French(role));
    }

    [Theory]
    [InlineData("Secretary")]
    [InlineData(" SECRETARY ")]
    public void The_Secretary_Key_Is_Named_Assistant_Or_Secretary_Whatever_Its_Casing(string role)
    {
        Assert.Equal("Assistant(e) / Secrétaire", RoleLabels.French(role));
    }

    [Fact]
    public void The_Secretary_Key_Itself_Is_Unchanged()
    {
        Assert.Equal("secretary", User.RoleSecretary);
    }

    [Theory]
    [InlineData("receptionist", "receptionist")]
    [InlineData(null, "")]
    public void An_Unknown_Role_Passes_Through(string? role, string expected)
    {
        Assert.Equal(expected, RoleLabels.French(role));
    }
}
