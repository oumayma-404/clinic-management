using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using ClinicManagement.Domain.Entities;

namespace ClinicManagement.Infrastructure.Persistence.Configurations;

public class PatientReplyConfiguration : IEntityTypeConfiguration<PatientReply>
{
    public void Configure(EntityTypeBuilder<PatientReply> builder)
    {
        builder.ToTable("PatientReplies");

        builder.HasKey(r => r.Id);
        builder.Property(r => r.Id).ValueGeneratedNever();

        builder.Property(r => r.ClinicId).IsRequired();
        builder.HasOne<Clinic>()
            .WithMany()
            .HasForeignKey(r => r.ClinicId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Property(r => r.AppointmentId).IsRequired();
        builder.HasOne<Appointment>()
            .WithMany()
            .HasForeignKey(r => r.AppointmentId)
            .OnDelete(DeleteBehavior.Cascade);

        // No FK to the link: the link is deployment state (kept off the archive and the PC de secours), the answer is history.
        builder.Property(r => r.LinkId).IsRequired();

        builder.Property(r => r.Kind).IsRequired().HasConversion<int>();
        builder.Property(r => r.LateMinutes);
        builder.Property(r => r.CancelReason).HasConversion<int>();
        builder.Property(r => r.CancelNote).HasMaxLength(PatientReply.MaxCancelNoteLength);
        builder.Property(r => r.AnsweredAtUtc).IsRequired();
        builder.Property(r => r.KeptAtUtc);
        builder.Property(r => r.KeptByUserId).HasMaxLength(255);

        builder.Ignore(r => r.IsOpenCancelRequest);

        builder.HasIndex(r => new { r.ClinicId, r.AppointmentId, r.AnsweredAtUtc });
    }
}
