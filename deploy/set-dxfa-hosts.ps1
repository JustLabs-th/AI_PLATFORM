#Requires -RunAsAdministrator
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$hostsPath = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$backupPath = "$hostsPath.dxfa-backup"
$records = [ordered]@{
    'ai.dxfa.srt'       = '192.168.100.9'
    'git.dxfa.srt'      = '192.168.100.7'
    'registry.dxfa.srt' = '192.168.100.24'
    # Factory backend (IAM and Threadline) behind the gateway; DNS records are still pending
    'iam.dxfa.srt'      = '192.168.100.9'
    'backend.dxfa.srt'  = '192.168.100.9'
}

Copy-Item -LiteralPath $hostsPath -Destination $backupPath -Force
$lines = @(Get-Content -LiteralPath $hostsPath)
$names = @($records.Keys | ForEach-Object { [regex]::Escape($_) }) -join '|'
$lines = @($lines | Where-Object { $_ -notmatch "(?i)(^|\s)($names)(\s|$)" })
$lines += ''
$lines += '# DXFA AI Platform (managed by deploy/set-dxfa-hosts.ps1)'
foreach ($entry in $records.GetEnumerator()) {
    $lines += "$($entry.Value) $($entry.Key)"
}

Set-Content -LiteralPath $hostsPath -Value $lines -Encoding ascii
Clear-DnsClientCache

Write-Host "Updated $hostsPath" -ForegroundColor Green
foreach ($name in $records.Keys) {
    Resolve-DnsName $name -Type A | Where-Object Type -eq 'A' | Select-Object Name, IPAddress
}
