using ClinicManagement.Domain.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ClinicManagement.Infrastructure.Persistence.Configurations;

public class SeanceDictationConfiguration : IEntityTypeConfiguration<SeanceDictation>
{
    public void Configure(EntityTypeBuilder<SeanceDictation> builder)
    {
        builder.ToTable("SeanceDictations");

        builder.HasKey(d => d.Id);
        builder.Property(d => d.Id).ValueGeneratedNever();

        builder.Property(d => d.ClinicId).IsRequired();
        builder.Property(d => d.PatientId).IsRequired();

        builder.Property(d => d.Status).IsRequired().HasConversion<int>();

        builder.Property(d => d.AudioStorageKey).HasMaxLength(500);
        builder.Property(d => d.AudioContentType).IsRequired().HasMaxLength(SeanceDictation.ContentTypeLength);
        builder.Property(d => d.Text).HasColumnType("text");
        builder.Property(d => d.FailureCode).HasMaxLength(SeanceDictation.FailureCodeLength);

        // The fiche's read: one patient's recent dictations still worth showing.
        builder.HasIndex(d => new { d.ClinicId, d.PatientId, d.CreatedAt });

        // The sweep's two reads, across cabinets: what is still waiting, and what is old enough to purge.
        builder.HasIndex(d => new { d.Status, d.CreatedAt });

        // ⚠️ Cascade, not Restrict: a dictation is working data, and it must not be the reason a patient cannot be
        // deleted. What the dentist accepted already lives in DentalRecord.Notes, which has its own rules.
        builder.HasOne<Patient>()
            .WithMany()
            .HasForeignKey(d => d.PatientId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
