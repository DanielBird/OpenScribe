# The development certificate that signs an MSIX for this PC only (docs/reference/desktop.md, Signing for this PC).
# Used by pack-desktop.mjs (npm run desktop:pack -- --sign) and the Phase 33 spike's pack.ps1.
#
# devcert.pfx (the private key) and devcert.cer (public, the one to trust) are at the repo root, never committed. The
# PFX has a random password, not winapp's publicly known default. It is kept outside the repository, in
# ~\.describe-dev\<the PFX's SHA-256>.txt, encrypted by Windows (DPAPI) so only this user on this PC can read it, and
# is never printed.
#
# Usage: pwsh -NoProfile -ExecutionPolicy Bypass -File scripts/dev-cert.ps1 -Publisher <CN=...> [-Sign <msix>]
#   Without -Sign: only checks that devcert.pfx, if there is one, can sign for the Publisher.
#   -Sign  makes the certificate if there is none, then signs the package.
#   -Cert, -PasswordFolder  other places for the files, to try the script out.
param(
  [Parameter(Mandatory)][string]$Publisher,
  [string]$Sign,
  [string]$Cert = (Join-Path (Split-Path $PSScriptRoot) 'devcert.pfx'),
  [string]$PasswordFolder = (Join-Path $HOME '.describe-dev')
)
$ErrorActionPreference = 'Stop'
$env:WINAPP_CLI_TELEMETRY_OPTOUT = '1'
$Cer = [IO.Path]::ChangeExtension($Cert, '.cer')

function Stop-WithMessage([string]$Message) {
  [Console]::Error.WriteLine("`ndev-cert: $Message")
  exit 1
}

function Get-PasswordFile { Join-Path $PasswordFolder "$((Get-FileHash $Cert -Algorithm SHA256).Hash).txt" }

function New-DevCert {
  $bytes = [Security.Cryptography.RandomNumberGenerator]::GetBytes(32)
  $password = [Convert]::ToHexString($bytes)
  $before = @((Get-ChildItem Cert:\CurrentUser\My).Thumbprint)
  $done = $false
  try {
    winapp cert generate --publisher $Publisher --output $Cert --password $password --export-cer | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "winapp cert generate failed ($LASTEXITCODE)" }
    New-Item -ItemType Directory -Force $PasswordFolder | Out-Null
    ConvertTo-SecureString $password -AsPlainText -Force | ConvertFrom-SecureString |
      Set-Content -Encoding ascii (Get-PasswordFile)
    $done = $true
  } finally {
    # winapp also leaves the certificate in the user's Personal store, with a private key anyone running as the user
    # can export without the password. Signing uses only the file.
    Get-ChildItem Cert:\CurrentUser\My |
      Where-Object { $_.Thumbprint -notin $before -and $_.Subject -eq $Publisher } |
      ForEach-Object { Remove-Item "Cert:\CurrentUser\My\$($_.Thumbprint)" -DeleteKey }
    # Without its saved password the file is useless.
    if (-not $done) { Remove-Item $Cert, $Cer -Force -ErrorAction SilentlyContinue }
  }
  Write-Host "dev-cert: made a new certificate. Trust it once, as administrator: winapp cert install `"$Cer`""
}

function Get-DevCertPassword {
  $renew = 'Delete devcert.pfx and run again, then trust the new certificate once, as administrator: ' +
    'winapp cert install devcert.cer'
  $file = Get-PasswordFile
  if (-not (Test-Path $file)) {
    Stop-WithMessage "devcert.pfx has no saved password: it was made with the publicly known one, or on another PC. $renew"
  }
  try {
    $password = Get-Content $file | ConvertTo-SecureString | ConvertFrom-SecureString -AsPlainText
    $info = winapp cert info $Cert --password $password --json | ConvertFrom-Json
  } catch { $info = $null }
  if (-not $info.subject) { Stop-WithMessage "devcert.pfx couldn't be read with its saved password. $renew" }
  if ($info.subject -ne $Publisher) {
    Stop-WithMessage "devcert.pfx is for $($info.subject), but the manifest's Publisher is $Publisher. $renew"
  }
  $password
}

if (-not (Test-Path $Cert)) {
  if (-not $Sign) { exit 0 }
  New-DevCert
}
$password = Get-DevCertPassword
if ($Sign) {
  winapp sign $Sign $Cert --password $password | Out-Host
  if ($LASTEXITCODE -ne 0) { Stop-WithMessage "winapp sign failed ($LASTEXITCODE)." }
}
