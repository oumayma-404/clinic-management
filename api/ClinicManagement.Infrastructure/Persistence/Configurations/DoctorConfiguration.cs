using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Infrastructure.Persistence.Configurations;

public class DoctorConfiguration : IEntityTypeConfiguration<Doctor>
{
    public void Configure(EntityTypeBuilder<Doctor> builder)
    {
        builder.ToTable("Doctors");

        builder.HasKey(d => d.Id);

        builder.Property(d => d.Id)
            .ValueGeneratedNever();

        builder.Property(d => d.ClinicId)
            .IsRequired();

        builder.Property(d => d.FirstName)
            .IsRequired()
            .HasMaxLength(100);

        builder.Property(d => d.LastName)
            .IsRequired()
            .HasMaxLength(100);

        builder.Property(d => d.Specialty)
            .IsRequired()
            .HasMaxLength(100);

        builder.Property(d => d.Phone)
            .HasMaxLength(50);

        builder.Property(d => d.Email)
            .HasMaxLength(200);

        builder.Property(d => d.UserId)
            .HasMaxLength(200);

        builder.Property(d => d.CodeProfessionnelSante)
            .HasMaxLength(50);

        builder.Property(d => d.OrdreNumberCnomdt)
            .HasMaxLength(50);

        builder.Property(d => d.CachetStorageKey)
            .HasMaxLength(400);

        builder.Property(d => d.AgendaColorHex)
            .HasMaxLength(7);

        builder.Property(d => d.CachetContentType)
            .HasMaxLength(100);

        builder.Property(d => d.WorkingHoursJson)
            .HasColumnType("text");

        builder.Property(d => d.CreatedAt)
            .IsRequired();

        builder.Property(d => d.UpdatedAt);

        // I3 — every existing row is a practitioner on the roster, so the column defaults to true.
        builder.Property(d => d.IsActive)
            .IsRequired()
            .HasDefaultValue(true);

        // « Plusieurs fauteuils » (`salle-attente` round 2, Q3). ⚠️ No `HasDefaultValue`, like `Appointment.IsWalkIn`: the
        // archive and the PC de secours skip store-generated columns, so a defaulted column would restore every
        // several-chair dentist as one-chair. The migration supplies `false` for existing rows.
        builder.Property(d => d.WorksTwoChairs)
            .IsRequired();

        builder.HasOne(d => d.Clinic)
            .WithMany()
            .HasForeignKey(d => d.ClinicId)
            .OnDelete(DeleteBehavior.Restrict);

        builder.HasIndex(d => d.ClinicId);
        builder.HasIndex(d => d.UserId)
            .IsUnique()
            .HasFilter("\"UserId\" IS NOT NULL");
    }
}


