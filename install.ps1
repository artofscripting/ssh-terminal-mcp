#Requires -Version 5.1
<#
.SYNOPSIS
  Install SSH Terminal MCP into Program Files and register mcp-server.exe as a Windows service.

.DESCRIPTION
  Deploys to:
    C:\Program Files\ssh-terminal\mcp-server.exe   (service wrapper)
    C:\Program Files\ssh-terminal\node.exe
    C:\Program Files\ssh-terminal\dist\...
    C:\ProgramData\ssh-terminal\                   (config, API key)

  Run (UAC elevation is prompted automatically):
    .\install.ps1

.PARAMETER HostAddress
  Bind address (default 127.0.0.1).

.PARAMETER Port
  Listen port (default 5500).

.PARAMETER CorsOrigins
  Optional SSH_TERMINAL_CORS_ORIGINS value.

.PARAMETER ApiKey
  Optional API key (default: reuse existing key under ProgramData or user profile).
#>
[CmdletBinding()]
param(
  [string]$InstallDir = "C:\Program Files\ssh-terminal",
  [string]$DataDir = "C:\ProgramData\ssh-terminal",
  [string]$HostAddress = "127.0.0.1",
  [int]$Port = 5500,
  [string]$CorsOrigins = "https://artofscripting.github.io",
  [string]$ApiKey = "",
  [string]$ServiceId = "ssh-terminal",
  [string]$DisplayName = "SSH Terminal MCP",
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"
$ExeName = "mcp-server"

function Test-IsAdmin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($id)
  return $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

function XmlEscape([string]$s) {
  return ($s -replace "&", "&amp;" -replace "<", "&lt;" -replace ">", "&gt;" -replace '"', "&quot;")
}

if (-not (Test-IsAdmin)) {
  Write-Host "Elevating to Administrator..."
  $argList = @(
    "-NoProfile", "-ExecutionPolicy", "Bypass",
    "-File", "`"$PSCommandPath`"",
    "-InstallDir", "`"$InstallDir`"",
    "-DataDir", "`"$DataDir`"",
    "-HostAddress", $HostAddress,
    "-Port", $Port,
    "-ServiceId", $ServiceId,
    "-DisplayName", "`"$DisplayName`""
  )
  if ($CorsOrigins) { $argList += @("-CorsOrigins", "`"$CorsOrigins`"") }
  if ($ApiKey) { $argList += @("-ApiKey", "`"$ApiKey`"") }
  if ($SkipBuild) { $argList += "-SkipBuild" }
  $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -ArgumentList $argList -Wait -PassThru
  exit $p.ExitCode
}

$ProjectRoot = $PSScriptRoot
$USER_HOME = $env:USERPROFILE
$UserApiKeyFile = Join-Path $USER_HOME ".ssh-terminal-mcp\api-key"
$DataApiKeyFile = Join-Path $DataDir "api-key"
$WinSwUrl = "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe"
$WinSwExe = Join-Path $InstallDir "$ExeName.exe"
$WinSwXml = Join-Path $InstallDir "$ExeName.xml"
$LogDir = Join-Path $InstallDir "logs"
$DistEntry = Join-Path $InstallDir "dist\index.js"
$NodeExe = Join-Path $InstallDir "node.exe"

Write-Host "==> Source:  $ProjectRoot"
Write-Host "==> Install: $InstallDir"
Write-Host "==> Data:    $DataDir"

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) { throw "Node.js not found on PATH. Install Node 20.3+ and retry." }
$systemNode = $nodeCmd.Source
if ($systemNode -like "*.cmd") {
  $systemNode = (& where.exe node 2>$null | Where-Object { $_ -like "*.exe" } | Select-Object -First 1)
}
if (-not $systemNode -or -not (Test-Path $systemNode)) {
  throw "Could not resolve system node.exe"
}
Write-Host "==> Node:    $systemNode"

if (-not $SkipBuild) {
  Write-Host "==> Building project..."
  Push-Location $ProjectRoot
  try {
    if (-not (Test-Path (Join-Path $ProjectRoot "node_modules"))) {
      npm install
      if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
    }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
  } finally {
    Pop-Location
  }
}

$built = Join-Path $ProjectRoot "dist\index.js"
if (-not (Test-Path $built)) { throw "Missing $built — build failed?" }

function Remove-InstalledService {
  param([string]$Id, [string]$Dir)
  $exe = Join-Path $Dir "$ExeName.exe"
  if (Get-Service -Name $Id -ErrorAction SilentlyContinue) {
    Write-Host "==> Removing service '$Id'..."
    if (Test-Path $exe) {
      & $exe stop 2>$null | Out-Null
      Start-Sleep -Seconds 1
      & $exe uninstall 2>$null | Out-Null
    } else {
      Stop-Service -Name $Id -Force -ErrorAction SilentlyContinue
      sc.exe delete $Id | Out-Null
    }
    Start-Sleep -Seconds 2
  }
}

# Remove current + legacy misspelled install (ssh-teminal)
Remove-InstalledService -Id $ServiceId -Dir $InstallDir
Remove-InstalledService -Id "ssh-teminal" -Dir "C:\Program Files\ssh-teminal"

$legacyData = "C:\ProgramData\ssh-teminal"
if ((Test-Path $legacyData) -and -not (Test-Path $DataDir)) {
  Write-Host "==> Migrating data $legacyData -> $DataDir"
  New-Item -ItemType Directory -Force -Path (Split-Path $DataDir) | Out-Null
  Move-Item -Path $legacyData -Destination $DataDir
} elseif ((Test-Path $legacyData) -and (Test-Path $DataDir)) {
  # Prefer existing new dir; copy API key if missing
  $legacyKey = Join-Path $legacyData "api-key"
  $newKey = Join-Path $DataDir "api-key"
  if ((Test-Path $legacyKey) -and -not (Test-Path $newKey)) {
    Copy-Item -Force $legacyKey $newKey
  }
}

$legacyInstall = "C:\Program Files\ssh-teminal"
if ((Test-Path $legacyInstall) -and ($legacyInstall -ne $InstallDir)) {
  Write-Host "==> Removing legacy install $legacyInstall"
  Remove-Item -Recurse -Force $legacyInstall -ErrorAction SilentlyContinue
}

Get-NetTCPConnection -LocalPort $Port -ErrorAction SilentlyContinue |
  ForEach-Object {
    try { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } catch {}
  }

Write-Host "==> Creating directories..."
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# Clear previous app payload (keep logs)
foreach ($name in @("dist", "node_modules", "package.json", "package-lock.json")) {
  $p = Join-Path $InstallDir $name
  if (Test-Path $p) { Remove-Item -Recurse -Force $p }
}

Write-Host "==> Copying application files..."
Copy-Item -Recurse -Force (Join-Path $ProjectRoot "dist") (Join-Path $InstallDir "dist")
Copy-Item -Force (Join-Path $ProjectRoot "package.json") (Join-Path $InstallDir "package.json")
$lock = Join-Path $ProjectRoot "package-lock.json"
if (Test-Path $lock) {
  Copy-Item -Force $lock (Join-Path $InstallDir "package-lock.json")
}

Write-Host "==> Installing production dependencies into Program Files..."
Push-Location $InstallDir
try {
  npm install --omit=dev --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { throw "npm install --omit=dev failed in $InstallDir" }
} finally {
  Pop-Location
}

Write-Host "==> Installing runtime node.exe..."
Copy-Item -Force $systemNode $NodeExe

Write-Host "==> Installing $ExeName.exe (WinSW)..."
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest -Uri $WinSwUrl -OutFile $WinSwExe -UseBasicParsing

# API key: param > env > ProgramData > user profile > generate
if (-not $ApiKey) { $ApiKey = $env:SSH_TERMINAL_MCP_API_KEY }
if (-not $ApiKey -and (Test-Path $DataApiKeyFile)) {
  $ApiKey = (Get-Content -Raw $DataApiKeyFile).Trim()
}
if (-not $ApiKey -and (Test-Path $UserApiKeyFile)) {
  $ApiKey = (Get-Content -Raw $UserApiKeyFile).Trim()
}
if (-not $ApiKey) {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $ApiKey = [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
  Write-Host "==> Generated new API key"
}
Set-Content -Path $DataApiKeyFile -Value $ApiKey -Encoding ascii -NoNewline

if (-not $CorsOrigins -and $env:SSH_TERMINAL_CORS_ORIGINS) {
  $CorsOrigins = $env:SSH_TERMINAL_CORS_ORIGINS
}

# Vault is keyed by hostname + username; pin the installing user so the
# LocalSystem service can still decrypt secrets created interactively.
$VaultUser = $env:USERNAME
if (-not $VaultUser) { $VaultUser = [Environment]::UserName }

$envXml = @"
  <env name="TRANSPORT" value="http" />
  <env name="HOST" value="$(XmlEscape $HostAddress)" />
  <env name="PORT" value="$Port" />
  <env name="SSH_TERMINAL_MCP_API_KEY" value="$(XmlEscape $ApiKey)" />
  <env name="SSH_TERMINAL_MCP_HOME" value="$(XmlEscape $DataDir)" />
  <env name="SSH_TERMINAL_MCP_VAULT_USER" value="$(XmlEscape $VaultUser)" />
  <env name="USERNAME" value="$(XmlEscape $VaultUser)" />
  <env name="USERPROFILE" value="$(XmlEscape $USER_HOME)" />
  <env name="HOME" value="$(XmlEscape $USER_HOME)" />
"@
if ($CorsOrigins) {
  $envXml += "  <env name=`"SSH_TERMINAL_CORS_ORIGINS`" value=`"$(XmlEscape $CorsOrigins)`" />`n"
}

$xml = @"
<service>
  <id>$ServiceId</id>
  <name>$DisplayName</name>
  <description>SSH Terminal MCP Streamable HTTP server (API key required). Endpoint http://${HostAddress}:${Port}/mcp</description>
  <executable>$(XmlEscape $NodeExe)</executable>
  <arguments>"$(XmlEscape $DistEntry)"</arguments>
  <workingdirectory>$(XmlEscape $InstallDir)</workingdirectory>
  <logpath>$(XmlEscape $LogDir)</logpath>
  <log mode="roll-by-size">
    <sizeThreshold>10240</sizeThreshold>
    <keepFiles>8</keepFiles>
  </log>
  <onfailure action="restart" delay="5 sec"/>
  <onfailure action="restart" delay="10 sec"/>
  <onfailure action="none"/>
  <resetfailure>1 hour</resetfailure>
  <startmode>Automatic</startmode>
  <delayedAutoStart>true</delayedAutoStart>
$envXml
</service>
"@

Set-Content -Path $WinSwXml -Value $xml -Encoding UTF8
Write-Host "==> Wrote $WinSwXml"

Write-Host "==> Registering Windows service..."
& $WinSwExe install
if ($LASTEXITCODE -ne 0) { throw "Service install failed (exit $LASTEXITCODE)" }

Write-Host "==> Starting service..."
& $WinSwExe start
if ($LASTEXITCODE -ne 0) { throw "Service start failed (exit $LASTEXITCODE). See $LogDir" }

Start-Sleep -Seconds 2
$svc = Get-Service -Name $ServiceId -ErrorAction SilentlyContinue
$healthOk = $false
try {
  $health = Invoke-RestMethod -Uri "http://${HostAddress}:${Port}/health" -TimeoutSec 5
  $healthOk = [bool]$health.ok
} catch {}

Write-Host ""
Write-Host "Installed."
Write-Host "  Exe:      $WinSwExe"
Write-Host "  Service:  $ServiceId ($($svc.Status))"
Write-Host "  MCP:      http://${HostAddress}:${Port}/mcp"
Write-Host "  Docs:     http://${HostAddress}:${Port}/docs"
Write-Host "  Health:   $(if ($healthOk) { 'ok' } else { 'not ready — check logs' })"
Write-Host "  API key:  $DataApiKeyFile"
Write-Host "  Logs:     $LogDir"
Write-Host ""
Write-Host "Claude Code:"
Write-Host ("  claude mcp add --transport http ssh-terminal http://{0}:{1}/mcp --header `"Authorization: Bearer <api-key>`"" -f $HostAddress, $Port)
Write-Host ""
Write-Host "Uninstall:  .\uninstall.ps1"
