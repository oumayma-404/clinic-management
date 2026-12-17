using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ClinicManagement.Infrastructure.Persistence.Configurations;

/// <summary>
/// <c>clinic-referral</c>. <see cref="Referral.ClinicId"/> is the referrer, so the tenant filter shows a practice its
/// own invitations. <see cref="Referral.RewardPeriodId"/> is a soft link with no FK — a payment is never deleted, only
/// cancelled, and a cancelled one simply stops counting as « spent ».
/// </summary>
public class ReferralConfiguration : IEntityTypeConfiguration<Referral>
{
    public void Configure(EntityTypeBuilder<Referral> builder)
    {
        builder.ToTable("Referrals", t =>
            t.HasCheckConstraint("CK_Referrals_NotSelf", "\"ClinicId\" <> \"ReferredClinicId\""));

        builder.HasKey(r => r.Id);

        builder.Property(r => r.Id)
            .ValueGeneratedNever();

        builder.Property(r => r.ClinicId)
            .IsRequired();

        builder.Property(r => r.ReferredClinicId)
            .IsRequired();

        builder.Property(r => r.CodeUsed)
            .HasMaxLength(ReferralCodeFormat.MaxStoredLength)
            .IsRequired();

        builder.Property(r => r.RewardPercent)
            .IsRequired();

        builder.Property(r => r.Source)
            .HasConversion<int>()
            .IsRequired();

        builder.Property(r => r.CreatedAtUtc)
            .IsRequired();

        // A cabinet is referred once — the friend side's reads and the « enter later » refusal rely on it.
        builder.HasIndex(r => r.ReferredClinicId)
            .IsUnique();

        builder.HasIndex(r => r.ClinicId);

        builder.HasIndex(r => r.RewardPeriodId);

        builder.HasOne<Clinic>()
            .WithMany()
            .HasForeignKey(r => r.ClinicId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne<Clinic>()
            .WithMany()
            .HasForeignKey(r => r.ReferredClinicId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}
