using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Domain.Entities;
using ClinicManagement.Domain.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace ClinicManagement.Infrastructure.Persistence;

/// <summary>
/// Populates a clinic's per-clinic reference catalogs from the shared seed single-source-of-truth
/// (<see cref="CnamCatalogSeed"/> — the VLC — plus <see cref="MedicationCatalogSeed"/> and
/// <see cref="DentalActCatalogSeed"/>),
/// feature cloud-security-and-tenant-isolation, #5. Every clinic gets the SAME default; edits then diverge
/// per clinic. Uses the DbContext directly (reference-data seeding, like a migration) and runs with no clinic
/// in scope, so the tenant query filter is inactive and it can read/write any clinic's rows by explicit
/// <c>ClinicId</c>. Idempotent per catalog: a catalog that already has rows for the clinic is skipped.
/// </summary>
/// <remarks>
/// ⚠️ Seeding an <i>empty</i> catalog is no longer the whole job. A clinic seeded before a shipped default was
/// found to be wrong still holds the wrong value in its own rows, and « the catalog already has rows, skip it »
/// would leave it there forever — so <see cref="CorrectSupersededDefaultsAsync"/> runs afterwards, on every
/// clinic, every startup. It is deliberately narrow: it only ever touches a row that is <b>untouched since
/// seeding</b> and still carries the exact superseded value, because clobbering an admin's deliberate entry is
/// worse than leaving a stale default (feature <c>adoption-qa-k</c>, DEV-4/DEV-5).
/// </remarks>
public class ClinicCatalogSeeder : IClinicCatalogSeeder
{
    private readonly ApplicationDbContext _context;
    private readonly IClinicWriteFence _fence;
    private readonly ILogger<ClinicCatalogSeeder> _logger;

    public ClinicCatalogSeeder(ApplicationDbContext context, IClinicWriteFence fence, ILogger<ClinicCatalogSeeder> logger)
    {
        _context = context;
        _fence = fence;
        _logger = logger;
    }

    public async Task SeedAllClinicsAsync(CancellationToken cancellationToken = default)
    {
        var clinicIds = await _context.Clinics.Select(c => c.Id).ToListAsync(cancellationToken);
        foreach (var clinicId in clinicIds)
        {
            // clinic-pc-copy D15: a cabinet on its PC de secours is seeded at the next start instead — a refused save
            // here would stop the cloud from starting during a cut.
            if (await _fence.RefusesAsync(clinicId, cancellationToken))
            {
                _logger.LogInformation("Clinic {ClinicId} is on its PC de secours; its catalogue backfill waits", clinicId);
                continue;
            }

            await SeedForClinicAsync(clinicId, cancellationToken);
        }
    }

    public async Task SeedForClinicAsync(Guid clinicId, CancellationToken cancellationToken = default)
    {
        var seededAnything = false;

        // CNAM lettre-clé values (VLC)
        if (!await _context.CnamLetterValues.IgnoreQueryFilters().AnyAsync(v => v.ClinicId == clinicId, cancellationToken))
        {
            foreach (var v in CnamCatalogSeed.LetterValues)
            {
                await _context.CnamLetterValues.AddAsync(new CnamLetterValue(
                    CnamCatalogSeed.DeterministicGuid($"{clinicId}:cnam-vlc:{v.LettreCle}"),
                    clinicId, v.LettreCle, v.Value), cancellationToken);
            }
            seededAnything = true;
        }

        // Medication catalog (the ctor builds the active-ingredient rows from the DCIs)
        if (!await _context.Medications.IgnoreQueryFilters().AnyAsync(m => m.ClinicId == clinicId, cancellationToken))
        {
            foreach (var m in MedicationCatalogSeed.Medications)
            {
                await _context.Medications.AddAsync(new Medication(
                    MedicationCatalogSeed.DeterministicGuid($"{clinicId}:medication:{m.Id}"),
                    clinicId, m.BrandName, m.Form, m.Strength, m.Dcis), cancellationToken);
            }
            seededAnything = true;
        }

        // Dental acts — the DCH codes and the two consultations — topped up BY CODE, never by « the catalogue is
        // empty »: a clinic seeded before a code existed (Cd/Cds, then the STMDLP's 44 new codes) would otherwise never get it.
        // Self-terminating: a code that exists is not re-added, and an admin who deactivates one is not overruled on
        // the next startup, because deactivation keeps the row.
        var existingActs = await _context.DentalActCodes
            .IgnoreQueryFilters()
            .Where(a => a.ClinicId == clinicId)
            .Select(a => new { a.Id, a.CodeActe })
            .ToListAsync(cancellationToken);
        var existingCodes = existingActs.Select(a => a.CodeActe).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var existingIds = existingActs.Select(a => a.Id).ToHashSet();

        // ⚠️ The id is checked too: an admin may have re-coded a seeded row, which keeps its deterministic id, and
        // re-adding the code would then collide on the primary key and stop the startup.
        bool Missing(string codeActe, Guid id) => !existingCodes.Contains(codeActe) && !existingIds.Contains(id);

        foreach (var a in DentalActCatalogSeed.Acts)
        {
            var id = DentalActCatalogSeed.DeterministicGuid($"{clinicId}:dental-act:{a.CodeActe}");
            if (!Missing(a.CodeActe, id))
            {
                continue;
            }

            // A row with no cotation is seeded « à vérifier », and `NamesOfficialAct` never confirms it.
            await _context.DentalActCodes.AddAsync(new DentalActCode(
                id, clinicId, a.CodeActe, a.DesignationFr, a.Category,
                a.LettreCle, coefficient: a.Coefficient, defaultFee: a.Honoraire,
                requiresAccordPrealable: a.RequiresAccordPrealable, isProvisional: a.Coefficient is null), cancellationToken);
            seededAnything = true;
        }

        foreach (var c in DentalActCatalogSeed.ConsultationActs)
        {
            var id = DentalActCatalogSeed.DeterministicGuid($"{clinicId}:dental-act:{c.CodeActe}");
            if (!Missing(c.CodeActe, id))
            {
                continue;
            }

            // isProvisional: false — unlike a DCH act, both figures behind these two are sourced from the
            // convention's own honoraires table, so there is nothing for an admin to go and verify.
            await _context.DentalActCodes.AddAsync(new DentalActCode(
                id, clinicId, c.CodeActe, c.DesignationFr, DentalActCatalogSeed.Consultation,
                c.LettreCle, coefficient: DentalActCatalogSeed.ConsultationSeed.Cotation, defaultFee: c.Honoraire,
                requiresAccordPrealable: false, isProvisional: false), cancellationToken);
            seededAnything = true;
        }

        if (seededAnything)
        {
            await _context.SaveChangesAsync(cancellationToken);
            _logger.LogInformation("Seeded default reference catalogs for clinic {ClinicId}.", clinicId);
        }

        // Saved first, deliberately: the correction below reads from the database, so rows added just above must
        // already be there. They can never match its predicate anyway (they carry the corrected value), but a
        // correction that silently depends on what is or is not in the change tracker is one nobody can reason about.
        await CorrectSupersededDefaultsAsync(clinicId, cancellationToken);
    }

    /// <summary>
    /// Re-applies the shared seed's <b>corrected</b> defaults to a clinic that was seeded with a superseded one.
    /// Three corrections today: the CNAM valeurs de la lettre clé (the convention in force since 01/01/2021), the
    /// Prothèse accord-préalable flag (cleared since April 2019), and the official designation / lettre clé /
    /// cotation of each DCH act (feature <c>cnam-official-nomenclature</c>). Last, a row naming its official act is
    /// confirmed (<see cref="DentalActCatalogSeed.NamesOfficialAct"/>): the owner validated the list on 2026-12-10.
    /// </summary>
    /// <remarks>
    /// <para>
    /// ⚠️ <b>What makes this safe is the predicate, not the value.</b> Three terms, all required:
    /// <c>UpdatedAt == null</c> (never touched since seeding), <c>IsProvisional</c> (still nobody has vouched for
    /// it), and the row still holding the <i>exact</i> superseded figure/flag. Correcting on
    /// <c>IsProvisional</c> alone — which is how the feature spec worded it — would be wrong:
    /// <c>CnamLetterValue.SetValue</c> stamps <c>UpdatedAt</c> but does <b>not</b> clear the provisional flag (only
    /// <c>Confirm()</c> does), so an admin who typed their own valeur and never pressed « Confirmer » still reads
    /// <c>IsProvisional = true</c>, and this method would overwrite the one entry it must never touch.
    /// </para>
    /// <para>
    /// Self-terminating for the same reason it is safe: both mutators stamp <c>UpdatedAt</c>, so a corrected row
    /// fails the predicate on every subsequent startup. A clinic whose admin has already fixed its own values is a
    /// no-op that writes nothing, and the divergence it leaves behind is surfaced on <c>/cnam-nomenclature</c> as a
    /// prompt the admin can accept — never applied behind their back.
    /// </para>
    /// <para>
    /// ⚠️ <b>The third correction has a different predicate, on purpose</b>: field by field against what we shipped
    /// (<see cref="DentalActCatalogSeed.CorrectionFor"/>), never <c>UpdatedAt</c> or <c>IsProvisional</c>. The
    /// accord-préalable correction below stamped <c>UpdatedAt</c> on every DCH060 row it cleared, and « Confirmer »
    /// confirms the whole catalogue in one press — either test would keep our own wrong labels as if an admin had
    /// chosen them. It runs <b>after</b> the flag correction, whose predicate still needs an unstamped row.
    /// </para>
    /// </remarks>
    private async Task CorrectSupersededDefaultsAsync(Guid clinicId, CancellationToken cancellationToken)
    {
        var corrections = 0;

        var letterValues = await _context.CnamLetterValues
            .IgnoreQueryFilters()
            .Where(v => v.ClinicId == clinicId)
            .ToListAsync(cancellationToken);

        foreach (var value in letterValues)
        {
            var superseded = CnamCatalogSeed.SupersededLetterValue(value.LettreCle);
            var inForce = CnamConventionTariffs.ValueFor(value.LettreCle);
            if (superseded is null || inForce is null)
            {
                continue; // nothing to correct for this lettre clé (Vd/Rd — the convention settles no value)
            }

            if (value.UpdatedAt is not null || !value.IsProvisional || value.Value != superseded.Value)
            {
                continue; // touched, vouched for, or already holding something other than the stale default
            }

            value.SetValue(inForce.Value);
            corrections++;
            _logger.LogInformation(
                "Clinic {ClinicId}: corrected the valeur de la lettre clé {Cle} from {Old} to {New} "
                + "(convention in force since {InForce:yyyy-MM-dd}).",
                clinicId, value.LettreCle, superseded.Value, inForce.Value, CnamConventionTariffs.InForceSince);
        }

        var dentalActs = await _context.DentalActCodes
            .IgnoreQueryFilters()
            .Where(a => a.ClinicId == clinicId)
            .ToListAsync(cancellationToken);

        var feesFilled = 0;
        foreach (var act in dentalActs)
        {
            if (act.RequiresAccordPrealable
                && act.UpdatedAt is null
                && act.IsProvisional
                && DentalActCatalogSeed.SupersededAccordPrealable(act.CodeActe))
            {
                // No single-field mutator exists, so every current field is echoed back with only the flag changed.
                // Update() stamps UpdatedAt, which is what makes this run once.
                act.Update(
                    act.CodeActe,
                    act.DesignationFr,
                    act.LettreCle,
                    act.Coefficient,
                    act.Category,
                    act.DefaultFee,
                    requiresAccordPrealable: false);
                corrections++;
                _logger.LogInformation(
                    "Clinic {ClinicId}: cleared the accord-préalable flag on {CodeActe} ({Designation}) — dental "
                    + "prostheses have been covered without a demande d'accord préalable since April 2019.",
                    clinicId, act.CodeActe, act.DesignationFr);
            }

            var official = DentalActCatalogSeed.CorrectionFor(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient, act.DefaultFee);
            // Null when not a code we shipped, already official, or an admin changed any field (the row stays whole).
            if (official is not null)
            {
                var moved = new List<string>(3);
                if (!string.Equals(official.DesignationFr, act.DesignationFr, StringComparison.Ordinal)) moved.Add("désignation");
                if (!string.Equals(official.LettreCle, act.LettreCle, StringComparison.OrdinalIgnoreCase)) moved.Add("lettre clé");
                if (official.Coefficient != act.Coefficient) moved.Add("cotation");

                // Echoes code, category, fee, active state and the accord-préalable flag unchanged.
                act.Update(
                    act.CodeActe,
                    official.DesignationFr,
                    official.LettreCle,
                    official.Coefficient,
                    act.Category,
                    act.DefaultFee,
                    act.RequiresAccordPrealable);
                corrections++;
                _logger.LogInformation(
                    "Clinic {ClinicId}: {CodeActe} now carries the official {Fields} (STMDLP nomenclature 2018).",
                    clinicId, act.CodeActe, string.Join(", ", moved));
            }

            // After the correction, so a row it just made official gets its fee in the same pass.
            var fee = DentalActCatalogSeed.FeeFor(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient, act.DefaultFee);
            if (fee is not null)
            {
                act.Update(
                    act.CodeActe,
                    act.DesignationFr,
                    act.LettreCle,
                    act.Coefficient,
                    act.Category,
                    fee,
                    act.RequiresAccordPrealable);
                corrections++;
                feesFilled++;
            }

            // The list is the STMDLP's, validated by the owner (2026-12-10): a row naming its official act is no longer « à vérifier ».
            if (act.IsProvisional && DentalActCatalogSeed.NamesOfficialAct(act.CodeActe, act.DesignationFr, act.LettreCle, act.Coefficient))
            {
                act.Confirm();
                corrections++;
            }
        }

        if (feesFilled > 0)
        {
            _logger.LogInformation(
                "Clinic {ClinicId}: {Count} act(s) now suggest the STMDLP honoraire.", clinicId, feesFilled);
        }

        if (corrections > 0)
        {
            await _context.SaveChangesAsync(cancellationToken);
            _logger.LogInformation(
                "Corrected {Count} superseded catalog default(s) for clinic {ClinicId}.", corrections, clinicId);
        }
    }
}
