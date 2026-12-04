using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicManagement.Infrastructure.Migrations
{
    /// <summary>
    /// « N° patient » (<c>features/patient-number</c>) — 1, 2, 3… per cabinet, never changed, never given twice.
    ///
    /// <para><b>The database gives the number</b>, in the trigger <c>trg_patients_assign_number</c>, so every insert path
    /// gets one: the form, the CSV import, an archive restore, the PC de secours. The last number given lives in
    /// <c>PatientNumberCounters</c> (one row per cabinet, not mapped in EF, so the archive, the relay and the purge never
    /// carry it) — and not on <c>Clinics</c>, whose <c>xmin</c> the settings forms round-trip: bumping it on every new
    /// patient would refuse an admin's settings save with a 409. A deleted patient's number is never given again.</para>
    ///
    /// <para><b>The uniqueness is a <c>DEFERRABLE INITIALLY IMMEDIATE</c> constraint</b>, not a plain unique index, for
    /// <c>EX_Appointments_NoDoubleBooking</c>'s reason (<c>RelayReturnPerRecord</c>): every ordinary save checks it per
    /// statement, while the relay's applies defer it, so a batch that renumbers one patient and gives the freed number to
    /// another lands whole. It keeps the index's name, which is what <c>verify-schema</c> matches the EF model on.</para>
    ///
    /// <para>Existing patients are numbered oldest first (<c>CreatedAt</c>, then <c>Id</c>), with no gap.</para>
    /// </summary>
    public partial class AddPatientNumber : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "Number",
                table: "Patients",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.Sql("""
                UPDATE "Patients" p
                SET "Number" = n.rn
                FROM (
                    SELECT "Id", ROW_NUMBER() OVER (PARTITION BY "ClinicId" ORDER BY "CreatedAt", "Id") AS rn
                    FROM "Patients"
                ) n
                WHERE p."Id" = n."Id";

                ALTER TABLE "Patients" ALTER COLUMN "Number" DROP DEFAULT;

                ALTER TABLE "Patients"
                ADD CONSTRAINT "IX_Patients_ClinicId_Number" UNIQUE ("ClinicId", "Number")
                DEFERRABLE INITIALLY IMMEDIATE;
                """);

            migrationBuilder.AddCheckConstraint(
                name: "CK_Patients_Number_Positive",
                table: "Patients",
                sql: "\"Number\" > 0");

            migrationBuilder.Sql("""
                CREATE TABLE "PatientNumberCounters" (
                    "ClinicId" uuid NOT NULL,
                    "LastNumber" integer NOT NULL,
                    CONSTRAINT "PK_PatientNumberCounters" PRIMARY KEY ("ClinicId"),
                    CONSTRAINT "FK_PatientNumberCounters_Clinics_ClinicId" FOREIGN KEY ("ClinicId")
                        REFERENCES "Clinics" ("Id") ON DELETE CASCADE
                );

                INSERT INTO "PatientNumberCounters" ("ClinicId", "LastNumber")
                SELECT "ClinicId", MAX("Number") FROM "Patients" GROUP BY "ClinicId";
                """);

            // p_count numbers above the counter, MAX("Number") and p_floor; returns the last. The counter row stays locked
            // until commit, so two blocks never overlap; p_floor covers numbers this transaction is about to write.
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION "fn_patients_reserve_numbers"(
                    p_clinic_id uuid, p_count integer, p_floor integer DEFAULT 0) RETURNS integer
                LANGUAGE plpgsql AS $$
                DECLARE
                    highest integer;
                    last_given integer;
                BEGIN
                    IF p_count IS NULL OR p_count < 1 THEN
                        RAISE EXCEPTION 'p_count must be at least 1, got %', p_count;
                    END IF;

                    SELECT COALESCE(MAX(p."Number"), 0) INTO highest FROM "Patients" p WHERE p."ClinicId" = p_clinic_id;

                    INSERT INTO "PatientNumberCounters" AS c ("ClinicId", "LastNumber")
                    VALUES (p_clinic_id, GREATEST(highest, COALESCE(p_floor, 0)) + p_count)
                    ON CONFLICT ("ClinicId") DO UPDATE
                        SET "LastNumber" = GREATEST(c."LastNumber", highest, COALESCE(p_floor, 0)) + p_count
                    RETURNING c."LastNumber" INTO last_given;
                    RETURN last_given;
                END
                $$;

                CREATE OR REPLACE FUNCTION "fn_patients_next_number"(p_clinic_id uuid) RETURNS integer
                LANGUAGE sql AS $$ SELECT "fn_patients_reserve_numbers"(p_clinic_id, 1, 0) $$;
                """);

            // No number (0 or NULL) → the next one. A number already given (archive restore, PC de secours) is kept, and the
            // counter moves past it so it is never given again.
            migrationBuilder.Sql("""
                CREATE OR REPLACE FUNCTION "fn_patients_assign_number"() RETURNS trigger
                LANGUAGE plpgsql AS $$
                BEGIN
                    IF NEW."Number" IS NULL OR NEW."Number" <= 0 THEN
                        NEW."Number" := "fn_patients_next_number"(NEW."ClinicId");
                    ELSE
                        INSERT INTO "PatientNumberCounters" AS c ("ClinicId", "LastNumber")
                        VALUES (NEW."ClinicId", NEW."Number")
                        ON CONFLICT ("ClinicId") DO UPDATE
                            SET "LastNumber" = EXCLUDED."LastNumber"
                            WHERE c."LastNumber" < EXCLUDED."LastNumber";
                    END IF;
                    RETURN NEW;
                END
                $$;

                DROP TRIGGER IF EXISTS "trg_patients_assign_number" ON "Patients";
                CREATE TRIGGER "trg_patients_assign_number"
                BEFORE INSERT ON "Patients"
                FOR EACH ROW EXECUTE FUNCTION "fn_patients_assign_number"();
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DROP TRIGGER IF EXISTS "trg_patients_assign_number" ON "Patients";
                DROP FUNCTION IF EXISTS "fn_patients_assign_number"();
                DROP FUNCTION IF EXISTS "fn_patients_next_number"(uuid);
                DROP FUNCTION IF EXISTS "fn_patients_reserve_numbers"(uuid, integer, integer);
                DROP TABLE IF EXISTS "PatientNumberCounters";
                ALTER TABLE "Patients" DROP CONSTRAINT IF EXISTS "IX_Patients_ClinicId_Number";
                """);

            migrationBuilder.DropCheckConstraint(
                name: "CK_Patients_Number_Positive",
                table: "Patients");

            migrationBuilder.DropColumn(
                name: "Number",
                table: "Patients");
        }
    }
}
