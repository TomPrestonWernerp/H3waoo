param([switch]$ServicesOnly,[switch]$ModelsOnly,[switch]$DockerBridge,[switch]$NoBrowser)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
. 'D:\MinMaxH3\scripts\Set-DDriveEnvironment.ps1'
foreach($taskLine in (Get-Content -LiteralPath (Join-Path $taskRoot '.env'))) {
  if($taskLine -match '^([A-Z_0-9]+)=(.*)$') {[Environment]::SetEnvironmentVariable($Matches[1],$Matches[2].Trim('"'),'Process')}
}
function Start-LocalService([string]$Name,[string]$File,[string[]]$Arguments,[int]$Port) {
  $taskListener=Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue | Select-Object -First 1
  if($taskListener) {
    $taskOwner=Get-CimInstance Win32_Process -Filter "ProcessId=$($taskListener.OwningProcess)"
    $taskPythonService=$Name -in @('runtime','bridge') -and $taskOwner.CommandLine -like ('*'+$Arguments[0].Trim('"')+'*')
    if($taskOwner.ExecutablePath -ne $File -and $Name -ne 'web' -and -not $taskPythonService) { throw "Port $Port is occupied by a different application." }
    Write-Output "$Name already listens on $Port"
    return
  }
  $taskProcess=Start-Process -FilePath $File -ArgumentList $Arguments -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRoot "runtime\logs\$Name.log") -RedirectStandardError (Join-Path $taskRoot "runtime\logs\$Name-errors.log") -PassThru
  $taskProcess.Id | Set-Content -LiteralPath (Join-Path $taskRoot "runtime\$Name.pid")
  for($taskAttempt=0;$taskAttempt -lt 90;$taskAttempt++) {
    if($taskProcess.HasExited){throw "$Name exited; see runtime/logs/$Name-errors.log"}
    if(Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue){Write-Output "$Name started on $Port";return}
    Start-Sleep -Seconds 1
  }
  throw "$Name startup timed out"
}
if(-not $ModelsOnly){
  Start-LocalService 'mysql' (Join-Path $taskRoot 'runtime\services\mariadb-11.4.13-winx64\bin\mysqld.exe') @('--defaults-file="'+(Join-Path $taskRoot 'runtime\mysql.ini')+'"') 13306
  Start-LocalService 'redis' (Join-Path $taskRoot 'runtime\services\redis\redis-server.exe') @('"'+(Join-Path $taskRoot 'runtime\redis.conf')+'"') 16379
}
if($ServicesOnly){exit 0}
& 'D:\MinMaxH3\scripts\Start-H3.ps1' -NoBrowser
Start-LocalService 'runtime' (Join-Path $taskRoot 'runtime\python\Scripts\python.exe') @('"'+(Join-Path $taskRoot 'runtime\local_runtime.py')+'"') 8190
if($DockerBridge){Start-LocalService 'bridge' (Join-Path $taskRoot 'runtime\python\Scripts\python.exe') @('"'+(Join-Path $taskRoot 'runtime\docker_bridge.py')+'"') 18188}
if($ModelsOnly){exit 0}
$taskNode=(Get-Command node.exe).Source
Start-LocalService 'web' $taskNode @('node_modules/next/dist/bin/next','start','-H','127.0.0.1','-p','13000') 13000
$taskWorkerPid=Join-Path $taskRoot 'runtime\worker.pid'
$taskWorkerRunning=$false
if(Test-Path -LiteralPath $taskWorkerPid) {
  $taskWorker=Get-CimInstance Win32_Process -Filter "ProcessId=$([int](Get-Content $taskWorkerPid))"
  $taskWorkerRunning=$taskWorker -and $taskWorker.ExecutablePath -eq $taskNode -and $taskWorker.CommandLine -like '*src/lib/workers/index.ts*'
}
if(-not $taskWorkerRunning){
  $taskWorker=Start-Process -FilePath $taskNode -ArgumentList @('--import','tsx','--env-file=.env','src/lib/workers/index.ts') -WorkingDirectory $taskRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $taskRoot 'runtime\logs\worker.log') -RedirectStandardError (Join-Path $taskRoot 'runtime\logs\worker-errors.log') -PassThru
  $taskWorker.Id|Set-Content -LiteralPath $taskWorkerPid
}
if(-not $NoBrowser){Start-Process 'http://127.0.0.1:13000'}
Write-Output 'Local studio: http://127.0.0.1:13000'
