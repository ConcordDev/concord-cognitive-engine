# Uninstall Concord Local (Windows). Removes the program; state
# (%USERPROFILE%\.concord-local incl. the DPAPI key blob) is kept unless
# -Purge is given.
param([switch]$Purge)
$ErrorActionPreference = 'Stop'
$Dest = if ($env:CONCORD_LOCAL_INSTALL_DIR) { $env:CONCORD_LOCAL_INSTALL_DIR }
        else { Join-Path $env:LOCALAPPDATA 'ConcordLocal' }
if (Test-Path $Dest) { Remove-Item $Dest -Recurse -Force }
Write-Host "removed program: $Dest"
$UserPath = [Environment]::GetEnvironmentVariable('Path', 'User')
if ($UserPath -like "*$Dest*") {
  $Clean = ($UserPath -split ';' | Where-Object { $_ -and $_ -ne $Dest }) -join ';'
  [Environment]::SetEnvironmentVariable('Path', $Clean, 'User')
  Write-Host 'removed from your user PATH'
}
$State = if ($env:CONCORD_LOCAL_HOME) { $env:CONCORD_LOCAL_HOME }
         else { Join-Path $env:USERPROFILE '.concord-local' }
if ($Purge) {
  if (Test-Path $State) { Remove-Item $State -Recurse -Force }
  Write-Host "purged state: $State (device key + grants gone; re-pair to use again)"
} else {
  Write-Host "kept state: $State (use -Purge to remove key + grants too)"
}
