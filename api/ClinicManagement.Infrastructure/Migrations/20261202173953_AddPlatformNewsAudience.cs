using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ClinicManagement.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPlatformNewsAudience : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "AudienceClinicId",
                table: "PlatformNewsBroadcasts",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "Topic",
                table: "PlatformNewsBroadcasts",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateIndex(
                name: "IX_PlatformNewsBroadcasts_AudienceClinicId_Topic_CreatedAtUtc",
                table: "PlatformNewsBroadcasts",
                columns: new[] { "AudienceClinicId", "Topic", "CreatedAtUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_PlatformNewsBroadcasts_AudienceClinicId_Topic_CreatedAtUtc",
                table: "PlatformNewsBroadcasts");

            migrationBuilder.DropColumn(
                name: "AudienceClinicId",
                table: "PlatformNewsBroadcasts");

            migrationBuilder.DropColumn(
                name: "Topic",
                table: "PlatformNewsBroadcasts");
        }
    }
}
