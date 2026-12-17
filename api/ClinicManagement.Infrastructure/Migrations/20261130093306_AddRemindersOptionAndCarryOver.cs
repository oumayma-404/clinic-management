using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicManagement.Infrastructure.Migrations
{
    /// <summary>
    /// Reminders become an option the vendor switches on per cabinet, and unused messages roll over (owner, 2026-11-30).
    ///
    /// <para><b>Schema:</b> <c>ClinicSubscriptions.RemindersIncluded</c> (+ who / when) and
    /// <c>ClinicMessagingMonths.CarriedInMessages</c> — nullable, and null means « written before roll-over », which
    /// carries nothing (<c>MessagingCarryOver</c>).</para>
    ///
    /// <para><b>Data, append-only:</b></para>
    /// <list type="number">
    /// <item>A cabinet whose standing forfait was recorded by the <b>vendor</b> (console or <c>messaging-grant</c>)
    /// and is above 0 bought something: its option is switched on.</item>
    /// <item>A cabinet whose standing forfait is still the one the <b>system</b> provisioned gets a standing <b>0</b> for
    /// the current month — it never bought the option, and with roll-over it would otherwise bank its forfait every
    /// month. Its current month row is refolded to match (0 + this month's top-ups), so
    /// <c>monthly-allowance-matches-ledger</c> stays green.</item>
    /// <item>The current month's rows start the roll-over chain at 0, so nothing is banked from before today.</item>
    /// </list>
    ///
    /// <para>⚠️ A current-month 0 is a lowering that does not wait for next month (the console's rule for a lowering).
    /// Safe here because no cabinet could send before this release: SMS was not live and no WhatsApp template was ever
    /// approved. Check before deploying: no current-month counting row with <c>ConsumedMessages &gt; 0</c>.</para>
    /// </summary>
    public partial class AddRemindersOptionAndCarryOver : Migration
    {
        private const int StandingKind = 1;

        private const int TopUpKind = 2;

        private const string Author = "job|migration:AddRemindersOptionAndCarryOver";

        /// <summary>The current Tunisian month (UTC+1 all year), as <c>AAAA-MM</c>.</summary>
        private const string CurrentMonthSql =
            "to_char(date_trunc('month', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 hour'), 'YYYY-MM')";

        /// <summary>The standing entry in force for the current month, per cabinet — the fold's own ordering.</summary>
        private static readonly string StandingInForceSql = $"""
            CROSS JOIN LATERAL (
                SELECT e."Messages", e."RecordedBy"
                FROM "MessagingAllowanceEntries" e
                WHERE e."ClinicId" = c."Id"
                  AND e."Kind" = {StandingKind}
                  AND NOT e."IsCancelled"
                  AND e."EffectiveMonth" <= {CurrentMonthSql}
                ORDER BY e."EffectiveMonth" DESC, e."RecordedAtUtc" DESC, e."Id" DESC
                LIMIT 1
            ) f
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "RemindersIncluded",
                table: "ClinicSubscriptions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTime>(
                name: "RemindersIncludedChangedAtUtc",
                table: "ClinicSubscriptions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "RemindersIncludedChangedBy",
                table: "ClinicSubscriptions",
                type: "character varying(200)",
                maxLength: 200,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "CarriedInMessages",
                table: "ClinicMessagingMonths",
                type: "integer",
                nullable: true);

            // 1 — the vendor's own customers: switched on. Before 2, which would hide their figure behind the new 0.
            migrationBuilder.Sql($"""
                UPDATE "ClinicSubscriptions" s
                SET "RemindersIncluded" = true,
                    "RemindersIncludedChangedAtUtc" = NOW(),
                    "RemindersIncludedChangedBy" = '{Author}'
                FROM "Clinics" c
                {StandingInForceSql}
                WHERE s."ClinicId" = c."Id"
                  AND f."Messages" > 0
                  AND (f."RecordedBy" LIKE 'console|%' OR f."RecordedBy" = 'job|messaging-grant');
                """);

            // 2 — a standing 0 for every cabinet still on the system-provisioned figure ...
            migrationBuilder.Sql($"""
                INSERT INTO "MessagingAllowanceEntries" (
                    "Id", "ClinicId", "Kind", "Messages", "EffectiveMonth", "Amount", "Method", "Reference",
                    "Note", "RecordedAtUtc", "RecordedBy", "IsCancelled", "CancelledAtUtc", "CancelledBy",
                    "CancelReason", "CreatedAt")
                SELECT
                    gen_random_uuid(), c."Id", {StandingKind}, 0, {CurrentMonthSql},
                    NULL, NULL, NULL,
                    'Rappels non inclus : l''option est à activer dans la console.',
                    NOW(), '{Author}',
                    false, NULL, NULL, NULL, NOW()
                FROM "Clinics" c
                {StandingInForceSql}
                WHERE f."Messages" > 0
                  AND f."RecordedBy" IN ('job|migration:AddClinicMessagingAllowances', 'job|provisioning');
                """);

            // ... and its current month row follows the ledger: 0 + that month's top-ups.
            migrationBuilder.Sql($"""
                UPDATE "ClinicMessagingMonths" m
                SET "AllowanceMessages" = COALESCE((
                        SELECT SUM(t."Messages")
                        FROM "MessagingAllowanceEntries" t
                        WHERE t."ClinicId" = m."ClinicId"
                          AND t."Kind" = {TopUpKind}
                          AND NOT t."IsCancelled"
                          AND t."EffectiveMonth" = m."MonthKey"), 0),
                    "UpdatedAt" = NOW()
                WHERE m."MonthKey" = {CurrentMonthSql}
                  AND EXISTS (
                      SELECT 1 FROM "MessagingAllowanceEntries" z
                      WHERE z."ClinicId" = m."ClinicId" AND z."RecordedBy" = '{Author}');
                """);

            // 3 — the roll-over chain starts with this month.
            migrationBuilder.Sql($"""
                UPDATE "ClinicMessagingMonths"
                SET "CarriedInMessages" = 0
                WHERE "MonthKey" = {CurrentMonthSql};
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Cancelled, never deleted — the ledger's own correction; the daily pass re-folds the months it fed.
            migrationBuilder.Sql($"""
                UPDATE "MessagingAllowanceEntries"
                SET "IsCancelled" = true, "CancelledAtUtc" = NOW(), "CancelledBy" = '{Author}',
                    "CancelReason" = 'Migration AddRemindersOptionAndCarryOver annulée.'
                WHERE "RecordedBy" = '{Author}' AND NOT "IsCancelled";
                """);

            migrationBuilder.DropColumn(
                name: "RemindersIncluded",
                table: "ClinicSubscriptions");

            migrationBuilder.DropColumn(
                name: "RemindersIncludedChangedAtUtc",
                table: "ClinicSubscriptions");

            migrationBuilder.DropColumn(
                name: "RemindersIncludedChangedBy",
                table: "ClinicSubscriptions");

            migrationBuilder.DropColumn(
                name: "CarriedInMessages",
                table: "ClinicMessagingMonths");
        }
    }
}
