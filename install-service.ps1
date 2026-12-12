#Requires -Version 5.1
# Compatibility shim — use install.ps1
& "$PSScriptRoot\install.ps1" @args
exit $LASTEXITCODE
