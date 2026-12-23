# Authenticode-sign Windows artifacts. ENV-GATED: without a real code-signing
# certificate this exits with instructions and signs NOTHING. No fake signing.
#
# Required env (one of):
#   WINDOWS_CERT_THUMBPRINT   cert already in the CurrentUser/My store, or
#   WINDOWS_PFX_PATH + WINDOWS_PFX_PASSWORD   (password via env only, never argv-logged)
# Optional: WINDOWS_TIMESTAMP_URL (default DigiCert RFC3161).
# Usage: packaging\sign-windows.ps1 -Files dist\concord-local-*.zip
# Note: .zip/.cmd/.mjs are not Authenticode-signable payloads; signtool applies
# to .exe/.msi/.dll. Until a single-binary/.msi build exists this script signs
# any signable files passed to it and refuses the rest plainly (docs/SIGNING.md).
param([Parameter(Mandatory = $true)][string[]]$Files)
$ErrorActionPreference = 'Stop'
if (-not $env:WINDOWS_CERT_THUMBPRINT -and -not $env:WINDOWS_PFX_PATH) {
  Write-Host 'NOT SIGNED: set WINDOWS_CERT_THUMBPRINT or WINDOWS_PFX_PATH (+WINDOWS_PFX_PASSWORD). See docs/SIGNING.md.'
  Write-Host 'This build remains unsigned; label it as such wherever it is published.'
  exit 3
}
$Signtool = Get-Command signtool.exe -ErrorAction SilentlyContinue
if (-not $Signtool) {
  Write-Host 'NOT SIGNED: signtool.exe not found (install the Windows SDK).'
  exit 3
}
$Timestamp = if ($env:WINDOWS_TIMESTAMP_URL) { $env:WINDOWS_TIMESTAMP_URL }
             else { 'http://timestamp.digicert.com' }
foreach ($File in $Files) {
  if ($File -notmatch '\.(exe|msi|dll)$') {
    Write-Host "skipping (not Authenticode-signable): $File"
    continue
  }
  if ($env:WINDOWS_CERT_THUMBPRINT) {
    & signtool.exe sign /fd SHA256 /tr $Timestamp /td SHA256 /sha1 $env:WINDOWS_CERT_THUMBPRINT $File
  } else {
    & signtool.exe sign /fd SHA256 /tr $Timestamp /td SHA256 /f $env:WINDOWS_PFX_PATH /p $env:WINDOWS_PFX_PASSWORD $File
  }
  if ($LASTEXITCODE -ne 0) { throw "signtool failed for $File" }
  & signtool.exe verify /pa $File
  Write-Host "signed + verified: $File"
}
Write-Host 'recompute .sha256 sidecars before publishing the update manifest'
