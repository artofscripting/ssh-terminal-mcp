#Requires -Version 5.1
<#
.SYNOPSIS
  Build the self-contained SSH Terminal MCP Windows installer (setup.exe).

.DESCRIPTION
  Pipeline:
    1. tsc            -> dist/*.js
    2. esbuild        -> build/payload/server.cjs   (single bundled CJS file)
    3. Node SEA       -> build/payload/ssh-terminal-mcp.exe (Node runtime embedded)
    4. WinSW          -> build/payload/winsw.exe     (downloaded once, cached)
    5. Inno Setup     -> dist-installer/SSH-Terminal-MCP-Setup-<version>.exe

  No Node.js or npm is required on the machine where the installer runs.

  Run from the project root:
    npm run build:installer
  or
    powershell -ExecutionPolicy Bypass -File scripts\build-installer.ps1
#>
[CmdletBinding()]
param(
  [switch]$SkipTsc
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

$PayloadDir = Join-Path $ProjectRoot "build\payload"
$Bundle     = Join-Path $PayloadDir "server.cjs"
$SeaBlob    = Join-Path $PayloadDir "sea-prep.blob"
$SeaConfig  = Join-Path $ProjectRoot "build\sea-config.json"
$AppExe     = Join-Path $PayloadDir "ssh-terminal-mcp.exe"
$WinSwExe   = Join-Path $PayloadDir "winsw.exe"
$WinSwUrl   = "https://github.com/winsw/winsw/releases/download/v2.12.0/WinSW-x64.exe"
$SeaFuse    = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2"

function Resolve-Tool {
  param([string[]]$Candidates, [string]$Name)
  foreach ($c in $Candidates) { if (Test-Path $c) { return $c } }
  $cmd = Get-Command $Name -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}

New-Item -ItemType Directory -Force -Path $PayloadDir | Out-Null

# 1. Compile TypeScript ------------------------------------------------------
if (-not $SkipTsc) {
  Write-Host "==> tsc (build)"
  if (-not (Test-Path (Join-Path $ProjectRoot "node_modules"))) { npm install }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "tsc build failed" }
}
if (-not (Test-Path (Join-Path $ProjectRoot "dist\index.js"))) { throw "dist/index.js missing" }

# 2. Bundle with esbuild -----------------------------------------------------
Write-Host "==> esbuild bundle"
$esbuild = Resolve-Tool @("$ProjectRoot\node_modules\.bin\esbuild.cmd") "esbuild"
if (-not $esbuild) { npm install --no-save esbuild; $esbuild = "$ProjectRoot\node_modules\.bin\esbuild.cmd" }
& $esbuild "dist/index.js" --bundle --platform=node --target=node20 --format=cjs `
  "--outfile=build/payload/server.cjs" --external:cpu-features --legal-comments=none
if ($LASTEXITCODE -ne 0) { throw "esbuild failed" }

# 3. Node Single Executable Application --------------------------------------
Write-Host "==> SEA blob"
$seaConfigJson = @"
{
  "main": "build/payload/server.cjs",
  "output": "build/payload/sea-prep.blob",
  "disableExperimentalSEAWarning": true,
  "useSnapshot": false,
  "useCodeCache": false
}
"@
Set-Content -Path $SeaConfig -Value $seaConfigJson -Encoding ascii
node --experimental-sea-config $SeaConfig
if ($LASTEXITCODE -ne 0) { throw "SEA blob generation failed" }

Write-Host "==> copy node runtime"
# Release the target exe if a previously-built copy is still running.
Get-Process -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -eq $AppExe } |
  Stop-Process -Force -ErrorAction SilentlyContinue
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe -or -not (Test-Path $nodeExe)) { throw "node.exe not found on PATH" }
Copy-Item -Force $nodeExe $AppExe

Write-Host "==> postject inject"
$postject = Resolve-Tool @("$ProjectRoot\node_modules\.bin\postject.cmd") "postject"
if (-not $postject) { npm install --no-save postject; $postject = "$ProjectRoot\node_modules\.bin\postject.cmd" }
& $postject $AppExe NODE_SEA_BLOB $SeaBlob --sentinel-fuse $SeaFuse --overwrite
if ($LASTEXITCODE -ne 0) { throw "postject failed" }

# 4. WinSW service wrapper (cached) ------------------------------------------
if (-not (Test-Path $WinSwExe)) {
  Write-Host "==> download WinSW"
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  Invoke-WebRequest -Uri $WinSwUrl -OutFile $WinSwExe -UseBasicParsing
}

# 5. Compile the installer ---------------------------------------------------
Write-Host "==> Inno Setup compile"
$iscc = Resolve-Tool @(
  "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
  "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) "ISCC"
if (-not $iscc) {
  throw "Inno Setup (ISCC.exe) not found. Install it:  winget install --id JRSoftware.InnoSetup -e"
}
& $iscc "installer\ssh-terminal-mcp.iss"
if ($LASTEXITCODE -ne 0) { throw "ISCC compile failed" }

$out = Get-ChildItem (Join-Path $ProjectRoot "dist-installer\SSH-Terminal-MCP-Setup-*.exe") |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
Write-Host ""
Write-Host "Installer built:" -ForegroundColor Green
Write-Host "  $($out.FullName)"
Write-Host "  $([math]::Round($out.Length/1MB,1)) MB"
