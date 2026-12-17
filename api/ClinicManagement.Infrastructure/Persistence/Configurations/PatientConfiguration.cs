using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Npgsql.EntityFrameworkCore.PostgreSQL.Metadata;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.ValueObjects;

namespace ClinicManagement.Infrastructure.Persistence.Configurations;

public class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> builder)
    {
        builder.ToTable("Patients", t =>
            t.HasCheckConstraint("CK_Patients_Number_Positive", "\"Number\" > 0"));

        builder.HasKey(p => p.Id);

        builder.Property(p => p.Id)
            .ValueGeneratedNever();

        // Given by the trigger `trg_patients_assign_number` (migration AddPatientNumber): 0 is sent as « not set ».
        // An explicit number (archive restore) is kept; an update never sends it.
        var number = builder.Property(p => p.Number)
            .IsRequired()
            .ValueGeneratedOnAdd()
            .Metadata;
        // ⚠️ Not an identity column: that is one sequence for every cabinet, never 1, 2, 3 per cabinet.
        number.SetValueGenerationStrategy(NpgsqlValueGenerationStrategy.None);
        number.SetAfterSaveBehavior(PropertySaveBehavior.Ignore);

        // ⚠️ In the database this is a DEFERRABLE unique constraint of the same name (the relay defers it) — never DropIndex it.
        builder.HasIndex(p => new { p.ClinicId, p.Number })
            .IsUnique();

        builder.Property(p => p.FirstName)
            .IsRequired()
            .HasMaxLength(100);

        builder.Property(p => p.LastName)
            .IsRequired()
            .HasMaxLength(100);

        // Nullable: « aucune date de naissance » is an ordinary walk-in, not a data-quality problem (AC-18).
        builder.Property(p => p.DateOfBirth);

        builder.Property(p => p.Gender)
            .IsRequired()
            .HasMaxLength(20);

        // Which teeth this patient is charted on.
        //
        // ⚠️ Deliberately NO HasDefaultValue, unlike IsArchived below. A database-generated default is only safe when
        // it equals the CLR default of the type: EF cannot distinguish "not set" from "set to the CLR default", so it
        // sends nothing and lets the database decide. `DentitionType.Child` IS the CLR default (0), so
        // HasDefaultValue(Adult) would silently store **Adult for every child** — the one case this column exists
        // for. (EF says so itself: "configured with a database-generated default, but has no configured sentinel".)
        // The column is instead made NOT NULL by its migration, which adds it nullable, backfills from date of birth,
        // then tightens it — so existing paediatric rows get the child chart rather than a wrong default.
        builder.Property(p => p.Dentition)
            .IsRequired()
            .HasConversion<int>();

        // Value Objects
        // Both optional, like EmergencyContactPhone below. The columns were NOT NULL, which is what forced
        // CreatePatientCommand to invent a sentinel address and a ten-zero phone for every patient who simply
        // did not give one.
        builder.OwnsOne(p => p.Email, email =>
        {
            email.Property(e => e.Value)
                .HasColumnName("Email")
                .HasMaxLength(255);
        });

        builder.OwnsOne(p => p.PhoneNumber, phone =>
        {
            phone.Property(p => p.Value)
                .HasColumnName("PhoneNumber")
                .HasMaxLength(20);
            // The dialable normalisation, resolved with the region the writer supplied — see `PhoneNumber.E164`.
            // ⚠️ Nullable and NOT backfilled: a legacy row re-derives on read.
            phone.Property(p => p.PersistedE164)
                .HasColumnName("PhoneNumberE164")
                .HasMaxLength(20);
            // ⚠️ `E164` is the READ (stored value, else re-derived). It has no setter and no backing field, so
            // EF would not map it anyway — ignored explicitly so nobody later "fixes" it into a column and
            // freezes a fallback result as data.
            phone.Ignore(p => p.E164);
        });

        // The patient's OTHER numbers — see `PatientPhone`. An owned collection, so it is a separate table
        // that EF loads with the patient on every read, with no `Include` anywhere: an entity collection would
        // have needed one on each of this repository's reads, and the forgotten one would have saved the
        // patient with an empty list (an unloaded navigation is empty, not stale).
        builder.OwnsMany(p => p.AdditionalPhoneNumbers, phones =>
        {
            phones.ToTable("PatientPhoneNumbers");
            phones.WithOwner().HasForeignKey("PatientId");
            // A surrogate shadow key: the row's identity is its position in the owner's list, and nothing
            // outside the aggregate points at it. `SetAdditionalPhoneNumbers` replaces the list wholesale, so
            // EF deletes and re-inserts rather than diffing — which is why the key need not be stable.
            phones.Property<int>("Id").ValueGeneratedOnAdd();
            phones.HasKey("Id");

            phones.Property(x => x.Value)
                .HasColumnName("PhoneNumber")
                .HasMaxLength(20)
                .IsRequired();

            // ⚠️ NOT NULL, unlike `Patients.PhoneNumberE164`. That column is nullable because it was added to
            // rows written before it existed; this table has no such rows and its constructor refuses a number
            // with no E.164, so a null here would be a value the domain cannot produce.
            phones.Property(x => x.E164)
                .HasColumnName("PhoneNumberE164")
                .HasMaxLength(20)
                .IsRequired();

            phones.Property(x => x.SortOrder)
                .HasColumnName("SortOrder");

            // The number is searched (`PatientRepository`'s predicate reads it) and dialled, so both forms are
            // indexed together with the owner.
            phones.HasIndex("PatientId", "SortOrder");
        });

        // ⚠️ EF warns that `Address` is now an "optional dependent … without any required non shared property",
        // i.e. a row whose five columns are all null materialises no instance. That is correct and harmless
        // *because* `Address.OfAny` refuses to build one with every part blank — the « at least one side » rule is
        // what makes the warning inapplicable, not a nicety. `CnamInfo` below has carried the same warning since
        // it shipped, for the same reason (`IsEmpty` collapses to null).
        builder.OwnsOne(p => p.Address, address =>
        {
            address.Property(a => a.Street).HasColumnName("Street").HasMaxLength(200);
            address.Property(a => a.City).HasColumnName("City").HasMaxLength(100);
            address.Property(a => a.State).HasColumnName("State").HasMaxLength(100);
            address.Property(a => a.ZipCode).HasColumnName("ZipCode").HasMaxLength(20);
            address.Property(a => a.Country).HasColumnName("Country").HasMaxLength(100);
        });

        // « Tabac ». Three nullable columns: the whole owned block is null until somebody answers, which is what
        // distinguishes « jamais renseigné » from an answered « Non-fumeur » — see `TobaccoUse`.
        builder.OwnsOne(p => p.TobaccoUse, tobacco =>
        {
            tobacco.Property(t => t.Status).HasColumnName("SmokingStatus").HasConversion<int>();
            tobacco.Property(t => t.PerDay).HasColumnName("SmokingPerDay");
            tobacco.Property(t => t.Unit).HasColumnName("SmokingUnit").HasConversion<int?>();
        });

        // Optional CNAM identity (spec AC-1) — owned, all columns nullable. An all-null owned instance
        // reads back as a null navigation, i.e. "no CNAM identity", which is exactly the desired behavior.
        builder.OwnsOne(p => p.CnamInfo, cnam =>
        {
            cnam.Property(c => c.IdentifiantUnique).HasColumnName("CnamIdentifiantUnique").HasMaxLength(50);
            cnam.Property(c => c.Regime).HasColumnName("CnamRegime").HasMaxLength(50);
            cnam.Property(c => c.AssureFirstName).HasColumnName("CnamAssureFirstName").HasMaxLength(100);
            cnam.Property(c => c.AssureLastName).HasColumnName("CnamAssureLastName").HasMaxLength(100);
            cnam.Property(c => c.AssureAddress).HasColumnName("CnamAssureAddress").HasMaxLength(300);
            cnam.Property(c => c.AssurePostalCode).HasColumnName("CnamAssurePostalCode").HasMaxLength(20);
            cnam.Property(c => c.MaladeLien).HasColumnName("CnamMaladeLien").HasMaxLength(50);
            cnam.Property(c => c.MaladeLienRang).HasColumnName("CnamMaladeLienRang").HasMaxLength(50);
            // L10 — the two inputs to the annual ceiling. The override carries the solution-wide money precision
            // (18,3) so a plafond typed in millimes is stored as typed; it is a dinar amount like any other.
            cnam.Property(c => c.DependantCount).HasColumnName("CnamDependantCount");
            cnam.Property(c => c.AnnualCeilingOverride)
                .HasColumnName("CnamAnnualCeilingOverride")
                .HasPrecision(18, 3);
        });

        // « Motif de consultation » — `text`, not a capped length: a capped column turns a long paste into a
        // SaveChanges failure surfacing as the generic error, naming no field. The display clamps instead.
        builder.Property(p => p.ConsultationReason)
            .HasColumnType("text");

        builder.Property(p => p.MedicalHistory)
            .HasColumnType("text");

        // « Médicaments ». `text` like the two lists it sits with — see Patient.Medications for why it is uncapped.
        builder.Property(p => p.Medications)
            .HasColumnType("text");

        builder.Property(p => p.Allergies)
            .HasColumnType("text");

        builder.Property(p => p.EmergencyContactName)
            .HasMaxLength(200);

        // ⚠️ This one gets the E.164 column too, because the value object carries it — and that is the point:
        // the normalisation cannot be forgotten at a write site if it is impossible to construct a number
        // without it. It stays null for « 71 555 (bureau) », which this field deliberately accepts rather than
        // refusing (nothing dispatches to an emergency contact; a human reads it).
        builder.OwnsOne(p => p.EmergencyContactPhone, phone =>
        {
            phone.Property(p => p.Value)
                .HasColumnName("EmergencyContactPhone")
                .HasMaxLength(20);
            phone.Property(p => p.PersistedE164)
                .HasColumnName("EmergencyContactPhoneE164")
                .HasMaxLength(20);
            phone.Ignore(p => p.E164);
        });

        // « Adressé par » — the referring practitioner, free text (usually outside this clinic).
        builder.Property(p => p.ReferredBy)
            .HasMaxLength(200);

        // Profession, situation familiale, pays d'origine — free text, all optional.
        builder.Property(p => p.Occupation)
            .HasMaxLength(120);
        builder.Property(p => p.MaritalStatus)
            .HasMaxLength(40);
        builder.Property(p => p.CountryOfOrigin)
            .HasMaxLength(80);

        // Patient-level notes. `text`, not a bounded varchar, for the same reason as MedicalHistory/Allergies
        // above: these are paragraphs a dentist types over years, and a length cap here surfaces as a failed save
        // on the one visit where it finally matters.
        builder.Property(p => p.Notes)
            .HasColumnType("text");

        builder.Property(p => p.ImportantNotes)
            .HasColumnType("text");

        // Patient recall / relance (clinical-workflow-depth).
        builder.Property(p => p.RecallReason)
            .HasMaxLength(100);

        builder.Property(p => p.RecallSnoozedUntil);

        builder.Property(p => p.LastRecallContactedAt);

        // Reminder consent. HasDefaultValue(NotRecorded) for IsArchived's reason below: it is what makes the
        // migration emit NOT NULL DEFAULT 0, so the column lands on a populated table with no backfill — and
        // 0 is precisely the honest value for every patient recorded before anyone was asked.
        builder.Property(p => p.ReminderConsent)
            .IsRequired()
            .HasDefaultValue(PatientReminderConsent.NotRecorded);

        builder.Property(p => p.ReminderConsentRecordedAtUtc);

        builder.Property(p => p.ReminderConsentRecordedBy)
            .HasMaxLength(200);

        // Archiving (data-and-money-integrity). HasDefaultValue(false) is what makes the migration emit
        // NOT NULL DEFAULT false, so the column lands on a populated table without a backfill.
        builder.Property(p => p.IsArchived)
            .IsRequired()
            .HasDefaultValue(false);

        builder.Property(p => p.ArchivedAt);

        builder.Property(p => p.ArchiveReason)
            .HasMaxLength(500);

        // Every list, search and picker filters on (clinic, archived).
        builder.HasIndex(p => new { p.ClinicId, p.IsArchived });

        // calendar-import-review. No HasDefaultValue: null IS the steady state, so the column lands nullable on a
        // populated table and every existing patient reads as already confirmed, which is what they are.
        builder.Property(p => p.CalendarImportPendingReviewSince);

        // Filtered, because the rows that match are a handful and the « À compléter » chip is the only reader.
        builder.HasIndex(p => new { p.ClinicId, p.CalendarImportPendingReviewSince })
            .HasFilter("\"CalendarImportPendingReviewSince\" IS NOT NULL");

        // calendar-import-duplicate-merge. ⚠️ A plain Guid? column and NOT a self-referencing FK: the suggested
        // patient may be deleted or archived independently, and a dangling id must read as "no suggestion" rather
        // than block the delete or fail the load. No index either — it is only ever read on rows the filtered
        // index above has already found.
        builder.Property(p => p.CalendarImportSuggestedDuplicateId);

        // « Ne plus afficher » — read only inside the pending-review branch of the patient list, so partial is
        // right here where it is wrong on the appointment side: the rows that matter are the ones that carry it.
        builder.Property(p => p.CalendarReviewDismissedAtUtc);

        builder.HasIndex(p => new { p.ClinicId, p.CalendarReviewDismissedAtUtc })
            .HasFilter("\"CalendarReviewDismissedAtUtc\" IS NOT NULL");

        // The import run that CREATED this record — see Appointment's own column for why there is no FK.
        builder.Property(p => p.CalendarImportRunId);

        builder.HasIndex(p => p.CalendarImportRunId)
            .HasFilter("\"CalendarImportRunId\" IS NOT NULL");

        builder.Property(p => p.CreatedAt)
            .IsRequired();

        builder.Property(p => p.UpdatedAt);

        // Relationships
        builder.HasMany(p => p.Files)
            .WithOne(f => f.Patient)
            .HasForeignKey(f => f.PatientId)
            .OnDelete(DeleteBehavior.Cascade);

        // NOTE: Patient → Appointments is deliberately NOT configured here.
        //
        // It used to be, with OnDelete(Cascade), and because ApplyConfigurationsFromAssembly applies
        // configurations in alphabetical order by class name, "PatientConfiguration" ran AFTER
        // "AppointmentConfiguration" and silently overwrote its OnDelete(SetNull) — so deleting a patient
        // hard-deleted their entire appointment history instead of preserving the slots.
        //
        // The relationship is declared exactly once, on the side that documents the intent:
        // AppointmentConfiguration.HasOne(a => a.Patient) … OnDelete(DeleteBehavior.SetNull).
        // Do not re-add it here.
    }
}



