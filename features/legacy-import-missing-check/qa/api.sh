#!/usr/bin/env bash
# The isolated QA API: the worktree's Debug build on :5096, a throwaway DB and bucket, its own key ring.
# Usage: bash api.sh <scratchDir> [extra dotnet args, e.g. a console verb]
SCRATCH="$1"; shift
cd "$(dirname "$0")/../../../api/ClinicManagement.API" || exit 1
export ASPNETCORE_ENVIRONMENT=Development
export ConnectionStrings__DefaultConnection="Host=localhost;Port=5432;Database=clinic_lmc_qa;Username=clinic_user;Password=clinic_password"
export Hosting__Urls=http://localhost:5096 Console__Port=0 FrontendUrl=http://localhost:3096
export DataProtection__KeyRingPath="$SCRATCH/lmc/keys" MinIO__BucketName=lmc-qa-throwaway Diagnostics__SlowRequestMs=2000
# Seeding 1 000 patients is ~3 000 calls; the request ceiling is not what is under test.
export RateLimiting__Api__PermitLimit=50000
if [ $# -gt 0 ]; then exec dotnet bin/Debug/net8.0/ClinicManagement.API.dll "$@"; fi
exec dotnet run --no-build --no-launch-profile
