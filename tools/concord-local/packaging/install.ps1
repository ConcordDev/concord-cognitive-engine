# Install Concord Local from an extracted bundle (Windows).
# Installs to %LOCALAPPDATA%\ConcordLocal. Config/state lives in
# %USERPROFILE%\.concord-local and is created by the daemon, not here.
# PATH is only modified with -AddToPath (user PATH, reversible).
param([switch]$AddToPath)
$ErrorActionPreference = 'Stop'
$Src = Split-Path $PSScriptRoot -Parent
$Dest = if ($env:CONCORD_LOCAL_INSTALL_DIR) { $env:CONCORD_LOCAL_INSTALL_DIR }
        else { Join-Path $env:LOCALAPPDATA 'ConcordLocal' }

$Node = Get-Command node -ErrorAction SilentlyContinue
if (-not $Node) {
  Write-Error 'Node.js >= 20 is required and was not found on PATH. Install it from https://nodejs.org then re-run.'
}
$Major = [int](node -p "process.versions.node.split('.')[0]")
if ($Major -lt 20) { Write-Error "Node >= 20 required, found $(node --version)." }

New-Item -ItemType Directory -Force $Dest | Out-Null
foreach ($Item in 'bin','lib','docs','packaging','README.md','package.json','concord-local.cmd') {
  $From = Join-Path $Src $Item
  if (Test-Path $From) { Copy-Item $From $Dest -Recurse -Force }
}
Write-Host "installed: $Dest\concord-local.cmd"
if ($AddToPath) {
  $UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
  if ($UserPath -notlike "*$Dest*") {
    [Environment]::SetEnvironmentVariable('Path', "$UserPath;$Dest", 'User')
    Write-Host 'added to your user PATH (open a new terminal to use it)'
  }
} else {
  Write-Host "note: re-run with -AddToPath to put concord-local on your PATH, or call $Dest\concord-local.cmd directly."
}
Write-Host 'next: in Concord, Settings -> Devices -> pair, then:'
Write-Host '  concord-local pair <code> --server https://your-concord.example'
Write-Host '  concord-local grant add C:\Users\you\my-project'
Write-Host '  concord-local run'
