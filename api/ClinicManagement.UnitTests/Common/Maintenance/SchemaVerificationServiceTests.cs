using ClinicManagement.Application.Common;
using ClinicManagement.Application.Common.Interfaces;
using ClinicManagement.Application.Common.Maintenance;
using ClinicManagement.Domain.Enums;
using ClinicManagement.Domain.Services;
using Moq;

namespace ClinicManagement.UnitTests.Common.Maintenance;

/// <summary>
/// The <c>verify-schema</c> assertions (plan Testing Strategy). Nothing in this project touches a database, so a
/// migration is the one class of change unit tests structurally cannot verify — this service is the gate for it,
/// and these tests are what keep the gate honest.
///
/// The bar is the same one <c>MoneyReconciliationServiceTests</c> sets: a <b>false clean is worse than no
/// report</b>. Every check therefore gets both directions — the satisfied case reporting Info, and the violated
/// case reporting Drift — because a check that can only ever pass is indistinguishable from no check at all.
/// </summary>
public class SchemaVerificationServiceTests
{
    private readonly Mock<ISchemaVerificationReader> _reader = new();

    private SchemaVerificationService CreateService() => new(_reader.Object);

    /// <summary>A schema where everything agrees. Individual tests override one facet at a time.</summary>
    private void Arrange(
        IReadOnlyList<string>? extensions = null,
        IReadOnlyList<TableConstraintFact>? constraints = null,
        SchemaSide? model = null,
        SchemaSide? database = null,
        IReadOnlyList<MappedDecimalFact>? mappedDecimals = null,
        DataMigrationCounts? counts = null,
        AuditLedgerFacts? auditLedger = null,
        IReadOnlyList<ClinicSubscriptionLedgerFact>? subscriptionLedgers = null,
        bool coverKindColumnPresent = true,
        MessagingAllowanceFacts? messagingAllowances = null,
        bool messagingTablesExist = true,
        InternalCertificateFact? internalCertificate = null,
        SecretProtectionFacts? secretProtection = null)
    {
        _reader
            .Setup(r => r.ReadAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SchemaFacts(
                extensions ?? new[] { "plpgsql", "btree_gist", "unaccent" },
                constraints ?? new[] { PartialExclusionConstraint },
                model ?? EmptySide,
                database ?? EmptySide,
                mappedDecimals ?? Array.Empty<MappedDecimalFact>(),
                counts ?? CleanCounts,
                // Default: the ledger exists and ClinicId is nullable, so the audit checks pass and individual
                // tests override just this facet — the same one-facet-at-a-time shape as every other parameter.
                auditLedger ?? new AuditLedgerFacts(TableExists: true, ClinicIdIsNullable: true),
                // Default: one cabinet whose stored end date IS its ledger's fold, so the subscription checks
                // pass and individual tests override just this facet.
                subscriptionLedgers ?? new[] { AgreeingLedger },
                coverKindColumnPresent,
                // Default: one cabinet whose stored month equals its ledger's fold and which is covered for the
                // current month, so the three messaging checks pass and tests override just this facet.
                MessagingAllowances: messagingTablesExist ? messagingAllowances ?? AgreeingMessaging() : null,
                // Default: no internal root configured — the SelfHostedLan and developer-machine state, which
                // reads « not applicable ». Passed BY NAME: this record's own comment warns that appending a
                // value positionally lands it in the wrong slot.
                InternalCertificate: internalCertificate,
                // Default: no Data Protection provider, which reads « not applicable » — the state of every
                // caller that is not the verb itself, and never « 0 remaining », which would authorise deleting
                // the key that opens every cabinet's credentials on the strength of a measurement nobody took.
                SecretProtection: secretProtection));
    }

    private static readonly Guid MessagingCabinet = Guid.Parse("cccccccc-cccc-cccc-cccc-cccccccccccc");

    /// <summary>
    /// One cabinet allocated 200 messages a month, with a counting row for the current month.
    /// ⚠️ The stored allowance is <b>computed by the fold</b>, never retyped: a literal here would be a second copy
    /// of the arithmetic and could agree with a mistake, which is the whole reason this check folds in the service.
    /// </summary>
    private static MessagingAllowanceFacts AgreeingMessaging(
        IReadOnlyList<MessagingAllowanceLedgerEntry>? entries = null,
        bool coverCurrentMonth = true,
        bool sells = true)
    {
        var month = ClinicClock.CurrentMonthKey();
        var ledger = entries ?? new[] { StandingEntry(200) };
        var months = coverCurrentMonth
            ? new[] { new StoredMessagingMonth(month, MessagingAllowanceLedger.Fold(ledger, month) ?? 0, 17) }
            : Array.Empty<StoredMessagingMonth>();

        return new MessagingAllowanceFacts(
            month, sells, new[] { new ClinicMessagingLedgerFact(MessagingCabinet, ledger, months) });
    }

    private static MessagingAllowanceLedgerEntry StandingEntry(int messages) => new(
        Guid.Parse("22222222-2222-2222-2222-222222222222"),
        MessagingAllowanceKind.Standing,
        messages,
        // The rollout month, so it reaches every month asked about however long this deployment has been running.
        "2026-01",
        new DateTime(2026, 1, 5, 9, 0, 0, DateTimeKind.Utc),
        IsCancelled: false);

    /// <summary>
    /// One cabinet on a 30-day trial recorded on 10 Aug 2026, whose stored <c>EndsOn</c> is what the real fold
    /// returns. ⚠️ The expected date is <b>computed by the fold</b>, not retyped as 8 Sep: a literal here would be
    /// a second copy of the arithmetic and could agree with a mistake — which is the whole reason this check folds
    /// in the service rather than in SQL.
    /// </summary>
    private static ClinicSubscriptionLedgerFact AgreeingLedger
    {
        get
        {
            var entries = new[] { TrialEntry };
            var fold = SubscriptionLedger.FoldWithSpans(entries);
            return new ClinicSubscriptionLedgerFact(
                Guid.Parse("aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"),
                fold.EndsOn,
                fold.LatestCoverKind,
                entries);
        }
    }

    private static SubscriptionLedgerEntry TrialEntry => new(
        Guid.Parse("11111111-1111-1111-1111-111111111111"),
        RecordedOnClinicDay: new DateTime(2026, 8, 10),
        RecordedAtUtc: new DateTime(2026, 8, 10, 9, 0, 0, DateTimeKind.Utc),
        DurationMonths: null,
        DurationDays: 30,
        ExplicitEndsOn: null,
        IsCancelled: false,
        Kind: SubscriptionPeriodKind.Trial);

    private static SchemaSide EmptySide => new(
        Array.Empty<IndexFact>(), Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>());

    private static TableConstraintFact PartialExclusionConstraint => new(
        "Appointments",
        "EX_Appointments_NoDoubleBooking",
        'x',
        "EXCLUDE USING gist (\"DoctorId\" WITH =, slot WITH &&) WHERE (\"Status\" <> ALL (ARRAY[5, 6]))");

    // Positional because the record is: `PatientsTotal` (the 7th) is a population, not a defect count, so it is
    // the one non-zero entry. The three positional zeros after it are platform-console's checks; the two
    // clinic-subscription ones are NAMED, because a merge that appended them positionally is exactly how a
    // twenty-first zero lands in the wrong slot and every assertion still passes.
    // ⚠️ One more positional slot than before — `CarriedActsContradictingTheirNote` was inserted at index 10,
    // inside the run of zeros, so every earlier value keeps its meaning and the only one that is not 0
    // (`PatientsTotal`, index 6) is unaffected. This record's own reader documents why appending positionally is
    // how a zero lands in the wrong slot with every assertion still passing.
    private static DataMigrationCounts CleanCounts =>
        new(0, 0, 0, 0, 0, 0, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
            IncoherentActivitySnapshots: 0,
            ClinicsWithoutEntitlement: 0, GrandfatheredEntitlementEntries: 3,
            ClinicsWithPlaintextGoogleToken: 0,
            ClinicsWithoutReferralCode: 0, ReferrersOverRewardLimit: 0);

    private static SchemaVerificationFinding Finding(SchemaVerificationReport report, string check) =>
        report.Findings.Single(f => f.Check == check);

    private static bool IsDrift(SchemaVerificationFinding finding) =>
        finding.Severity == SchemaVerificationSeverity.Drift;

    // ------------------------------------------------------------------ extensions

    [Fact]
    public async Task A_Schema_That_Matches_The_Model_Reports_No_Drift()
    {
        Arrange();

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
        Assert.Equal(0, report.DriftCount);
    }

    // btree_gist is what lets one GiST index mix `=` (uuid) with `&&` (range). Without it the exclusion
    // constraint cannot exist at all, so its absence is drift even when every other check passes.
    [Fact]
    public async Task A_Missing_btree_gist_Is_Drift()
    {
        Arrange(extensions: new[] { "plpgsql" });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "btree_gist")));
        Assert.True(report.HasDrift);
    }

    // unaccent backs the free-text search on every paginated list. Its absence does not degrade search, it makes
    // it throw 42883 the first time anyone types in a box — so it has to be caught here rather than in production.
    [Fact]
    public async Task A_Missing_unaccent_Is_Drift()
    {
        Arrange(extensions: new[] { "plpgsql", "btree_gist" });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "unaccent")));
        Assert.True(report.HasDrift);
    }

    // ------------------------------------------------------------------ the booking constraint

    [Fact]
    public async Task A_Missing_Exclusion_Constraint_Is_Drift()
    {
        Arrange(constraints: Array.Empty<TableConstraintFact>());

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "exclusion-constraint");
        Assert.True(IsDrift(finding));
        Assert.Contains("MISSING", finding.Detail);
    }

    /// <summary>
    /// The check that matters most here. A NON-partial constraint is <b>worse than none</b>: it makes a
    /// cancelled slot permanently unbookable, and rebooking a cancelled slot is the most common scheduling
    /// action there is (AC-P1.16). A report that accepted it would certify the schema as correct while the
    /// clinic could no longer rebook.
    /// </summary>
    [Fact]
    public async Task An_Exclusion_Constraint_Without_A_Predicate_Is_Drift()
    {
        Arrange(constraints: new[]
        {
            new TableConstraintFact(
                "Appointments",
                "EX_Appointments_NoDoubleBooking",
                'x',
                "EXCLUDE USING gist (\"DoctorId\" WITH =, slot WITH &&)"),
        });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "exclusion-constraint");
        Assert.True(IsDrift(finding));
        Assert.Contains("NOT PARTIAL", finding.Detail);
    }

    // A constraint of another kind on the same table must not be mistaken for the exclusion constraint —
    // 'x' is the only contype that excludes overlapping rows.
    [Fact]
    public async Task A_Non_Exclusion_Constraint_Does_Not_Satisfy_The_Check()
    {
        Arrange(constraints: new[]
        {
            new TableConstraintFact("Appointments", "PK_Appointments", 'p', "PRIMARY KEY (\"Id\")"),
        });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "exclusion-constraint")));
    }

    // ------------------------------------------------------------------ model vs database

    /// <summary>
    /// The core of the tool: an index the model declares but the database lacks means a migration was never
    /// applied. This is the failure a green build and a green test suite both miss completely.
    /// </summary>
    [Fact]
    public async Task An_Index_In_The_Model_But_Not_The_Database_Is_Drift()
    {
        var index = new IndexFact("Notifications", "IX_Notifications_Status_ScheduledFor",
            new[] { "Status", "ScheduledFor" }, false, null);
        Arrange(
            model: new SchemaSide(new[] { index }, Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>()),
            database: EmptySide);

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "Notifications(Status, ScheduledFor)");
        Assert.True(IsDrift(finding));
        Assert.Contains("MISSING", finding.Detail);
    }

    /// <summary>
    /// Matched on table + ordered columns, deliberately <b>not</b> on name: EF's generated name and a
    /// hand-written migration's name legitimately differ, and it is the covered columns that decide whether a
    /// query is actually served. Naming the check after the name would make every hand-written index read as
    /// missing.
    /// </summary>
    [Fact]
    public async Task An_Index_Is_Matched_By_Columns_Not_By_Name()
    {
        var modelIndex = new IndexFact("StockMovements", "IX_StockMovements_ClinicId",
            new[] { "ClinicId" }, false, null);
        var databaseIndex = new IndexFact("StockMovements", "ix_stockmovements_clinic_handwritten",
            new[] { "ClinicId" }, false, null);

        Arrange(
            model: new SchemaSide(new[] { modelIndex }, Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>()),
            database: new SchemaSide(new[] { databaseIndex }, Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>()));

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "StockMovements(ClinicId)")));
    }

    // Column ORDER is part of an index's identity — (A, B) does not serve the queries (B, A) does.
    [Fact]
    public async Task An_Index_With_The_Columns_In_A_Different_Order_Is_Drift()
    {
        var modelIndex = new IndexFact("Notifications", "IX", new[] { "Status", "ScheduledFor" }, false, null);
        var databaseIndex = new IndexFact("Notifications", "IX", new[] { "ScheduledFor", "Status" }, false, null);

        Arrange(
            model: new SchemaSide(new[] { modelIndex }, Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>()),
            database: new SchemaSide(new[] { databaseIndex }, Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>()));

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "Notifications(Status, ScheduledFor)")));
    }

    // An EXTRA index in the database is not drift: a DBA may add one for a slow query, and failing the gate for
    // that would train the operator to ignore its exit code.
    [Fact]
    public async Task An_Extra_Index_In_The_Database_Is_Not_Drift()
    {
        var databaseOnly = new IndexFact("Patients", "ix_dba_added", new[] { "LastName" }, false, null);
        Arrange(
            model: EmptySide,
            database: new SchemaSide(new[] { databaseOnly }, Array.Empty<ForeignKeyFact>(), Array.Empty<DecimalColumnFact>()));

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
    }

    [Fact]
    public async Task A_Foreign_Key_In_The_Model_But_Not_The_Database_Is_Drift()
    {
        var fk = new ForeignKeyFact("StockMovements", new[] { "ClinicId" }, "Clinics");
        Arrange(
            model: new SchemaSide(Array.Empty<IndexFact>(), new[] { fk }, Array.Empty<DecimalColumnFact>()),
            database: EmptySide);

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "StockMovements(ClinicId) -> Clinics");
        Assert.True(IsDrift(finding));
    }

    // ------------------------------------------------------------------ decimal precision

    /// <summary>
    /// § 9.5 / AC-P4.36 — the real defect this found on the live database: <c>StockItem.UnitPrice</c> at
    /// <c>(18,2)</c> silently truncates the millime on every Tunisian price.
    /// </summary>
    [Fact]
    public async Task A_Money_Column_With_Two_Decimals_Is_Drift()
    {
        Arrange(database: new SchemaSide(
            Array.Empty<IndexFact>(),
            Array.Empty<ForeignKeyFact>(),
            new[] { new DecimalColumnFact("StockItems", "UnitPrice", 18, 2) }));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "StockItems.UnitPrice");
        Assert.True(IsDrift(finding));
        Assert.Contains("millime", finding.Detail);
    }

    [Fact]
    public async Task A_Money_Column_With_Three_Decimals_Is_Clean()
    {
        Arrange(database: new SchemaSide(
            Array.Empty<IndexFact>(),
            Array.Empty<ForeignKeyFact>(),
            new[] { new DecimalColumnFact("Invoices", "TotalTtc", 18, 3) }));

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
    }

    /// <summary>
    /// AC-P4.38 — the two rate columns keep their own precision on purpose. They are rates, not money, and a
    /// convention that silently widened a VAT rate would be worse than the drift it fixes.
    /// </summary>
    [Theory]
    [InlineData("Clinics")]
    [InlineData("Invoices")]
    public async Task A_Rate_Column_Keeping_Its_Own_Precision_Is_Clean(string table)
    {
        Arrange(database: new SchemaSide(
            Array.Empty<IndexFact>(),
            Array.Empty<ForeignKeyFact>(),
            new[] { new DecimalColumnFact(table, "VatRate", 5, 2) }));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, $"{table}.VatRate");
        Assert.False(IsDrift(finding));
        Assert.Contains("rate column", finding.Detail);
    }

    /// <summary>
    /// Drift in the other direction, and the reason the exception list is not just "skip these": a rate WIDENED
    /// to money precision means the convention swallowed an annotation that existed for a reason. Skipping the
    /// column entirely would have let that through silently.
    /// </summary>
    [Fact]
    public async Task A_Rate_Column_Widened_To_Money_Precision_Is_Drift()
    {
        Arrange(database: new SchemaSide(
            Array.Empty<IndexFact>(),
            Array.Empty<ForeignKeyFact>(),
            new[] { new DecimalColumnFact("Invoices", "VatRate", 18, 3) }));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "Invoices.VatRate");
        Assert.True(IsDrift(finding));
        Assert.Contains("must keep its own", finding.Detail);
    }

    /// <summary>
    /// AC-P4.39 — the model side is asserted independently, and this is what makes the precision fix durable: a
    /// contributor re-adding an explicit <c>HasColumnType</c> would match the database once their own migration
    /// applied, so checking the database alone could never notice.
    /// </summary>
    [Fact]
    public async Task A_Mapped_Decimal_With_The_Wrong_Store_Type_Is_Drift()
    {
        Arrange(mappedDecimals: new[]
        {
            new MappedDecimalFact("StockItem", "UnitPrice", "StockItems", "UnitPrice", "numeric(18,2)"),
        });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "StockItem.UnitPrice");
        Assert.True(IsDrift(finding));
    }

    // `decimal(18,3)` and `numeric(18,3)` are the same store type spelled two ways; only the scale matters.
    [Fact]
    public async Task A_Mapped_Decimal_Spelled_decimal_Is_Accepted()
    {
        Arrange(mappedDecimals: new[]
        {
            new MappedDecimalFact("Invoice", "TotalTtc", "Invoices", "TotalTtc", "decimal(18,3)"),
        });

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
    }

    // ------------------------------------------------------------------ data migrations

    // Multi-act séances: the parent's ProcedureTypeId is a DERIVED snapshot of the first AppointmentProcedures
    // row, so a scalar with no row is a visit whose act the edit dialog cannot see — and the first save of that
    // visit would persist the emptiness. Nothing in the test project touches a database, so this diff is the only
    // gate on the migration's backfill actually having covered those rows.
    [Fact]
    public async Task Appointments_Naming_An_Act_With_No_Procedure_Row_Are_Drift()
    {
        Arrange(counts: CleanCounts with { AppointmentsWithActScalarLackingRow = 4 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "appointment-act-rows")));
    }

    // Before the migration applies there is no child table to count, so the line must read « not applicable »
    // rather than 0 — a 0 would claim a backfill succeeded that has not run.
    [Fact]
    public async Task Appointment_Act_Rows_Reads_Not_Applicable_Before_The_Table_Exists()
    {
        Arrange(counts: CleanCounts with { AppointmentsWithActScalarLackingRow = null });

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "appointment-act-rows")));
    }

    [Fact]
    public async Task Appointment_Notes_Still_Carrying_A_Type_Prefix_Are_Drift()
    {
        Arrange(counts: CleanCounts with { AppointmentsWithTypePrefixRemaining = 3 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "type-prefix-removed")));
    }

    /// <summary>
    /// The overlap count is a <b>pre-flight</b>, so what it means depends on whether the constraint is already
    /// installed — which this check did not ask, and which is why it went red on every hosted deploy of a
    /// database that was perfectly sound.
    ///
    /// <para>⚠️ The old version of this test arranged pairs against the default (installed) constraint and
    /// asserted « cannot be installed ». It passed, and it pinned a sentence that was false about the very
    /// deployment it was describing: with `EX_Appointments_NoDoubleBooking` in place PostgreSQL will not admit a
    /// pair under its predicate, so a non-zero count there says our copy of the predicate has drifted — not that
    /// a human has a double-booking to resolve.</para>
    /// </summary>
    [Fact]
    public async Task Overlapping_Pairs_Block_Installing_The_Constraint_When_It_Is_ABSENT()
    {
        Arrange(
            constraints: Array.Empty<TableConstraintFact>(),
            counts: CleanCounts with { OverlappingAppointmentPairs = 2 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "overlapping-appointment-pairs");
        Assert.True(IsDrift(finding));
        Assert.Contains("block installing", finding.Detail);
    }

    /// <summary>
    /// The self-check, and the reason this pass is worth more than a one-line predicate fix: the rule lives in
    /// three places (the constraint, `AppointmentScheduling.OccupiesSlot`, and the verb's own SQL) and two
    /// migrations in a row added a term to the first two and not the third. An impossible state is now a finding
    /// that names its own cause, so the next omission is caught on the next run.
    /// </summary>
    [Fact]
    public async Task Pairs_While_The_Constraint_Is_INSTALLED_Are_Reported_As_A_Drifted_Predicate()
    {
        Arrange(counts: CleanCounts with { OverlappingAppointmentPairs = 2 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "overlapping-appointment-pairs");
        Assert.True(IsDrift(finding));
        Assert.Contains("drifted", finding.Detail);
        Assert.DoesNotContain("block installing", finding.Detail);
    }

    [Fact]
    public async Task No_Overlapping_Pairs_With_The_Constraint_Installed_Says_Zero_Is_Guaranteed()
    {
        Arrange(counts: CleanCounts with { OverlappingAppointmentPairs = 0 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "overlapping-appointment-pairs");
        Assert.False(IsDrift(finding));
        Assert.Contains("guaranteed", finding.Detail);
    }

    /// <summary>
    /// The retired Google→App import (see the check's own ⚠️): nothing can create another unattributed row and
    /// no product action can clear the stamp on the ones the backfill missed, so a non-zero count is permanent.
    /// It stays <b>reported</b> — the figure belongs in the before/after diff — and stops blocking a deploy,
    /// because a gate that cannot go green teaches an operator to ignore the exit code.
    /// </summary>
    [Fact]
    public async Task Unattributed_Calendar_Import_Rows_Are_Reported_But_Do_Not_Block_A_Deploy()
    {
        Arrange(counts: CleanCounts with { CalendarImportRowsWithoutARun = 3 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "calendar-import-run-backfill");
        Assert.False(IsDrift(finding));
        Assert.Contains("3 row(s)", finding.Detail);
        Assert.Contains("retired", finding.Detail);
        // The whole point: this alone must not fail the verb, or every hosted deploy stays red.
        Assert.False(report.HasDrift);
    }

    /// <summary>
    /// The failure this count exists for: the schema change landed but the backfill covered nothing, so those
    /// items' expiry dates were dropped. A green migration and a green build both look identical.
    /// </summary>
    [Fact]
    public async Task A_Legacy_Expiry_With_No_Opening_Batch_Is_Drift()
    {
        Arrange(counts: CleanCounts with { StockItemsWithLegacyExpiry = 5, StockItemsWithLegacyExpiryLackingBatch = 5 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "stock-batch-backfill");
        Assert.True(IsDrift(finding));
        Assert.Contains("NO opening batch", finding.Detail);
    }

    [Fact]
    public async Task Patients_Missing_A_Normalized_Name_Are_Drift()
    {
        Arrange(counts: CleanCounts with { PatientsMissingNormalizedName = 4 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "normalized-name-populated")));
    }

    /// <summary>
    /// A check whose subject does not exist yet reports <b>not applicable</b>, not drift. Two reasons: work that
    /// has not been implemented is not a regression, and a gate that exits non-zero for unbuilt parts trains the
    /// operator to ignore its exit code — the one thing a gate must never do. Reporting 0 instead would be
    /// worse still: it would claim a backfill succeeded when it never ran.
    /// </summary>
    [Fact]
    public async Task A_Count_Whose_Subject_Does_Not_Exist_Yet_Is_Not_Applicable_Rather_Than_Drift()
    {
        // Every part that has not run yet reports « not applicable » rather than a misleading 0. Spelled out as
        // named overrides because *which* facets are null is the whole assertion.
        Arrange(counts: CleanCounts with
        {
            StockItemsWithLegacyExpiry = null,
            StockItemsWithLegacyExpiryLackingBatch = null,
            StockItemsWithStockLackingBatch = null,
            PatientsMissingNormalizedName = null,
            PatientsTotal = null,
            AppointmentsWithActScalarLackingRow = null,
            ProcedureTypesWithCategoryStillInDescription = null,
            PaymentsWithChequeDetailsOnNonCheque = null,
            PaymentsWithBankedStampOnNonCheque = null,
            PushDeliveriesWithMismatchedClinic = null,
            ClinicSignupOrphans = null,
            RecoveryPointsClaimingSuccessWithNoKey = null,
        });

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
        Assert.Contains("not applicable", Finding(report, "stock-batch-backfill").Detail);
        Assert.Contains("not applicable", Finding(report, "every-stocked-item-has-a-batch").Detail);
        Assert.Contains("not applicable", Finding(report, "normalized-name-populated").Detail);
    }

    /// <summary>
    /// Group B's stamp columns, before its migration has run. The guard is on <c>ChequeBankedOn</c> and NOT on
    /// L8's <c>ChequeNumber</c>, which is the whole reason this case is worth pinning: a database carrying L8 and
    /// not Group B must read « not applicable », because a reassuring <c>0</c> there would claim an invariant was
    /// verified over columns that do not exist.
    /// </summary>
    [Fact]
    public async Task The_Banked_Stamp_Invariant_Is_Not_Applicable_Before_Its_Own_Migration()
    {
        // L8 present (its own count is a real 0), Group B absent.
        Arrange(counts: CleanCounts with { PaymentsWithBankedStampOnNonCheque = null });

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
        Assert.Contains("not applicable", Finding(report, "cheque-banked-only-on-cheques").Detail);
        Assert.DoesNotContain("not applicable", Finding(report, "cheque-details-only-on-cheques").Detail);
    }

    /// <summary>
    /// A banked stamp on a cash payment means a write path reached the columns without passing
    /// <c>ChequeBankedStamp.For</c> — the one thing about these columns the EF model cannot state, and the reason
    /// the invariant is verified here instead of being duplicated as a CHECK constraint.
    /// </summary>
    [Fact]
    public async Task A_Banked_Stamp_On_A_Non_Cheque_Payment_Is_Drift()
    {
        Arrange(counts: CleanCounts with { PaymentsWithBankedStampOnNonCheque = 2 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "cheque-banked-only-on-cheques");
        Assert.True(IsDrift(finding));
        Assert.Contains("ChequeBankedStamp.For", finding.Detail);
    }

    /// <summary>
    /// The post-migration state the live database is in once the batch migration has run: the legacy expiry
    /// column is gone, so the original backfill question is unanswerable forever and the durable invariant takes
    /// over. The retired line must still APPEAR, saying it was superseded — a check that silently vanishes from
    /// the report is indistinguishable from one that was forgotten, which defeats the before/after diff.
    /// </summary>
    [Fact]
    public async Task After_The_Migration_The_Backfill_Check_Says_It_Was_Superseded()
    {
        Arrange(counts: CleanCounts with { StockItemsWithLegacyExpiry = null, StockItemsWithLegacyExpiryLackingBatch = null });

        var report = await CreateService().RunAsync();

        Assert.False(report.HasDrift);
        Assert.Contains("superseded", Finding(report, "stock-batch-backfill").Detail);
        Assert.Contains("at least one lot", Finding(report, "every-stocked-item-has-a-batch").Detail);
    }

    /// <summary>
    /// The durable invariant FEFO depends on: an item holding stock with no lot makes every consume report a
    /// full shortfall against stock that is physically on the shelf.
    /// </summary>
    [Fact]
    public async Task An_Item_Holding_Stock_With_No_Lot_Is_Drift()
    {
        Arrange(counts: CleanCounts with { StockItemsWithLegacyExpiry = null, StockItemsWithLegacyExpiryLackingBatch = null, StockItemsWithStockLackingBatch = 3 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "every-stocked-item-has-a-batch");
        Assert.True(IsDrift(finding));
        Assert.Contains("FEFO has nothing to draw from", finding.Detail);
    }

    // ------------------------------------------------------------------ the report contract

    // The verb's exit code is driven by HasDrift, so the two must agree or a drifted schema exits 0.
    [Fact]
    public async Task HasDrift_Agrees_With_DriftCount()
    {
        Arrange(counts: CleanCounts with { AppointmentsWithTypePrefixRemaining = 1, OverlappingAppointmentPairs = 1 });

        var report = await CreateService().RunAsync();

        Assert.True(report.HasDrift);
        Assert.Equal(2, report.DriftCount);
    }

    // Read-only: the service must never be handed a way to mutate, and must ask its reader exactly once.
    [Fact]
    public async Task The_Report_Reads_Once_And_Writes_Nothing()
    {
        Arrange();

        await CreateService().RunAsync();

        _reader.Verify(r => r.ReadAsync(It.IsAny<CancellationToken>()), Times.Once);
        _reader.VerifyNoOtherCalls();
    }
    // ---------------------------------------------------------------- I6: the audit ledger

    /// <summary>
    /// [I6] A healthy ledger reports both checks clean.
    ///
    /// <para>Only two checks, deliberately: <c>AuditEntryConfiguration</c> declares both of the table's indexes,
    /// so the model-driven diff already verifies them and naming them here would rebuild the hand-maintained
    /// expectation list this whole verb exists to avoid.</para>
    /// </summary>
    [Fact]
    public async Task A_Healthy_Audit_Ledger_Reports_Both_Checks_Clean()
    {
        Arrange();

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "audit-ledger-clinic-nullable")));
        Assert.False(IsDrift(Finding(report, "audit-ledger-has-no-foreign-keys")));
    }

    /// <summary>
    /// [I6][DEV-4] A <c>NOT NULL</c> <c>ClinicId</c> is drift, and this is the check's whole reason for existing.
    ///
    /// <para>The failure it catches is silent: a job or console verb mutating a row with no clinic derivable from
    /// it writes the audit row with a null clinic, and if the column were tightened that insert would throw
    /// <b>inside the interceptor's own swallow-and-log</b>. The ledger would simply stop recording every
    /// non-interactive mutation, with nothing on any screen to say so — and no unit test could see it, because
    /// nothing in this suite touches a database.</para>
    /// </summary>
    [Fact]
    public async Task A_Not_Null_Audit_ClinicId_Is_Drift()
    {
        Arrange(auditLedger: new AuditLedgerFacts(TableExists: true, ClinicIdIsNullable: false));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "audit-ledger-clinic-nullable");
        Assert.True(IsDrift(finding));
        Assert.Contains("NOT NULL", finding.Detail);
    }

    /// <summary>
    /// [I6] A foreign key on <c>AuditEntries</c> is drift — the one assertion in the whole report that looks for
    /// something <b>absent</b>.
    ///
    /// <para>It is needed because the model-to-database FK diff only reports a <i>missing</i> key and can never
    /// see an <i>extra</i> one. A well-meaning <c>ClinicId -&gt; Clinics ON DELETE CASCADE</c> would erase a
    /// clinic's audit history along with the clinic, which is the one thing a ledger must never do.</para>
    /// </summary>
    [Fact]
    public async Task A_Foreign_Key_On_The_Audit_Table_Is_Drift()
    {
        var database = new SchemaSide(
            Array.Empty<IndexFact>(),
            new[] { new ForeignKeyFact("AuditEntries", new[] { "ClinicId" }, "Clinics") },
            Array.Empty<DecimalColumnFact>());

        Arrange(database: database);

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "audit-ledger-has-no-foreign-keys");
        Assert.True(IsDrift(finding));
        Assert.Contains("AuditEntries(ClinicId) -> Clinics", finding.Detail);
    }

    // A foreign key on some OTHER table is none of this check's business — it must not fire on the ~40 legitimate
    // ones the schema already has.
    [Fact]
    public async Task A_Foreign_Key_On_Another_Table_Does_Not_Trip_The_Audit_Check()
    {
        var fk = new ForeignKeyFact("Expenses", new[] { "ClinicId" }, "Clinics");
        var side = new SchemaSide(
            Array.Empty<IndexFact>(), new[] { fk }, Array.Empty<DecimalColumnFact>());

        Arrange(model: side, database: side);

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "audit-ledger-has-no-foreign-keys")));
    }

    /// <summary>
    /// [I6] Before the migration is applied, both checks report « not applicable » — <b>named, not dropped</b>.
    ///
    /// <para>Same rule as the stock-batch phases: a check that silently vanishes from the report is
    /// indistinguishable from one that was forgotten, and the whole before/after-and-diff workflow depends on
    /// every line being accounted for.</para>
    /// </summary>
    [Fact]
    public async Task Before_The_Migration_Both_Audit_Checks_Are_Named_As_Not_Applicable()
    {
        Arrange(auditLedger: new AuditLedgerFacts(TableExists: false, ClinicIdIsNullable: null));

        var report = await CreateService().RunAsync();

        foreach (var check in new[] { "audit-ledger-clinic-nullable", "audit-ledger-has-no-foreign-keys" })
        {
            var finding = Finding(report, check);
            Assert.False(IsDrift(finding));
            Assert.Contains("not applicable", finding.Detail);
        }
    }

    // The findings are filed under their own section, so the operator diff groups them rather than scattering
    // them through « Data migrations ».
    [Fact]
    public async Task The_Audit_Findings_Are_Filed_Under_Their_Own_Section()
    {
        Arrange();

        var report = await CreateService().RunAsync();

        Assert.Equal("Audit ledger", Finding(report, "audit-ledger-clinic-nullable").Scope);
        Assert.Equal("Audit ledger", Finding(report, "audit-ledger-has-no-foreign-keys").Scope);
    }

    // L4a's backfill, and the same quiet failure as the category move above: EF's differ scaffolds
    // `defaultValue: 0` for a new non-nullable int, so a clinic left at zero has a retention policy of
    // « keep nothing » and a staleness threshold that fires immediately — while the columns, the endpoint and
    // the settings screen are all present and correct. Only a database read can see it.
    [Fact]
    public async Task Clinics_Left_With_A_Zero_Backup_Retention_Are_Drift()
    {
        Arrange(counts: CleanCounts with { ClinicsWithUnsetBackupSchedule = 3 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "backup-schedule-backfill")));
    }

    // Before the columns exist the question cannot be asked, so the line must read « not applicable » rather
    // than a reassuring 0 — the distinction the whole nullable-count convention in this file exists for.
    [Fact]
    public async Task Backup_Schedule_Backfill_Reads_Not_Applicable_Before_The_Columns_Exist()
    {
        Arrange(counts: CleanCounts with { ClinicsWithUnsetBackupSchedule = null });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "backup-schedule-backfill");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    // Part 6 — the one relationship in the push tables no constraint can state, because the two clinic ids live in
    // different tables. A mismatch is a cross-clinic notification, and a lock screen has no request-time check left
    // to stop one; the dispatcher's own comparison is the last line of defence, so a non-zero count here means a
    // write path already produced what it exists to catch.
    [Fact]
    public async Task Queued_Pushes_Naming_A_Different_Clinic_From_Their_Device_Are_Drift()
    {
        Arrange(counts: CleanCounts with { PushDeliveriesWithMismatchedClinic = 2 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "push-delivery-clinic-matches-device")));
    }

    [Fact]
    public async Task Push_Clinic_Match_Reads_Not_Applicable_Before_The_Tables_Exist()
    {
        Arrange(counts: CleanCounts with { PushDeliveriesWithMismatchedClinic = null });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "push-delivery-clinic-matches-device");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    // ------------------------------------------------------------------ cabinet entitlements

    // [FR-13][AC-6.4] The check that catches a THIRD clinic-construction door, which is the whole reason it counts
    // over every cabinet rather than over the doors we know about. Its symptom is not an error: such a cabinet
    // works normally until the gate ships, and is then refused every write it attempts.
    [Fact]
    public async Task A_Cabinet_With_No_Entitlement_Is_Drift()
    {
        Arrange(counts: CleanCounts with { ClinicsWithoutEntitlement = 1 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "every-clinic-has-an-entitlement")));
    }

    // clinic-referral. A cabinet with no parrainage code shows an empty card, and the remedy is the migration's own
    // idempotent backfill — so it is drift, and the detail names that remedy.
    [Fact]
    public async Task A_Cabinet_With_No_Referral_Code_Is_Drift_And_Names_The_Backfill()
    {
        Arrange(counts: CleanCounts with { ClinicsWithoutReferralCode = 2 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "every-clinic-has-a-referral-code");
        Assert.True(IsDrift(finding));
        Assert.Contains("BackfillReferralCodesSql", finding.Detail);
    }

    [Fact]
    public async Task More_Than_Five_Remises_Spent_By_One_Cabinet_Is_Drift()
    {
        Arrange(counts: CleanCounts with { ReferrersOverRewardLimit = 1 });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "referral-rewards-within-limit")));
        Assert.False(IsDrift(Finding(report, "every-clinic-has-a-referral-code")));
    }

    [Fact]
    public async Task The_Referral_Checks_Read_Not_Applicable_Before_The_Columns_Exist()
    {
        Arrange(counts: CleanCounts with { ClinicsWithoutReferralCode = null, ReferrersOverRewardLimit = null });

        var report = await CreateService().RunAsync();

        Assert.Contains("not applicable", Finding(report, "every-clinic-has-a-referral-code").Detail,
            StringComparison.OrdinalIgnoreCase);
        Assert.False(IsDrift(Finding(report, "referral-rewards-within-limit")));
    }

    [Fact]
    public async Task Entitlement_Coverage_Reads_Not_Applicable_Before_The_Tables_Exist()
    {
        Arrange(counts: CleanCounts with { ClinicsWithoutEntitlement = null });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "every-clinic-has-an-entitlement");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    // [R-6] The stored end date must equal its ledger's fold. This is the check that catches a write path setting
    // EndsOn without going through ClinicSubscription.RecomputeFrom — including the tempting hand-computed trial
    // date, which is off by one against the fold and would be red on every new cabinet.
    [Fact]
    public async Task A_Stored_End_Date_That_Is_Not_Its_Ledgers_Fold_Is_Drift()
    {
        var entries = new[] { TrialEntry };
        Arrange(subscriptionLedgers: new[]
        {
            // The off-by-one a hand-written `creationDay.AddDays(trialDays - 1)` produces one way or the other:
            // one day past what the exclusive cursor yields.
            new ClinicSubscriptionLedgerFact(
                Guid.NewGuid(),
                SubscriptionLedger.Fold(entries)!.Value.AddDays(1),
                SubscriptionPeriodKind.Trial,
                entries)
        });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "subscription-end-date-matches-ledger")));
    }

    // [platform-console Q-1] The cover kind is a denormalisation of the same fold, and it can drift in exactly the
    // way the end date can: a write path that reaches the column without RecomputeFrom, or a backfill that missed
    // rows. Its symptom is silent — a cabinet dropping out of the console's « en essai » filter — so the check is
    // the only thing that can see it.
    [Fact]
    public async Task A_Stored_Cover_Kind_That_Is_Not_Its_Ledgers_Is_Drift()
    {
        var entries = new[] { TrialEntry };
        Arrange(subscriptionLedgers: new[]
        {
            new ClinicSubscriptionLedgerFact(
                Guid.NewGuid(),
                SubscriptionLedger.Fold(entries),
                SubscriptionPeriodKind.Paid, // the ledger says Trial
                entries)
        });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "subscription-cover-kind-matches-ledger")));
    }

    [Fact]
    public async Task An_Entitlement_Naming_Its_Ledgers_Cover_Is_Not_Drift()
    {
        Arrange();

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "subscription-cover-kind-matches-ledger")));
    }

    // Before the migration the column does not exist, and « not applicable » is the honest answer — a null stored
    // kind is also a real value (« every entry cancelled »), which is why the reader reports the two separately.
    [Fact]
    public async Task The_Cover_Kind_Check_Reads_Not_Applicable_Before_The_Column_Exists()
    {
        Arrange(coverKindColumnPresent: false);

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "subscription-cover-kind-matches-ledger");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    // The satisfied direction, and the one that pins WHICH date is right: the trial folds to day 30 counting the
    // recorded day as day 1 (AC-1.1 — 10 Aug → 8 Sep, not 9 Sep). Asserted here rather than only in
    // SubscriptionLedgerTests because this is the pair `verify-schema` compares in production.
    [Fact]
    public async Task An_Entitlement_Ending_Where_Its_Ledger_Folds_Is_Not_Drift()
    {
        Arrange();

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "subscription-end-date-matches-ledger")));
        Assert.Equal(new DateTime(2026, 9, 8), SubscriptionLedger.Fold(new[] { TrialEntry }));
    }

    [Fact]
    public async Task The_Ledger_Fold_Check_Reads_Not_Applicable_Before_The_Tables_Exist()
    {
        Arrange(subscriptionLedgers: null);
        _reader
            .Setup(r => r.ReadAsync(It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SchemaFacts(
                new[] { "plpgsql", "btree_gist", "unaccent" },
                new[] { PartialExclusionConstraint },
                EmptySide,
                EmptySide,
                Array.Empty<MappedDecimalFact>(),
                CleanCounts,
                new AuditLedgerFacts(TableExists: true, ClinicIdIsNullable: true),
                SubscriptionLedgers: null,
                SubscriptionCoverKindColumnPresent: false,
                MessagingAllowances: null,
                InternalCertificate: null));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "subscription-end-date-matches-ledger");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    // [AC-6.4] Reported with its count and NEVER drift, however many there are. Asserting « grandfathered entries
    // == cabinets » would go red on the deployment's very first signup — the shape that gets a check deleted as
    // noisy — so the equality belongs to FR-9's before/after diff instead.
    [Theory]
    [InlineData(0)]
    [InlineData(3)]
    [InlineData(4000)]
    public async Task The_Grandfathered_Count_Is_Reported_And_Never_Drift(int count)
    {
        Arrange(counts: CleanCounts with { GrandfatheredEntitlementEntries = count });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "subscription-grandfathered-entries");
        Assert.False(IsDrift(finding));
        Assert.Contains(count.ToString(), finding.Detail, StringComparison.Ordinal);
    }

    // ---- The internal root certificate (hosted-security-hardening FR-2.6) ------------------------

    // A deployment with no internal CA — SelfHostedLan, and every developer machine — must read « not
    // applicable ». Reporting 0 days there would be a permanent false alarm on the two topologies that
    // correctly have no certificate to expire.
    [Fact]
    public async Task A_Deployment_With_No_Internal_Certificate_Reads_Not_Applicable()
    {
        Arrange(internalCertificate: null);

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "internal-certificate-days-remaining");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    // [FR-2.6] The count is the point: a ten-year certificate has to become visible years before it matters,
    // on the tool somebody already runs. Info, never drift, whatever the number — 3 400 days left must not
    // turn `verify-schema` into exit 2.
    [Theory]
    [InlineData(3650)]
    [InlineData(40)]
    [InlineData(1)]
    public async Task A_Usable_Certificate_Reports_Its_Remaining_Days_As_Info(int daysRemaining)
    {
        Arrange(internalCertificate: new InternalCertificateFact(
            "/certs/ca.crt", daysRemaining, Usable: true, Detail: $"valide ({daysRemaining} jour(s))"));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "internal-certificate-days-remaining");
        Assert.False(IsDrift(finding));
        Assert.Contains(daysRemaining.ToString(), finding.Detail, StringComparison.Ordinal);
        Assert.Contains("/certs/ca.crt", finding.Detail, StringComparison.Ordinal);
    }

    // The one case that IS drift, and the reason the severity is not simply « always Info »: an expired or
    // unreadable root rendered as `[  ok ]` is the failure shape this whole report exists to prevent. The
    // negative day count is kept rather than clamped — « expired 12 days ago » and « expires today » are
    // different operator situations.
    [Fact]
    public async Task An_Unusable_Certificate_Is_Drift_And_Says_Why()
    {
        Arrange(internalCertificate: new InternalCertificateFact(
            "/certs/ca.crt", -12, Usable: false, Detail: "le certificat « /certs/ca.crt » a expiré le 2026-07-31 UTC"));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "internal-certificate-days-remaining");
        Assert.True(IsDrift(finding));
        Assert.Contains("expiré", finding.Detail, StringComparison.Ordinal);
    }

    // ---------------------------------------------------------------- FR-3.1 / FR-3.4 (Part 3, Custody)

    private static SecretProtectionFacts Protection(
        bool certificateProtected = true, params (string Name, int Rows, int Outstanding)[] families) =>
        new(certificateProtected,
            certificateProtected ? 3600 : null,
            families.Length == 0
                ? new[] { new SecretFamilyFact("User.ProtectedTotpSecret", 4, 0) }
                : families.Select(f => new SecretFamilyFact(f.Name, f.Rows, f.Outstanding)).ToArray());

    // ⚠️ The single most important case in this pair. `secrets-protected-under-current-ring` reading zero is what
    // authorises DELETING the superseded plaintext key files — so « we could not measure » must never render as
    // « nothing left to do ». Getting this backwards destroys every second factor on the deployment at once.
    [Fact]
    public async Task Secret_Protection_Is_Not_Applicable_Rather_Than_Zero_When_It_Cannot_Be_Read() // [FR-3.1]
    {
        Arrange(secretProtection: null);

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "secrets-protected-under-current-ring");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.Ordinal);
        Assert.DoesNotContain("every stored secret", finding.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task An_Unencrypted_Key_Ring_Is_Drift() // [FR-3.1]
    {
        Arrange(secretProtection: Protection(certificateProtected: false));

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "key-ring-protection")));
    }

    // A LAN install running as a Windows service encrypts the ring with DPAPI — reading that as « NOT encrypted »
    // flagged every LAN install, and kept CI's Local-mode job red.
    [Fact]
    public async Task A_Dpapi_Protected_Key_Ring_Is_Not_Drift() // [FR-3.1]
    {
        Arrange(secretProtection: Protection(certificateProtected: false) with
        {
            CertificateRequired = false,
            ProtectedByDpapi = true,
        });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "key-ring-protection");
        Assert.False(IsDrift(finding));
        Assert.Contains("DPAPI", finding.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task No_Certificate_Where_None_Is_Required_Is_Not_Drift() // [FR-3.1]
    {
        Arrange(secretProtection: Protection(certificateProtected: false) with { CertificateRequired = false });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "key-ring-protection");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.Ordinal);
    }

    // The hosted deployment still needs its certificate: DPAPI does not exist on its Linux host.
    [Fact]
    public async Task No_Certificate_Where_One_Is_Required_Is_Still_Drift() // [FR-3.1]
    {
        Arrange(secretProtection: Protection(certificateProtected: false) with { CertificateRequired = true });

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "key-ring-protection")));
    }

    [Fact]
    public async Task An_Encrypted_Key_Ring_Reports_Its_Remaining_Life() // [FR-3.1 / FR-3.2]
    {
        Arrange(secretProtection: Protection());

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "key-ring-protection");
        Assert.False(IsDrift(finding));
        Assert.Contains("3600", finding.Detail, StringComparison.Ordinal);
    }

    // Per family, never one total — the six families recover four different ways, so « 3 remaining » does not
    // tell an operator which recovery they need.
    [Fact]
    public async Task Secrets_Under_A_Superseded_Generation_Are_Drift_And_Named_Per_Family() // [FR-3.1]
    {
        Arrange(secretProtection: Protection(
            certificateProtected: true,
            ("User.ProtectedTotpSecret", 10, 3),
            ("PlatformAccount.ProtectedTotpSecret", 2, 0)));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "secrets-protected-under-current-ring");
        Assert.True(IsDrift(finding));
        Assert.Contains("User.ProtectedTotpSecret 7/10", finding.Detail, StringComparison.Ordinal);
        Assert.Contains("PlatformAccount.ProtectedTotpSecret 2/2", finding.Detail, StringComparison.Ordinal);
        Assert.Contains("reprotect-secrets", finding.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Every_Secret_Under_The_Current_Generation_Is_Clean() // [FR-3.1]
    {
        Arrange(secretProtection: Protection(true, ("User.ProtectedTotpSecret", 10, 0)));

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "secrets-protected-under-current-ring")));
    }

    // FR-3.4. A backfill is invisible to every other layer — an unconverted clinic syncs perfectly from the
    // cleartext nobody encrypted — so the count is what says it finished, and it gates dropping the column.
    [Fact]
    public async Task A_Google_Token_Still_In_The_Clear_Is_Drift() // [FR-3.4]
    {
        Arrange(counts: CleanCounts with { ClinicsWithPlaintextGoogleToken = 2 });

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "google-token-protected");
        Assert.True(IsDrift(finding));
        Assert.Contains("GoogleRefreshToken", finding.Detail, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Google_Tokens_All_Protected_Is_Clean() // [FR-3.4]
    {
        Arrange(counts: CleanCounts with { ClinicsWithPlaintextGoogleToken = 0 });

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "google-token-protected")));
    }

    [Fact]
    public async Task Google_Token_Protection_Is_Not_Applicable_Before_The_Column_Exists() // [FR-3.4]
    {
        Arrange(counts: CleanCounts with { ClinicsWithPlaintextGoogleToken = null });

        var report = await CreateService().RunAsync();

        Assert.Contains("not applicable", Finding(report, "google-token-protected").Detail, StringComparison.Ordinal);
    }

    // ------------------------------------------------------------------ the WhatsApp reminder forfait (§ 39)

    [Fact]
    public async Task A_Month_Storing_Exactly_Its_Ledgers_Fold_Is_Not_Drift()
    {
        Arrange();

        var report = await CreateService().RunAsync();

        Assert.False(IsDrift(Finding(report, "monthly-allowance-matches-ledger")));
    }

    // [R-6] Both directions, because they are opposite defects and only one favours the vendor: a snapshot ABOVE the
    // fold lets a cabinet send messages nobody allocated, one BELOW holds reminders it has paid for. A single
    // « N rows disagree » would hide which, and the two need different responses.
    [Theory]
    [InlineData(300, "MORE")]
    [InlineData(50, "less")]
    public async Task A_Month_Disagreeing_With_Its_Ledger_Is_Drift_In_Both_Directions(int stored, string expected)
    {
        var ledger = new[] { StandingEntry(200) };
        Arrange(messagingAllowances: new MessagingAllowanceFacts(
            ClinicClock.CurrentMonthKey(),
            SellsVendorMessaging: true,
            new[]
            {
                new ClinicMessagingLedgerFact(
                    MessagingCabinet,
                    ledger,
                    new[] { new StoredMessagingMonth(ClinicClock.CurrentMonthKey(), stored, 0) })
            }));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "monthly-allowance-matches-ledger");
        Assert.True(IsDrift(finding));
        Assert.Contains(expected, finding.Detail, StringComparison.Ordinal);
    }

    // The case a SQL re-implementation of the fold would most likely get wrong, and the reason this check reads rows:
    // a CANCELLED entry contributes to no month, the current one included (AC-7.4), while a *lowering* would wait for
    // the next. A stored 900 here is exactly what a refold that skipped the cancellation would have left behind.
    [Fact]
    public async Task A_Cancelled_Allocation_Is_Folded_Out_Of_The_Month_It_Fed()
    {
        var month = ClinicClock.CurrentMonthKey();
        var topUp = new MessagingAllowanceLedgerEntry(
            Guid.Parse("33333333-3333-3333-3333-333333333333"),
            MessagingAllowanceKind.TopUp,
            700,
            month,
            new DateTime(2026, 2, 1, 9, 0, 0, DateTimeKind.Utc),
            IsCancelled: true);
        var ledger = new[] { StandingEntry(200), topUp };

        Arrange(messagingAllowances: new MessagingAllowanceFacts(
            month,
            SellsVendorMessaging: true,
            new[]
            {
                new ClinicMessagingLedgerFact(
                    MessagingCabinet, ledger, new[] { new StoredMessagingMonth(month, 900, 0) })
            }));

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "monthly-allowance-matches-ledger")));
        Assert.Equal(200, MessagingAllowanceLedger.Fold(ledger, month));
    }

    // ⚠️ The case a `Fold(...) ?? 0` gets wrong, and it is the vendor's OWN documented behaviour rather than an
    // exotic edge: cancelling every allocation feeding a month folds to null, and both writers — the refold and the
    // daily pass — deliberately leave the snapshot standing so consumption still reads against it (AC-7.4, FR-4).
    // Collapsing null to 0 reports that as « stores MORE than its ledger » on every cabinet it happens to.
    [Fact]
    public async Task A_Month_Whose_Whole_Ledger_Was_Cancelled_Keeps_Its_Snapshot_And_Is_Not_Drift()
    {
        var month = ClinicClock.CurrentMonthKey();
        var cancelled = new MessagingAllowanceLedgerEntry(
            Guid.Parse("55555555-5555-5555-5555-555555555555"),
            MessagingAllowanceKind.Standing,
            200,
            "2026-01",
            new DateTime(2026, 1, 5, 9, 0, 0, DateTimeKind.Utc),
            IsCancelled: true);

        Arrange(messagingAllowances: new MessagingAllowanceFacts(
            month,
            SellsVendorMessaging: true,
            new[]
            {
                new ClinicMessagingLedgerFact(
                    MessagingCabinet,
                    new[] { cancelled },
                    new[] { new StoredMessagingMonth(month, 200, 173) })
            }));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "monthly-allowance-matches-ledger");
        Assert.False(IsDrift(finding));
        Assert.Contains("not compared", finding.Detail, StringComparison.Ordinal);
        Assert.Null(MessagingAllowanceLedger.Fold(new[] { cancelled }, month));
    }

    // [FR-1a] The figure that says « the pass has not run » rather than « these practices are idle ».
    [Fact]
    public async Task A_Cabinet_With_No_Counting_Row_For_This_Month_Is_Drift()
    {
        Arrange(messagingAllowances: AgreeingMessaging(coverCurrentMonth: false));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "messaging-month-covers-every-clinic");
        Assert.True(IsDrift(finding));
        Assert.Contains(ClinicClock.CurrentMonthKey(), finding.Detail, StringComparison.Ordinal);
    }

    // [EC-16] The load-bearing case for the two deployment kinds the feature is absent from. Nothing registers the
    // daily pass there, so every cabinet is legitimately uncovered from the second month onwards — and a check that
    // is permanently red is a check an operator learns to skip past, taking the other two with it.
    [Fact]
    public async Task Where_The_Deployment_Does_Not_Sell_Messaging_The_Coverage_Check_Does_Not_Apply()
    {
        Arrange(messagingAllowances: AgreeingMessaging(coverCurrentMonth: false, sells: false));

        var report = await CreateService().RunAsync();

        var finding = Finding(report, "messaging-month-covers-every-clinic");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);

        // ...and the other three still run there: the tables exist and their rows can still drift.
        Assert.Equal(4, report.Findings.Count(f => f.Scope == "Messaging allowances"));
    }

    [Fact]
    public async Task An_Allocation_In_A_Legal_Form_Is_Not_Drift()
    {
        Arrange();

        Assert.False(IsDrift(Finding(await CreateService().RunAsync(), "messaging-allowance-entry-has-one-form")));
    }

    // Every one of these is SILENT in the fold rather than loud — an unknown kind and a malformed month contribute
    // nothing, so the cabinet reads as having no allowance, while a top-up of zero turns « aucun forfait » into
    // « forfait épuisé ». None of them can be built through MessagingAllowanceEntry.Create, which is the point: a row
    // in one of these shapes means some write path reached the table without passing the guard.
    [Theory]
    [InlineData((MessagingAllowanceKind)0, 200, "2026-01")]
    [InlineData(MessagingAllowanceKind.Standing, -5, "2026-01")]
    [InlineData(MessagingAllowanceKind.TopUp, 0, "2026-01")]
    [InlineData(MessagingAllowanceKind.Standing, 200, "2026-13")]
    [InlineData(MessagingAllowanceKind.Standing, 200, "janvier")]
    public async Task An_Allocation_The_Fold_Cannot_Read_Is_Drift(
        MessagingAllowanceKind kind, int messages, string effectiveMonth)
    {
        var malformed = new MessagingAllowanceLedgerEntry(
            Guid.Parse("44444444-4444-4444-4444-444444444444"),
            kind,
            messages,
            effectiveMonth,
            new DateTime(2026, 1, 5, 9, 0, 0, DateTimeKind.Utc),
            IsCancelled: false);

        Arrange(messagingAllowances: AgreeingMessaging(new[] { malformed }, coverCurrentMonth: false));

        var report = await CreateService().RunAsync();

        Assert.True(IsDrift(Finding(report, "messaging-allowance-entry-has-one-form")));
    }

    // ------------------------------------------------------------------ roll-over (owner, 2026-11-30)

    private static MessagingAllowanceFacts ChainFacts(int? currentCarriedIn, int? lastCarriedIn = 0, int lastConsumed = 50)
    {
        var current = ClinicClock.CurrentMonthKey();
        var last = ClinicClock.PrecedingMonthKeys(current, 1)[0];
        var ledger = new[] { StandingEntry(200) };
        var months = new[]
        {
            new StoredMessagingMonth(last, 200, lastConsumed, lastCarriedIn),
            new StoredMessagingMonth(current, 200, 0, currentCarriedIn),
        };

        return new MessagingAllowanceFacts(
            current, true, new[] { new ClinicMessagingLedgerFact(MessagingCabinet, ledger, months) },
            CarriedInPresent: true);
    }

    [Fact]
    public async Task A_Month_Carrying_What_The_Last_One_Left_Is_Not_Drift()
    {
        Arrange(messagingAllowances: ChainFacts(currentCarriedIn: 150));

        Assert.False(IsDrift(Finding(await CreateService().RunAsync(), "carried-in-matches-chain")));
    }

    // The daily pass reconciles today's row, so a wrong one is something a run can repair: drift.
    [Fact]
    public async Task This_Month_Carrying_The_Wrong_Balance_Is_Drift()
    {
        Arrange(messagingAllowances: ChainFacts(currentCarriedIn: 999));

        Assert.True(IsDrift(Finding(await CreateService().RunAsync(), "carried-in-matches-chain")));
    }

    // A pre-roll-over predecessor carries nothing, and a pre-roll-over row is never compared.
    [Fact]
    public async Task Rows_Written_Before_Roll_Over_Are_Not_Compared()
    {
        Arrange(messagingAllowances: ChainFacts(currentCarriedIn: 0, lastCarriedIn: null));

        Assert.False(IsDrift(Finding(await CreateService().RunAsync(), "carried-in-matches-chain")));
    }

    [Fact]
    public async Task Before_The_Roll_Over_Migration_The_Chain_Check_Does_Not_Apply()
    {
        Arrange(messagingAllowances: AgreeingMessaging());

        var finding = Finding(await CreateService().RunAsync(), "carried-in-matches-chain");
        Assert.False(IsDrift(finding));
        Assert.Contains("not applicable", finding.Detail, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Every_Messaging_Check_Reads_Not_Applicable_Before_The_Tables_Exist()
    {
        Arrange(messagingTablesExist: false);

        var report = await CreateService().RunAsync();

        var messaging = report.Findings.Where(f => f.Scope == "Messaging allowances").ToList();
        Assert.Equal(4, messaging.Count);
        Assert.All(messaging, f => Assert.False(IsDrift(f)));
        Assert.All(messaging, f =>
            Assert.Contains("not applicable", f.Detail, StringComparison.OrdinalIgnoreCase));
    }
}
