#Requires -Version 5.1
<#
.SYNOPSIS
  Completely remove SSH Terminal MCP from this computer for a clean, fresh start.

.DESCRIPTION
  Stops and deletes the Windows service, kills any leftover process, and removes
  every install/config/data location (current and legacy, machine and per-user):

    Service:  ssh-terminal        (and legacy "ssh-teminal")
    Install:  C:\Program Files\ssh-terminal\      (and C:\Program Files\ssh-teminal\)
    Data:     C:\ProgramData\ssh-terminal\        (and C:\ProgramData\ssh-teminal\)
    Per-user: %USERPROFILE%\.ssh-terminal-mcp\

  WARNING: the data folders hold your saved SSH host profiles, the encrypted
  secret vault (passwords / private keys), and the API key. Removing them is
  permanent. Pass -KeepData to keep the config/data and only remove the service
  and program files.

  Run (it self-elevates to Administrator):
    powershell -ExecutionPolicy Bypass -File scripts\reset-windows.ps1
#>
[CmdletBinding()]
param(
  [switch]$KeepData,
  [int]$Port = 5500,
  [string]$UserProfile = $env:USERPROFILE
)

$ErrorActionPreference = "Continue"

function Test-IsAdmin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  (New-Object Security.Principal.WindowsPrincipal($id)).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-IsAdmin)) {
  Write-Host "Elevating to Administrator..."
  $argList = @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$PSCommandPath`"",
    "-Port", $Port, "-UserProfile", "`"$UserProfile`""
  )
  if ($KeepData) { $argList += "-KeepData" }
  $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argList -Wait -PassThru
  exit $p.ExitCode
}

$ServiceIds  = @("ssh-terminal", "ssh-teminal")
$InstallDirs = @("C:\Program Files\ssh-terminal", "C:\Program Files\ssh-teminal")
$DataDirs    = @("C:\ProgramData\ssh-terminal", "C:\ProgramData\ssh-teminal")
$UserDir     = Join-Path $UserProfile ".ssh-terminal-mcp"
$Wrappers    = @("mcp-server.exe", "winsw.exe")

Write-Host "=== SSH Terminal MCP: full reset ===" -ForegroundColor Cyan

# 1. Stop + delete the service (try the WinSW/old wrapper first, then SCM) -----
foreach ($id in $ServiceIds) {
  foreach ($dir in $InstallDirs) {
    foreach ($w in $Wrappers) {
      $exe = Join-Path $dir $w
      if (Test-Path $exe) {
        Write-Host "==> $w stop/uninstall ($id) in $dir"
        & $exe stop     2>$null | Out-Null
        Start-Sleep -Milliseconds 800
        & $exe uninstall 2>$null | Out-Null
      }
    }
  }
  if (Get-Service -Name $id -ErrorAction SilentlyContinue) {
    Write-Host "==> sc.exe stop/delete $id"
    Stop-Service -Name $id -Force -ErrorAction SilentlyContinue
    & sc.exe delete $id | Out-Null
  }
}
Start-Sleep -Seconds 2

# 2. Kill anything still listening on the port, and stray exes from install dirs
try {
  Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }
} catch {}
Get-Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -and ($InstallDirs -contains (Split-Path $_.Path -Parent)) } |
  ForEach-Object {
    Write-Host "==> stopping stray process $($_.ProcessName) ($($_.Id))"
    Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
  }

# 3. Remove directories --------------------------------------------------------
$toRemove = @() + $InstallDirs
if (-not $KeepData) { $toRemove += $DataDirs + $UserDir }

foreach ($dir in ($toRemove | Select-Object -Unique)) {
  if ($dir -and (Test-Path $dir)) {
    Write-Host "==> removing $dir"
    Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue
    if (Test-Path $dir) {
      Write-Host "    WARNING: could not fully delete $dir (file in use). Reboot and delete manually." -ForegroundColor Yellow
    }
  }
}
if ($KeepData) {
  foreach ($dir in ($DataDirs + $UserDir)) {
    if ($dir -and (Test-Path $dir)) { Write-Host "==> kept data: $dir" }
  }
}

# 4. Verify --------------------------------------------------------------------
Write-Host ""
Write-Host "=== Result ===" -ForegroundColor Cyan
foreach ($id in $ServiceIds) {
  $svc = Get-Service -Name $id -ErrorAction SilentlyContinue
  Write-Host ("  service {0,-14} {1}" -f $id, $(if ($svc) { "STILL PRESENT ($($svc.Status))" } else { "removed" }))
}
foreach ($dir in ($InstallDirs + $DataDirs + @($UserDir))) {
  Write-Host ("  {0,-45} {1}" -f $dir, $(if (Test-Path $dir) { if ($KeepData) { "kept/exists" } else { "STILL EXISTS" } } else { "gone" }))
}
Write-Host ""
Write-Host "Done. You can now run the fresh installer:" -ForegroundColor Green
Write-Host "  dist-installer\SSH-Terminal-MCP-Setup-1.4.0.exe"
