$ErrorActionPreference = 'Stop'
$taskRoot = Split-Path -Parent $PSScriptRoot
. 'D:\MinMaxH3\scripts\Set-DDriveEnvironment.ps1'
function New-LocalSecret { $taskBytes=New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($taskBytes); return [Convert]::ToBase64String($taskBytes).Replace('+','a').Replace('/','b').TrimEnd('=') }
$taskEnvPath = Join-Path $taskRoot '.env'
if (Test-Path -LiteralPath $taskEnvPath) { throw '.env already exists; preserve it and configure LOCAL_* settings manually.' }
$taskDbPassword = New-LocalSecret
$taskRedisPassword = New-LocalSecret
$taskBrowser = @('C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe','C:\Program Files\Google\Chrome\Application\chrome.exe') | Where-Object {Test-Path -LiteralPath $_} | Select-Object -First 1
if (-not $taskBrowser) { throw 'An installed Chrome or Edge browser is required.' }
$taskEnvContent = @"
DATABASE_URL="mysql://root:${taskDbPassword}@127.0.0.1:13306/waoowaoo_local"
LOCAL_DB_PASSWORD="$taskDbPassword"
STORAGE_TYPE=local
UPLOAD_DIR=./data/uploads
NEXTAUTH_URL=http://127.0.0.1:13000
NEXTAUTH_SECRET="$(New-LocalSecret)"
API_ENCRYPTION_KEY="$(New-LocalSecret)"
CRON_SECRET="$(New-LocalSecret)"
INTERNAL_TASK_TOKEN="$(New-LocalSecret)"
LOCAL_RUNTIME_TOKEN="$(New-LocalSecret)"
REDIS_HOST=127.0.0.1
REDIS_PORT=16379
REDIS_PASSWORD="$taskRedisPassword"
BILLING_MODE=OFF
QUEUE_CONCURRENCY_TEXT=1
QUEUE_CONCURRENCY_IMAGE=1
QUEUE_CONCURRENCY_VIDEO=1
QUEUE_CONCURRENCY_VOICE=1
VIDEO_JOB_TIMEOUT_MS=2700000
WORKER_EXTERNAL_TIMEOUT_MS=2700000
WATCHDOG_INTERVAL_MS=30000
TASK_HEARTBEAT_TIMEOUT_MS=90000
LOCAL_PRODUCTION_ROOT=D:/Mwaoo/waoowaoo/data/local-production
LOCAL_MODELS_ROOT=D:/Mwaoo/waoowaoo/runtime/models
LOCAL_COMFY_URL=http://127.0.0.1:8188
LOCAL_RUNTIME_URL=http://127.0.0.1:8190
LOCAL_COMFY_INPUT=D:/MinMaxH3/reference
LOCAL_H3_TEMPLATE=D:/MinMaxH3/validation/high_quality_api.json
LOCAL_BROWSER_PATH="$($taskBrowser.Replace('\','/'))"
LOG_LEVEL=INFO
LOG_UNIFIED_ENABLED=true
LLM_STREAM_EPHEMERAL_ENABLED=true
"@
[IO.File]::WriteAllText($taskEnvPath,$taskEnvContent,[Text.UTF8Encoding]::new($false))
$taskData = Join-Path $taskRoot 'data\mysql'
if (Test-Path -LiteralPath (Join-Path $taskData 'mysql')) { throw 'Existing database detected; initialization was not attempted.' }
New-Item -ItemType Directory -Force -Path (Join-Path $taskRoot 'data\redis'),(Join-Path $taskRoot 'runtime\logs') | Out-Null
& (Join-Path $taskRoot 'runtime\services\mariadb-11.4.13-winx64\bin\mariadb-install-db.exe') ('--datadir='+$taskData) ('--password='+$taskDbPassword) '--port=13306' | Out-File (Join-Path $taskRoot 'runtime\logs\database-initialization.log')
if ($LASTEXITCODE -ne 0) { throw 'Database initialization failed; see runtime/logs/database-initialization.log' }
@"
[mysqld]
datadir=$($taskData.Replace('\','/'))
port=13306
bind-address=127.0.0.1
character-set-server=utf8mb4
collation-server=utf8mb4_unicode_ci
innodb-buffer-pool-size=128M
max-connections=40
tmpdir=$($env:TEMP.Replace('\','/'))
log-error=$($taskRoot.Replace('\','/'))/runtime/logs/mysql.log
"@ | Set-Content -LiteralPath (Join-Path $taskRoot 'runtime\mysql.ini') -Encoding ASCII
@"
bind 127.0.0.1
port 16379
requirepass $taskRedisPassword
dir $($taskRoot.Replace('\','/'))/data/redis
appendonly yes
save 60 1
logfile $($taskRoot.Replace('\','/'))/runtime/logs/redis.log
"@ | Set-Content -LiteralPath (Join-Path $taskRoot 'runtime\redis.conf') -Encoding ASCII
Write-Output 'Local environment and D-drive database initialized. Secrets are stored only in .env and runtime/redis.conf.'
