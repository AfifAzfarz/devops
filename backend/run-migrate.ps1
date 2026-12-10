# ============================================================
#  Portal2u → MyWork Portal Migration Runner
#
#  Usage:
#    .\run-migrate.ps1                (dry run — no writes)
#    .\run-migrate.ps1 -Live          (actually migrate)
#    .\run-migrate.ps1 -Live -Strict  (abort on first error)
# ============================================================

param(
    [switch]$Live,
    [switch]$Strict
)

$SourceUrl = "postgresql://devops:devops123@localhost:5432/portal2u_source"

Write-Host "============================================" -ForegroundColor Cyan
Write-Host " Portal2u Migration" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
Write-Host ""

# Check source DB
Write-Host "Checking source database..." -ForegroundColor Yellow
try {
    $null = psql $SourceUrl -c "SELECT 1;" 2>&1
    Write-Host "Source database OK." -ForegroundColor Green
} catch {
    Write-Host "ERROR: Cannot connect to source database." -ForegroundColor Red
    Write-Host ""
    Write-Host "Make sure portal2u_source exists and is loaded:"
    Write-Host "  createdb portal2u_source"
    Write-Host "  psql portal2u_source < portal2u_pg.sql"
    exit 1
}

Write-Host ""
Write-Host "Source row counts:" -ForegroundColor Yellow
psql $SourceUrl -t -c "SELECT '  users: ' || count(*) FROM users;"
psql $SourceUrl -t -c "SELECT '  employees: ' || count(*) FROM employees;"
psql $SourceUrl -t -c "SELECT '  projects: ' || count(*) FROM projects WHERE company_id = 6;"
psql $SourceUrl -t -c "SELECT '  timesheets: ' || count(*) FROM timesheets;"
Write-Host ""

# Run migration
$env:SOURCE_DATABASE_URL = $SourceUrl

if ($Live) {
    Write-Host "Running migration (LIVE)..." -ForegroundColor Red
    if ($Strict) {
        npx tsx scripts/migrate-portal2u.ts --strict
    } else {
        npx tsx scripts/migrate-portal2u.ts
    }
} else {
    Write-Host "[DRY RUN] No data will be written. Use -Live to actually migrate." -ForegroundColor Yellow
    Write-Host ""
    npx tsx scripts/migrate-portal2u.ts --dry-run
}

Write-Host ""
Write-Host "============================================" -ForegroundColor Cyan
Write-Host " Done" -ForegroundColor Cyan
Write-Host "============================================" -ForegroundColor Cyan
