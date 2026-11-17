[CmdletBinding()]
param(
    [string]$HostsPath = (Join-Path $env:SystemRoot 'System32\drivers\etc\hosts')
)

$ErrorActionPreference = 'Stop'
$systemHosts = Join-Path $env:SystemRoot 'System32\drivers\etc\hosts'
$isSystemHosts = [IO.Path]::GetFullPath($HostsPath) -eq [IO.Path]::GetFullPath($systemHosts)
if ($isSystemHosts) {
    $principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run PowerShell as Administrator to update the Windows hosts file.'
    }
}

# The current frontend still calls the old API origin during the transition.
$records = [ordered]@{
    'ai.dxfa.srt' = '192.168.100.9'
    'backend.dxfa.srt' = '192.168.100.9'
    'iam.dxfa.srt' = '192.168.100.9'
    'llm.dxfa.srt' = '192.168.100.9'
    'git.dxfa.srt' = '192.168.100.7'
    'registry.dxfa.srt' = '192.168.100.24'
    'tianyan.ai' = '192.168.100.9'
    'digitaltransformation-fa.srt' = '192.168.100.9'
    'git.digitaltransformation-fa.srt' = '192.168.100.7'
    'registry.digitaltransformation-fa.srt' = '192.168.100.24'
    'db.tianyan.ai' = '192.168.100.4'
    'core.tianyan.ai' = '192.168.100.5'
    'frontend.digitaltransformation-fa.srt' = '192.168.100.6'
    'nas.tianyan.ai' = '192.168.100.10'
    'backend.digitaltransformation-fa.srt' = '192.168.100.9'
    'agent.tianyan.ai' = '192.168.100.13'
    'lot.digitaltransformation-fa.srt' = '192.168.100.14'
    'test.digitaltransformation-fa.srt' = '192.168.100.9'
    'peeko.ai' = '192.168.100.9'
    'admin-digitaltransformation-fa.srt' = '192.168.100.9'
    'ragflow.digitalx.srt' = '192.168.100.9'
    'bifrost.digitalx.srt' = '192.168.100.9'
    'key-portal.digitalx.srt' = '192.168.100.9'
    'coolify.digitalx.srt' = '192.168.100.9'
    'home.digitalx.srt' = '192.168.100.9'
    'sso.digitalx.srt' = '192.168.100.3'
    'git.digitalx.srt' = '192.168.100.7'
    'nexus.digitalx.srt' = '192.168.100.24'
    'registry.digitalx.srt' = '192.168.100.24'
}
$marker = '# TIANYAN gateway aliases (managed by set-tianyan-hosts.ps1)'
$original = [IO.File]::ReadAllText($HostsPath)
$result = New-Object 'System.Collections.Generic.List[string]'
foreach ($line in [IO.File]::ReadAllLines($HostsPath)) {
    if ($line -eq $marker) { continue }
    $parts = $line -split '#', 2
    $fields = @($parts[0].Trim() -split '\s+' | Where-Object { $_ })
    if ($fields.Count -lt 2) { $result.Add($line); continue }
    $aliases = @($fields[1..($fields.Count - 1)])
    $remaining = @($aliases | Where-Object { -not $records.Contains($_) })
    if ($remaining.Count -eq $aliases.Count) { $result.Add($line); continue }
    $comment = if ($parts.Count -gt 1) { '#' + $parts[1] } else { '' }
    if ($remaining.Count) {
        $result.Add((@($fields[0]) + $remaining -join ' ') + $(if ($comment) { ' ' + $comment } else { '' }))
    } elseif ($comment) {
        $result.Add($comment)
    }
}
$result.Add($marker)
foreach ($entry in $records.GetEnumerator()) {
    $result.Add("$($entry.Value) $($entry.Key)")
}
$updated = ($result -join "`r`n") + "`r`n"
if ($updated -cne $original) {
    $backup = $HostsPath + '.tianyan-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff') + '.bak'
    Copy-Item -LiteralPath $HostsPath -Destination $backup
    [IO.File]::WriteAllText($HostsPath, $updated, (New-Object Text.UTF8Encoding($false)))
    Write-Host "Updated $HostsPath (backup: $backup)"
} else {
    Write-Host 'Gateway aliases are already configured.'
}
if ($isSystemHosts) { Clear-DnsClientCache }
Write-Host 'Shared SRT host aliases configured. Existing Root CA trust is sufficient.'

