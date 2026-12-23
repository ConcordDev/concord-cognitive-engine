# Build a Concord Local release bundle (Windows).
# Zero-dependency Node ESM: bundle = source tree + .cmd launcher, requires
# Node >= 20 on the target. Output dist\concord-local-<version>-win32.zip
# plus a .sha256 sidecar for the signed update manifest. Unsigned until
# packaging\sign-windows.ps1 runs with real credentials (docs/SIGNING.md).
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
$Version = (Get-Content package.json -Raw | ConvertFrom-Json).version
$Name = "concord-local-$Version-win32"
$Stage = Join-Path 'dist' $Name
if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
New-Item -ItemType Directory -Force $Stage | Out-Null
Copy-Item bin, lib, docs, packaging, README.md, package.json $Stage -Recurse
@'
@echo off
node "%~dp0bin\concord-local.mjs" %*
'@ | Set-Content (Join-Path $Stage 'concord-local.cmd') -Encoding ASCII
$Zip = Join-Path 'dist' "$Name.zip"
if (Test-Path $Zip) { Remove-Item $Zip -Force }
Compress-Archive -Path $Stage -DestinationPath $Zip
$Hash = (Get-FileHash $Zip -Algorithm SHA256).Hash.ToLower()
"$Hash  $Name.zip" | Set-Content "$Zip.sha256" -Encoding ASCII
Write-Host "built $Zip"
Write-Host "$Hash  $Name.zip"
Write-Host 'unsigned build - sign per docs/SIGNING.md before publishing'
