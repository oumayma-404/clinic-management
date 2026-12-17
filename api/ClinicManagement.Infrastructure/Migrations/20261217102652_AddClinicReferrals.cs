using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicManagement.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddClinicReferrals : Migration
    {
        /// <summary>Gives every cabinet without one a referral code. Idempotent: NULL rows only.</summary>
        public const string BackfillReferralCodesSql = """
            DO $$
            DECLARE
                alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
                cabinet record;
                candidate text;
                draw bytea;
                i int;
            BEGIN
                FOR cabinet IN SELECT "Id" FROM "Clinics" WHERE "ReferralCode" IS NULL LOOP
                    LOOP
                        draw := uuid_send(gen_random_uuid());
                        candidate := '';
                        FOR i IN 0..5 LOOP
                            candidate := candidate || substr(alphabet, (get_byte(draw, i) & 31) + 1, 1);
                        END LOOP;
                        EXIT WHEN NOT EXISTS (SELECT 1 FROM "Clinics" WHERE "ReferralCode" = candidate);
                    END LOOP;
                    UPDATE "Clinics" SET "ReferralCode" = candidate WHERE "Id" = cabinet."Id";
                END LOOP;
            END $$;
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<decimal>(
                name: "ListAmount",
                table: "SubscriptionPeriods",
                type: "numeric(18,3)",
                precision: 18,
                scale: 3,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ReferralCode",
                table: "ClinicSignups",
                type: "character varying(8)",
                maxLength: 8,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "ReferralCode",
                table: "Clinics",
                type: "character varying(8)",
                maxLength: 8,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "Referrals",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    ClinicId = table.Column<Guid>(type: "uuid", nullable: false),
                    ReferredClinicId = table.Column<Guid>(type: "uuid", nullable: false),
                    CodeUsed = table.Column<string>(type: "character varying(8)", maxLength: 8, nullable: false),
                    RewardPercent = table.Column<int>(type: "integer", nullable: false),
                    Source = table.Column<int>(type: "integer", nullable: false),
                    CreatedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    RewardPeriodId = table.Column<Guid>(type: "uuid", nullable: true),
                    RewardAppliedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    RewardNoticedAtUtc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Referrals", x => x.Id);
                    table.CheckConstraint("CK_Referrals_NotSelf", "\"ClinicId\" <> \"ReferredClinicId\"");
                    table.ForeignKey(
                        name: "FK_Referrals_Clinics_ClinicId",
                        column: x => x.ClinicId,
                        principalTable: "Clinics",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_Referrals_Clinics_ReferredClinicId",
                        column: x => x.ReferredClinicId,
                        principalTable: "Clinics",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Clinics_ReferralCode",
                table: "Clinics",
                column: "ReferralCode",
                unique: true,
                filter: "\"ReferralCode\" IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_Referrals_ClinicId",
                table: "Referrals",
                column: "ClinicId");

            migrationBuilder.CreateIndex(
                name: "IX_Referrals_ReferredClinicId",
                table: "Referrals",
                column: "ReferredClinicId",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_Referrals_RewardPeriodId",
                table: "Referrals",
                column: "RewardPeriodId");

            // ── Backfill, below every DDL statement. Every existing cabinet gets its referral code here, the way a new
            // one gets it at provisioning (ReferralCodeMinter). gen_random_uuid() is strong randomness on PostgreSQL ≥ 13;
            // its first six bytes are fully random (the version bits sit in byte 6), and `& 31` over a 32-symbol alphabet
            // has no bias. Touches NULLs only, so re-running it is safe — and it is the remedy `verify-schema`'s
            // `every-clinic-has-a-referral-code` points at. The alphabet is ReferralCodeFormat.Alphabet's.
            migrationBuilder.Sql(BackfillReferralCodesSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "Referrals");

            migrationBuilder.DropIndex(
                name: "IX_Clinics_ReferralCode",
                table: "Clinics");

            migrationBuilder.DropColumn(
                name: "ListAmount",
                table: "SubscriptionPeriods");

            migrationBuilder.DropColumn(
                name: "ReferralCode",
                table: "ClinicSignups");

            migrationBuilder.DropColumn(
                name: "ReferralCode",
                table: "Clinics");
        }
    }
}
