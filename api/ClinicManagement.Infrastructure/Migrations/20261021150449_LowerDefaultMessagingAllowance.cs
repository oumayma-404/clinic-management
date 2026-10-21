using ClinicManagement.Infrastructure.Services;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicManagement.Infrastructure.Migrations
{
    /// <summary>
    /// The default forfait goes from 200 to 100 reminders a month per cabinet (owner, 2026-10-21) — for the cabinets that
    /// already exist. New ones get it from <see cref="MessagingAllowancePolicy.DefaultMonthlyAllowance"/>.
    ///
    /// <para><b>Data only, append-only.</b> One <c>Standing</c> entry of 100 per cabinet, never an edit of an existing
    /// one: the ledger is corrected by appending, and the month rows follow it through the daily pass.</para>
    ///
    /// <para>⚠️ <b>Effective NEXT month</b>, because a lowering waits (<c>MessagingAllowancePlan</c>'s rule): the current
    /// month's snapshot stays the fold of its ledger, so <c>monthly-allowance-matches-ledger</c> stays green.</para>
    ///
    /// <para>⚠️ <b>Only a figure the system provisioned is lowered.</b> A standing figure the vendor recorded (console or
    /// <c>messaging-grant</c>) is a decision and is left alone.</para>
    /// </summary>
    public partial class LowerDefaultMessagingAllowance : Migration
    {
        private const int StandingKind = 1;

        private const string Author = "job|migration:LowerDefaultMessagingAllowance";

        /// <summary>The next Tunisian month (UTC+1 all year), as <c>AAAA-MM</c>.</summary>
        private const string NextMonthSql =
            "to_char(date_trunc('month', (NOW() AT TIME ZONE 'UTC') + INTERVAL '1 hour') + INTERVAL '1 month', 'YYYY-MM')";

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql($"""
                INSERT INTO "MessagingAllowanceEntries" (
                    "Id", "ClinicId", "Kind", "Messages", "EffectiveMonth", "Amount", "Method", "Reference",
                    "Note", "RecordedAtUtc", "RecordedBy", "IsCancelled", "CancelledAtUtc", "CancelledBy",
                    "CancelReason", "CreatedAt")
                SELECT
                    gen_random_uuid(), c."Id", {StandingKind},
                    {MessagingAllowancePolicy.DefaultMonthlyAllowance},
                    {NextMonthSql},
                    NULL, NULL, NULL,
                    'Forfait de rappels par défaut ramené à {MessagingAllowancePolicy.DefaultMonthlyAllowance} par mois.',
                    NOW(), '{Author}',
                    false, NULL, NULL, NULL, NOW()
                FROM "Clinics" c
                CROSS JOIN LATERAL (
                    SELECT e."Messages", e."RecordedBy"
                    FROM "MessagingAllowanceEntries" e
                    WHERE e."ClinicId" = c."Id"
                      AND e."Kind" = {StandingKind}
                      AND NOT e."IsCancelled"
                      AND e."EffectiveMonth" <= {NextMonthSql}
                    ORDER BY e."EffectiveMonth" DESC, e."RecordedAtUtc" DESC, e."Id" DESC
                    LIMIT 1
                ) f
                WHERE f."RecordedBy" IN ('job|migration:AddClinicMessagingAllowances', 'job|provisioning')
                  AND f."Messages" <> {MessagingAllowancePolicy.DefaultMonthlyAllowance};
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Cancelled, never deleted — the ledger's own correction; the daily pass re-folds the months it fed.
            migrationBuilder.Sql($"""
                UPDATE "MessagingAllowanceEntries"
                SET "IsCancelled" = true, "CancelledAtUtc" = NOW(), "CancelledBy" = '{Author}',
                    "CancelReason" = 'Migration LowerDefaultMessagingAllowance annulée.'
                WHERE "RecordedBy" = '{Author}' AND NOT "IsCancelled";
                """);
        }
    }
}
