@echo off
REM ============================================================
REM  Portal2u → MyWork Portal Migration Runner
REM
REM  Usage:
REM    run-migrate.bat              (dry run — no writes)
REM    run-migrate.bat --live       (actually migrate)
REM    run-migrate.bat --live --strict  (abort on first error)
REM ============================================================

setlocal

set SOURCE_URL=postgresql://devops:devops123@localhost:5432/portal2u_source

echo ============================================
echo  Portal2u Migration
echo ============================================
echo.

REM Check source DB is reachable
echo Checking source database...
psql %SOURCE_URL% -c "SELECT count(*) FROM users;" >nul 2>&1
if errorlevel 1 (
    echo.
    echo ERROR: Cannot connect to source database.
    echo.
    echo Make sure portal2u_source exists and is loaded:
    echo   createdb portal2u_source
    echo   psql portal2u_source ^< portal2u_pg.sql
    echo.
    echo Or set SOURCE_URL to your connection string.
    pause
    exit /b 1
)

echo Source database OK.
echo.

REM Count source rows for reference
echo Source row counts:
psql %SOURCE_URL% -t -c "SELECT '  users: ' || count(*) FROM users;"
psql %SOURCE_URL% -t -c "SELECT '  employees: ' || count(*) FROM employees;"
psql %SOURCE_URL% -t -c "SELECT '  projects: ' || count(*) FROM projects WHERE company_id = 6;"
psql %SOURCE_URL% -t -c "SELECT '  timesheets: ' || count(*) FROM timesheets;"
echo.

REM Run the migration
echo Running migration...
echo.

set SOURCE_DATABASE_URL=%SOURCE_URL%

if "%1"=="--live" (
    if "%2"=="--strict" (
        npx tsx scripts/migrate-portal2u.ts --strict
    ) else (
        npx tsx scripts/migrate-portal2u.ts
    )
) else (
    echo [DRY RUN] No data will be written. Use --live to actually migrate.
    echo.
    npx tsx scripts/migrate-portal2u.ts --dry-run
)

echo.
echo ============================================
echo  Done
echo ============================================
pause
