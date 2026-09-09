[CmdletBinding()]
param(
    [string]$IpAddress,
    [string]$SshUser = "edge",
    [switch]$ReuseUploadedBundle
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$Staging = Join-Path $ProjectRoot "artifacts\jetson-edge-install-bundle"
$Archive = Join-Path $ProjectRoot "artifacts\jetson-edge-install-bundle.tar.gz"

if (-not $IpAddress) {
    $entered = Read-Host "Jetson IP address [192.168.55.1]"
    $IpAddress = if ([string]::IsNullOrWhiteSpace($entered)) { "192.168.55.1" } else { $entered.Trim() }
}

if ($IpAddress -notmatch '^[A-Za-z0-9][A-Za-z0-9.:-]*$') {
    throw "Invalid IP address or host name: $IpAddress"
}

$Remote = "${SshUser}@${IpAddress}"
$DeepStreamDeb = Join-Path $ProjectRoot "edge-agent\sdk\deepstream-7.1_7.1.0-1_arm64.deb"
$JtopBundle = Join-Path $ProjectRoot "artifacts\jetson-stats"
$AgentBinary = Join-Path $ProjectRoot "artifacts\edge-agent-linux-arm64-1.9.4"
$EngineBuilder = Join-Path $ProjectRoot "artifacts\edge-engine-builder-jp62.tar.gz"
$OfflineDebs = Join-Path $ProjectRoot "artifacts\jetson-edge-debs"
$DeepStreamPythonWheels = Join-Path $ProjectRoot "artifacts\deepstream-python-wheels"
$RuntimeDebs = Join-Path $ProjectRoot "artifacts\jetson-edge-runtime-debs"
$RuntimeSource = Join-Path $ProjectRoot "edge-agent\deepstream-runtime"
$RemoteInstaller = Join-Path $PSScriptRoot "install-jetson-edge-remote.sh"
$ServiceFile = Join-Path $PSScriptRoot "edge-agent-production.service"
$RootCA = Join-Path $env:USERPROFILE ".srt-platform-pki\srt-platform-root-ca.crt"

$required = @($DeepStreamDeb, $JtopBundle, $AgentBinary, $EngineBuilder, $OfflineDebs, $DeepStreamPythonWheels, $RuntimeDebs, $RuntimeSource, $RemoteInstaller, $ServiceFile)
foreach ($path in $required) {
    if (-not (Test-Path -LiteralPath $path)) { throw "Missing required artifact: $path" }
}

Write-Host "Checking SSH connection to $Remote ..." -ForegroundColor Cyan
& ssh $Remote "printf 'connected '; hostname; uname -m; cat /etc/nv_tegra_release | head -n1"
if ($LASTEXITCODE -ne 0) { throw "SSH preflight failed" }

if (-not $ReuseUploadedBundle -and (Test-Path -LiteralPath $Staging)) {
    $resolved = (Resolve-Path -LiteralPath $Staging).Path
    $expected = [System.IO.Path]::GetFullPath((Join-Path $ProjectRoot "artifacts\jetson-edge-install-bundle"))
    if ($resolved -ne $expected) { throw "Refusing to replace unexpected staging path: $resolved" }
    Remove-Item -LiteralPath $Staging -Recurse -Force
}

if (-not $ReuseUploadedBundle) {
    New-Item -ItemType Directory -Path $Staging | Out-Null
    Copy-Item -LiteralPath $DeepStreamDeb -Destination (Join-Path $Staging "deepstream-7.1_arm64.deb")
    Copy-Item -LiteralPath $JtopBundle -Destination (Join-Path $Staging "jetson-stats") -Recurse
    Copy-Item -LiteralPath $AgentBinary -Destination (Join-Path $Staging "edge-agent")
    Copy-Item -LiteralPath $EngineBuilder -Destination (Join-Path $Staging "edge-engine-builder-jp62.tar.gz")
    Copy-Item -LiteralPath $OfflineDebs -Destination (Join-Path $Staging "os-debs") -Recurse
    Copy-Item -LiteralPath $DeepStreamPythonWheels -Destination (Join-Path $Staging "deepstream-python-wheels") -Recurse
    Copy-Item -LiteralPath $RuntimeDebs -Destination (Join-Path $Staging "runtime-debs") -Recurse
    Copy-Item -LiteralPath $RuntimeSource -Destination (Join-Path $Staging "deepstream-runtime") -Recurse
    Copy-Item -LiteralPath $RemoteInstaller -Destination (Join-Path $Staging "install.sh")
    Copy-Item -LiteralPath $ServiceFile -Destination (Join-Path $Staging "edge-agent.service")
    if (Test-Path -LiteralPath $RootCA) {
        Copy-Item -LiteralPath $RootCA -Destination (Join-Path $Staging "srt-platform-root-ca.crt")
    }

    $hashFiles = Get-ChildItem -LiteralPath $Staging -File -Recurse | Where-Object { $_.Name -ne 'SHA256SUMS' }
    $hashLines = foreach ($file in $hashFiles) {
        $hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
        $relative = $file.FullName.Substring($Staging.Length).TrimStart('\').Replace('\', '/')
        "$hash  $relative"
    }
    $hashText = ($hashLines -join "`n") + "`n"
    [System.IO.File]::WriteAllText((Join-Path $Staging "SHA256SUMS"), $hashText, [System.Text.UTF8Encoding]::new($false))

    if (Test-Path -LiteralPath $Archive) { Remove-Item -LiteralPath $Archive -Force }
    Write-Host "Building installation bundle (about 1.3 GB) ..." -ForegroundColor Cyan
    & tar -C (Split-Path -Parent $Staging) -czf $Archive (Split-Path -Leaf $Staging)
    if ($LASTEXITCODE -ne 0) { throw "Failed to build bundle" }

    Write-Host "Uploading bundle to $Remote ..." -ForegroundColor Cyan
    & scp $Archive "${Remote}:/tmp/jetson-edge-install-bundle.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw "Upload failed" }
} else {
    Write-Host "Reusing /tmp/jetson-edge-install-bundle.tar.gz already uploaded to $Remote" -ForegroundColor Yellow
    Write-Host "Uploading the small offline OS dependency patch ..." -ForegroundColor Cyan
    & scp -r $OfflineDebs $DeepStreamPythonWheels $RuntimeDebs $RemoteInstaller "${Remote}:/tmp/"
    if ($LASTEXITCODE -ne 0) { throw "Dependency patch upload failed" }
}

Write-Host "Starting remote installation. SSH/sudo may request the Edge password." -ForegroundColor Cyan
$RemoteInstallPath = if ($ReuseUploadedBundle) { "/tmp/install-jetson-edge-remote.sh" } else { "/tmp/jetson-edge-install-bundle/install.sh" }
& ssh -t $Remote "rm -rf /tmp/jetson-edge-install-bundle && tar -xzf /tmp/jetson-edge-install-bundle.tar.gz -C /tmp && sed -i 's/\r$//' /tmp/jetson-edge-install-bundle/SHA256SUMS && sudo bash $RemoteInstallPath /tmp/jetson-edge-install-bundle"
if ($LASTEXITCODE -ne 0) { throw "Remote installation failed" }

Write-Host ""
Write-Host "Installation complete" -ForegroundColor Green
Write-Host "Local Edge UI: http://${IpAddress}:9090"
Write-Host "Reconnect SSH before using jtop so the new group membership is active."
