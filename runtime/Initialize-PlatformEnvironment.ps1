$ErrorActionPreference = 'Stop'
$target = Join-Path $PSScriptRoot 'platform.env'
if (Test-Path -LiteralPath $target) { throw 'platform.env already exists; refusing to replace it.' }
$settings = @{}
foreach ($line in [IO.File]::ReadAllLines((Join-Path $PSScriptRoot '.env'))) {
    if ($line -match '^([A-Z0-9_]+)=(.*)$') { $settings[$Matches[1]] = $Matches[2] }
}
$password = $settings.POSTGRES_PASSWORD
$user = $settings.POSTGRES_USER
$port = $settings.POSTGRES_PORT
$lines = @(
    "PLATFORM_DATABASE_URL=postgresql+psycopg://${user}:${password}@127.0.0.1:${port}/my_tutor_os",
    "PLATFORM_TEST_DATABASE_URL=postgresql+psycopg://${user}:${password}@127.0.0.1:${port}/my_tutor_os_test",
    "TEST_DATABASE_URL=postgresql+psycopg://${user}:${password}@127.0.0.1:${port}/my_tutor_os_test",
    "PLATFORM_REDIS_URL=redis://:$($settings.REDIS_PASSWORD)@127.0.0.1:$($settings.REDIS_PORT)/0",
    "PLATFORM_S3_ENDPOINT_URL=http://127.0.0.1:$($settings.MINIO_PORT)",
    "PLATFORM_S3_ACCESS_KEY=$($settings.MINIO_ROOT_USER)",
    "PLATFORM_S3_SECRET_KEY=$($settings.MINIO_ROOT_PASSWORD)",
    'PLATFORM_S3_BUCKET=tutor-private',
    'PLATFORM_S3_REGION=us-east-1',
    'PLATFORM_SMTP_HOST=127.0.0.1',
    "PLATFORM_SMTP_PORT=$($settings.MAIL_SMTP_PORT)",
    'PLATFORM_ENVIRONMENT=local',
    # Local development only. The app default is turnstile, which needs a secret key.
    'PLATFORM_SIGNUP_CHALLENGE=off',
    "PLATFORM_DELETION_LEDGER_PATH=$(Join-Path $PSScriptRoot 'state/deletion-ledger.jsonl')",
    "PLATFORM_AGENT_STATE_ROOT=$(Join-Path $PSScriptRoot 'state/upstream')",
    "PLATFORM_BACKUP_ROOT=$(Join-Path $PSScriptRoot 'backups')",
    'PLATFORM_MAINTENANCE=false',
    "PLATFORM_STAGED_OBJECTS_PATH=$(Join-Path $PSScriptRoot 'state/staged-objects.jsonl')",
    'PLATFORM_CLAMAV_HOST=127.0.0.1',
    'PLATFORM_CLAMAV_PORT=53310'
)
[IO.File]::WriteAllLines($target, $lines)
Write-Output 'Created private runtime/platform.env without printing credentials.'
