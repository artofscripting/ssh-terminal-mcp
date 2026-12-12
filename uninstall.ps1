#Requires -Version 5.1
<#
.SYNOPSIS
  Stop/remove the ssh-terminal Windows service and optionally delete Program Files.

.PARAMETER KeepData
  Keep C:\ProgramData\ssh-terminal (API key, hosts, vault).

.PARAMETER KeepFiles
  Keep C:\Program Files\ssh-terminal (do not delete install directory).
#>
[CmdletBinding()]
param(
  [string]$InstallDir = "C:\Program Files\ssh-terminal",
  [string]$DataDir = "C:\ProgramData\ssh-terminal",
  [string]$ServiceId = "ssh-terminal",
  [switch]$KeepData,
  [switch]$KeepFiles
)

$ErrorActionPreference = "Stop"
$ExeName = "mcp-server"

function Test-IsAdmin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-IsAdmin)) {
  Write-Host "Elevating to Administrator..."
  $argList = @(
    "-NoProfile", "-ExecutionPolicy", "Bypass",
    "-File", "`"$PSCommandPath`"",
    "-InstallDir", "`"$InstallDir`"",
    "-DataDir", "`"$DataDir`"",
    "-ServiceId", $ServiceId
  )
  if ($KeepData) { $argList += "-KeepData" }
  if ($KeepFiles) { $argList += "-KeepFiles" }
  $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argList -Wait -PassThru
  exit $p.ExitCode
}

function Remove-OneService {
  param([string]$Id, [string]$Dir)
  $exe = Join-Path $Dir "$ExeName.exe"
  if (Test-Path $exe) {
    Write-Host "==> Removing service '$Id' via $exe"
    & $exe stop 2>$null | Out-Null
    Start-Sleep -Seconds 1
    & $exe uninstall 2>$null | Out-Null
  } elseif (Get-Service -Name $Id -ErrorAction SilentlyContinue) {
    Write-Host "==> Removing service '$Id' via sc.exe"
    Stop-Service -Name $Id -Force -ErrorAction SilentlyContinue
    sc.exe delete $Id | Out-Null
  }
}

Remove-OneService -Id $ServiceId -Dir $InstallDir
Remove-OneService -Id "ssh-teminal" -Dir "C:\Program Files\ssh-teminal"

Start-Sleep -Seconds 1
foreach ($id in @($ServiceId, "ssh-teminal")) {
  if (Get-Service -Name $id -ErrorAction SilentlyContinue) {
    Write-Host "Warning: service '$id' still registered. Try: sc.exe delete $id"
  }
}

$dirsToRemove = @($InstallDir, "C:\Program Files\ssh-teminal") | Select-Object -Unique
if (-not $KeepFiles) {
  foreach ($dir in $dirsToRemove) {
    if (Test-Path $dir) {
      Write-Host "==> Removing $dir"
      Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
      if (Test-Path $dir) {
        Write-Host "Warning: could not fully delete $dir (file in use?). Delete manually after reboot."
      }
    }
  }
}

$dataDirs = @($DataDir, "C:\ProgramData\ssh-teminal") | Select-Object -Unique
if (-not $KeepData) {
  foreach ($dir in $dataDirs) {
    if (Test-Path $dir) {
      Write-Host "==> Removing $dir"
      Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
    }
  }
} else {
  foreach ($dir in $dataDirs) {
    if (Test-Path $dir) { Write-Host "==> Kept data: $dir" }
  }
}

Write-Host "Uninstall complete."
