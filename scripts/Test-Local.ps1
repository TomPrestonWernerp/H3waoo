$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
. 'D:\MinMaxH3\scripts\Set-DDriveEnvironment.ps1'
$taskSettings=@{}
foreach($taskLine in (Get-Content -LiteralPath (Join-Path $taskRoot '.env'))){if($taskLine -match '^([A-Z_0-9]+)=(.*)$'){$taskSettings[$Matches[1]]=$Matches[2].Trim('"')}}
$taskTestUrl=$taskSettings.DATABASE_URL.Replace('/waoowaoo_local','/waoowaoo_test')
if(-not $taskTestUrl.EndsWith('/waoowaoo_test')){throw 'Refusing to use a production database for tests.'}
@"
DATABASE_URL="$taskTestUrl"
REDIS_HOST=127.0.0.1
REDIS_PORT=16380
REDIS_PASSWORD="$($taskSettings.REDIS_PASSWORD)"
SYSTEM_TEST_NATIVE=1
"@ | Set-Content -LiteralPath (Join-Path $taskRoot '.env.test.local') -Encoding ASCII
New-Item -ItemType Directory -Force -Path (Join-Path $taskRoot 'data\redis-test')|Out-Null
@"
bind 127.0.0.1
port 16380
requirepass $($taskSettings.REDIS_PASSWORD)
dir $($taskRoot.Replace('\','/'))/data/redis-test
save ""
appendonly no
"@ | Set-Content -LiteralPath (Join-Path $taskRoot 'runtime\redis-test.conf') -Encoding ASCII
if(-not (Get-NetTCPConnection -State Listen -LocalPort 16380 -ErrorAction SilentlyContinue)){
  $taskRedis=Start-Process -FilePath (Join-Path $taskRoot 'runtime\services\redis\redis-server.exe') -ArgumentList @('"'+(Join-Path $taskRoot 'runtime\redis-test.conf')+'"') -WindowStyle Hidden -WorkingDirectory $taskRoot -RedirectStandardOutput (Join-Path $taskRoot 'runtime\logs\redis-test.log') -RedirectStandardError (Join-Path $taskRoot 'runtime\logs\redis-test-errors.log') -PassThru
  $taskRedis.Id|Set-Content -LiteralPath (Join-Path $taskRoot 'runtime\redis-test.pid')
}
$ErrorActionPreference='Continue'
npm.cmd run test:regression *> (Join-Path $taskRoot 'runtime\logs\regression.log')
$taskExit=$LASTEXITCODE
$ErrorActionPreference='Stop'
if($taskExit -ne 0){Get-Content (Join-Path $taskRoot 'runtime\logs\regression.log') -Tail 60;exit $taskExit}
Get-Content (Join-Path $taskRoot 'runtime\logs\regression.log') -Tail 15
