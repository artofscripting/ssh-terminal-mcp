#Requires -Version 5.1
# Compatibility shim — use uninstall.ps1
& "$PSScriptRoot\uninstall.ps1" @args
exit $LASTEXITCODE
