<#
.SYNOPSIS
  VIARA Desktop & Media Export — Windows Authenticode Release-Signing Workflow.
.DESCRIPTION
  Signs all Windows release binaries with RFC 3161 SHA-256 timestamping:
    1. VIARA Desktop Workstation.exe (inside unpacked app before NSIS packaging, if provided)
    2. ViaraDiscBurner.exe (Windows IMAPI 2.0 helper)
    3. VIARA_Portable_Viewer.exe (Offline Portable Viewer launcher)
    4. VIARA-Desktop-Workstation-v<ver>-Setup-x64.exe (Final NSIS installer)
  NEVER fabricates signatures. Fails closed unless an authorized EV/OV Authenticode
  certificate (.pfx / hardware token / Azure Trusted Signing) is explicitly provided.
#>
param(
  [Parameter(Mandatory = $true)]
  [string[]]$Files,
  [string]$CertificateThumbprint = $env:VIARA_CODESIGN_THUMBPRINT,
  [string]$PfxPath = $env:VIARA_CODESIGN_PFX_PATH,
  [string]$PfxPassword = $env:VIARA_CODESIGN_PFX_PASSWORD,
  [string]$TimestampUrl = 'http://timestamp.digicert.com',
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'

$signtool = Get-Command signtool.exe -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $signtool) {
  $kitPath = Get-ChildItem 'C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe' -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
  $signtool = $kitPath
}

if ($DryRun) {
  Write-Host "[DRY-RUN] Signing status remains UNSIGNED_ENGINEERING_PROTOTYPE."
  Write-Host "[DRY-RUN] signtool.exe: $(if ($signtool) { $signtool } else { 'NOT_INSTALLED' })"
  foreach ($f in $Files) {
    $exists = Test-Path $f
    Write-Host "[DRY-RUN] Target: $f (exists=$exists)"
  }
  exit 0
}

if (-not $signtool) {
  throw 'signtool.exe not found (install Windows 10/11 SDK). Release MUST remain UNSIGNED_ENGINEERING_PROTOTYPE.'
}
if (-not $CertificateThumbprint -and -not $PfxPath) {
  throw 'No authorized Authenticode certificate configured (set VIARA_CODESIGN_THUMBPRINT or VIARA_CODESIGN_PFX_PATH). Release MUST remain UNSIGNED_ENGINEERING_PROTOTYPE.'
}

foreach ($file in $Files) {
  if (-not (Test-Path $file)) { throw "Target binary not found: $file" }
  $signArgs = @('sign', '/fd', 'SHA256', '/tr', $TimestampUrl, '/td', 'SHA256', '/v')
  if ($CertificateThumbprint) {
    $signArgs += @('/sha1', $CertificateThumbprint)
  } else {
    $signArgs += @('/f', $PfxPath)
    if ($PfxPassword) { $signArgs += @('/p', $PfxPassword) }
  }
  $signArgs += $file
  & $signtool @signArgs
  if ($LASTEXITCODE -ne 0) { throw "Authenticode signing failed for $file" }
  & $signtool verify /pa /v $file
  if ($LASTEXITCODE -ne 0) { throw "Authenticode verification failed for $file" }
}

Write-Host "SIGNED_AND_VERIFIED: $($Files.Count) binary(ies)."
