param([switch]$SkipModels)
$ErrorActionPreference='Stop'
$taskProject=Split-Path -Parent $PSScriptRoot
$taskH3='D:\MinMaxH3'
. (Join-Path $taskH3 'scripts\Set-DDriveEnvironment.ps1')
$taskNodeRoot=Join-Path $taskH3 'ComfyUI_windows_portable\ComfyUI\custom_nodes'
$taskPackages=@(
  @{Name='comfyui-SelfLift';Url='https://github.com/facok/comfyui-SelfLift.git';Revision='835c3cf7919410f71f414688f049c6ca497789d0'},
  @{Name='ComfyUI-MiniMaxH3_LatentUpscaler';Url='https://github.com/TripleHeadedMonkey/ComfyUI-MiniMaxH3_LatentUpscaler.git';Revision='2e568dfe3e4f5e81da178bc845e05dcfbb64d55b'}
)
foreach($taskPackage in $taskPackages){
  $taskDestination=Join-Path $taskNodeRoot $taskPackage.Name
  if(Test-Path -LiteralPath $taskDestination){
    $taskRevision=git -C $taskDestination rev-parse HEAD
    if($LASTEXITCODE -ne 0 -or $taskRevision -ne $taskPackage.Revision){throw "Existing node version differs: $taskDestination. Inspect it before changing it."}
  }else{
    git clone --no-checkout $taskPackage.Url $taskDestination
    if($LASTEXITCODE -ne 0){throw 'Node download failed'}
    git -C $taskDestination checkout --detach $taskPackage.Revision
    if($LASTEXITCODE -ne 0){throw 'Pinned node revision is unavailable'}
  }
}
$taskOwnNode=Join-Path $taskNodeRoot 'waoo_h3_tools'
$taskOwnSource=Join-Path $taskProject 'runtime\comfy_nodes\waoo_h3_tools'
if(-not (Test-Path -LiteralPath $taskOwnNode)){New-Item -ItemType Junction -Path $taskOwnNode -Target $taskOwnSource|Out-Null}
elseif((Get-Item -LiteralPath $taskOwnNode).Target -ne $taskOwnSource){throw 'Existing waoowaoo custom node points to a different source'}
& (Join-Path $taskH3 'ComfyUI_windows_portable\python_embeded\python.exe') -m pip install -r (Join-Path $taskOwnSource 'requirements.txt') --disable-pip-version-check
if($LASTEXITCODE -ne 0){throw 'ComfyUI speech-check audio dependency installation failed'}
$taskPaths=Join-Path $taskH3 'ComfyUI_windows_portable\ComfyUI\extra_model_paths.yaml'
$taskYaml=Get-Content -LiteralPath $taskPaths -Raw
if($taskYaml -notmatch 'latent_upscale_models:'){
  if($taskYaml.Trim() -notmatch 'loras: loras$'){throw 'Inspect extra_model_paths.yaml and add the D-drive latent_upscale_models directory'}
  Add-Content -LiteralPath $taskPaths -Value '  latent_upscale_models: latent_upscale_models'
}
& (Join-Path $taskProject 'runtime\python\Scripts\python.exe') -m pip install 'faster-whisper==1.2.1' --disable-pip-version-check
if($LASTEXITCODE -ne 0){throw 'Speech inspector installation failed'}
if(-not $SkipModels){
  foreach($taskManifest in @('h3-upscale-manifest.json','local-asr-manifest.json')){
    $env:LOCAL_MODEL_MANIFEST=Join-Path $PSScriptRoot ('model-manifests\'+$taskManifest)
    $env:LOCAL_MODEL_DOWNLOAD_STATUS=Join-Path $taskProject ('runtime\logs\'+$taskManifest+'.status.json')
    & node.exe (Join-Path $PSScriptRoot 'download-local-models.mjs')
    if($LASTEXITCODE -ne 0){throw 'Model SHA-256 validation or download failed'}
  }
}
Write-Output 'Installed pinned H3 enhancement nodes and speech inspection. Restart ComfyUI and the local runtime only after active tasks finish.'
