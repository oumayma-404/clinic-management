using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Infrastructure.Persistence.Configurations;

public class PatientReplyLinkConfiguration : IEntityTypeConfiguration<PatientReplyLink>
{
    public void Configure(EntityTypeBuilder<PatientReplyLink> builder)
    {
        builder.ToTable("PatientReplyLinks");

        builder.HasKey(l => l.Id);
        builder.Property(l => l.Id).ValueGeneratedNever();

        builder.Property(l => l.ClinicId).IsRequired();
        builder.HasOne<Clinic>()
            .WithMany()
            .HasForeignKey(l => l.ClinicId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Property(l => l.AppointmentId).IsRequired();
        builder.HasOne<Appointment>()
            .WithMany()
            .HasForeignKey(l => l.AppointmentId)
            .OnDelete(DeleteBehavior.Cascade);

        // No FK to the reminder: the outbox is purged on its own schedule and the link must outlive that.
        builder.Property(l => l.NotificationId).IsRequired();
        builder.Property(l => l.TokenHash).IsRequired().HasMaxLength(64);
        builder.Property(l => l.CreatedAtUtc).IsRequired();

        builder.HasIndex(l => l.TokenHash).IsUnique();
        builder.HasIndex(l => new { l.ClinicId, l.AppointmentId });
    }
}
