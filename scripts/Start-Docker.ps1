param([switch]$NoBrowser)
$ErrorActionPreference='Stop'
$taskRoot=Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $taskRoot
. 'D:\MinMaxH3\scripts\Set-DDriveEnvironment.ps1'
$taskSettingsPath=Join-Path $env:APPDATA 'Docker\settings.json'
if(-not (Get-Process 'Docker Desktop' -ErrorAction SilentlyContinue)) {
  if(Test-Path -LiteralPath $taskSettingsPath){
    $taskDockerSettings=Get-Content -LiteralPath $taskSettingsPath -Raw|ConvertFrom-Json
    if($taskDockerSettings.dataFolder -notlike 'D:\*'){
      Copy-Item -LiteralPath $taskSettingsPath -Destination (Join-Path $taskRoot 'runtime\downloads\docker-settings-before-local.json')
      $taskDockerSettings.dataFolder='D:\Docker\data'
      $taskDockerSettings|ConvertTo-Json -Depth 100|Set-Content -LiteralPath $taskSettingsPath -Encoding UTF8
    }
  }
  Start-Process -FilePath 'C:\Program Files\Docker\Docker\Docker Desktop.exe' -WindowStyle Hidden
}
& (Join-Path $PSScriptRoot 'Start-Local.ps1') -ModelsOnly -DockerBridge -NoBrowser
Write-Output 'Waiting for Docker Desktop. Docker storage must remain on D:.'
$taskReady=$false
for($taskAttempt=0;$taskAttempt -lt 90;$taskAttempt++){
  $ErrorActionPreference='Continue'
  docker.exe info --format '{{.DockerRootDir}}' 1> (Join-Path $taskRoot 'runtime\logs\docker-info.log') 2> (Join-Path $taskRoot 'runtime\logs\docker-info-errors.log')
  $taskDockerExit=$LASTEXITCODE
  $ErrorActionPreference='Stop'
  if($taskDockerExit -eq 0){$taskReady=$true;break}
  Start-Sleep -Seconds 2
}
if(-not $taskReady){throw 'Docker Desktop did not become ready. See runtime/logs/docker-info-errors.log.'}
docker.exe compose -f docker-compose.local.yml up -d --build
if($LASTEXITCODE -ne 0){throw 'Docker Compose failed; see the preceding build/start error.'}
Write-Output 'Local studio: http://127.0.0.1:13000'
if(-not $NoBrowser){Start-Process 'http://127.0.0.1:13000'}
