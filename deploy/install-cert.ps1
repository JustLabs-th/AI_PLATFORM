[CmdletBinding()]
param(
    [string]$TargetIp,
    [ValidateSet('client', 'edge', 'worker')]
    [string]$Type,
    [string]$Username,
    [string]$CaPath = $(
        $sharedCa = Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'cert\srt-platform-root-ca.crt'
        if (Test-Path -LiteralPath $sharedCa -PathType Leaf) { $sharedCa }
        else { Join-Path $env:USERPROFILE '.srt-platform-pki\srt-platform-root-ca.crt' }
    )
)

$ErrorActionPreference = 'Stop'

function Invoke-Native {
    param(
        [Parameter(Mandatory)] [string]$Program,
        [Parameter(ValueFromRemainingArguments)] [string[]]$Arguments
    )
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Program failed with exit code $LASTEXITCODE"
    }
}

if (-not (Test-Path -LiteralPath $CaPath -PathType Leaf)) {
    throw "Root CA not found: $CaPath"
}

if (-not $Type) {
    Write-Host 'Select target type:'
    Write-Host '  1) client (Windows)'
    Write-Host '  2) edge   (Linux/Jetson)'
    Write-Host '  3) worker (Linux/Docker)'
    $selection = Read-Host 'Type [1-3]'
    $Type = switch ($selection) {
        '1' { 'client' }
        '2' { 'edge' }
        '3' { 'worker' }
        default { throw 'Invalid target type.' }
    }
}

if (-not $TargetIp) {
    $defaultIp = if ($Type -eq 'client') { 'localhost' } else { '' }
    $prompt = if ($defaultIp) { "Target IP [$defaultIp]" } else { 'Target IP' }
    $TargetIp = Read-Host $prompt
    if (-not $TargetIp) { $TargetIp = $defaultIp }
}

if (-not $TargetIp) {
    throw 'Target IP is required.'
}

if ($Type -eq 'client' -and $TargetIp -in @('localhost', '127.0.0.1', '::1')) {
    $principal = New-Object Security.Principal.WindowsPrincipal(
        [Security.Principal.WindowsIdentity]::GetCurrent()
    )
    if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Run PowerShell as Administrator for a local Windows client installation.'
    }

    Invoke-Native certutil.exe '-addstore' '-f' 'Root' $CaPath
    Invoke-Native ipconfig.exe '/flushdns'
    Write-Host 'Certificate installed. Close all browser windows and open them again.' -ForegroundColor Green
    exit 0
}

if (-not $Username) {
    $defaultUser = switch ($Type) {
        'client' { 'jmadmin' }
        'edge' { 'edge' }
        'worker' { 'worker' }
    }
    $Username = Read-Host "SSH username [$defaultUser]"
    if (-not $Username) { $Username = $defaultUser }
}

$target = "$Username@$TargetIp"
Write-Host "Checking SSH connection to $target ..."
Invoke-Native ssh '-o' 'ConnectTimeout=8' $target 'echo connected'

if ($Type -eq 'client') {
    $remoteFile = 'srt-platform-root-ca.crt'
    Invoke-Native scp $CaPath "${target}:$remoteFile"
    Invoke-Native ssh $target "certutil.exe -addstore -f Root $remoteFile && ipconfig.exe /flushdns"
    Write-Host 'Remote Windows client certificate installed.' -ForegroundColor Green
    exit 0
}

$linuxInstaller = Join-Path $PSScriptRoot 'cert\install-cert-linux.sh'
if (-not (Test-Path -LiteralPath $linuxInstaller -PathType Leaf)) {
    throw "Linux installer not found: $linuxInstaller"
}

Invoke-Native scp $CaPath "${target}:/tmp/srt-platform-root-ca.crt"
Invoke-Native scp $linuxInstaller "${target}:/tmp/install-cert-linux.sh"
Invoke-Native scp (Join-Path $PSScriptRoot 'cert\dxfa-hosts.sh') "${target}:/tmp/dxfa-hosts.sh"
# A Windows checkout (core.autocrlf) gives the scripts CRLF endings, which bash rejects.
Invoke-Native ssh '-t' $target "sed -i 's/\r$//' /tmp/install-cert-linux.sh /tmp/dxfa-hosts.sh && sudo bash /tmp/install-cert-linux.sh $Type /tmp/srt-platform-root-ca.crt"

Write-Host "Certificate installation completed for $Type at $TargetIp." -ForegroundColor Green
