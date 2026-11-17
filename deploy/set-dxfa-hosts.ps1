#Requires -RunAsAdministrator
[CmdletBinding()]
param()

# The shared helper preserves unrelated aliases and backs up the hosts file.
& (Join-Path $PSScriptRoot 'set-tianyan-hosts.ps1')
