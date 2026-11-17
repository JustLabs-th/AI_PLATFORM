[CmdletBinding()]
param(
    [string]$IpAddress,
    [string]$SshUser = "edge",
    [switch]$ReuseUploadedBundle,
    # VNC (x11vnc on port 5901 + GDM auto-login for the Edge user) is installed by default.
    [switch]$SkipVnc,
    # The hardware record and asset-number prompt at the end are on by default.
    [switch]$SkipInventory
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
$EdgeVersion = (Select-String -Path (Join-Path $ProjectRoot "platform-version.yaml") -Pattern '^\s+edge_agent:\s*(\S+)').Matches[0].Groups[1].Value
$AgentBinary = Join-Path $ProjectRoot "artifacts\edge-agent-linux-arm64-$EdgeVersion"
$EngineBuilder = Join-Path $ProjectRoot "artifacts\edge-engine-builder-jp62.tar.gz"
$OfflineDebs = Join-Path $ProjectRoot "artifacts\jetson-edge-debs"
$DeepStreamPythonWheels = Join-Path $ProjectRoot "artifacts\deepstream-python-wheels"
$RuntimeDebs = Join-Path $ProjectRoot "artifacts\jetson-edge-runtime-debs"
$RuntimeSource = Join-Path $ProjectRoot "edge-agent\deepstream-runtime"
$RemoteInstaller = Join-Path $PSScriptRoot "install-jetson-edge-remote.sh"
$ServiceFile = Join-Path $PSScriptRoot "edge-agent-production.service"
$UpdateGuard = Join-Path $PSScriptRoot "edge-agent-update-guard.sh"
$RootCA = Join-Path (Split-Path -Parent $ProjectRoot) "cert\srt-platform-root-ca.crt"
if (-not (Test-Path -LiteralPath $RootCA -PathType Leaf)) {
    $RootCA = Join-Path $env:USERPROFILE ".srt-platform-pki\srt-platform-root-ca.crt"
}
$DxfaHosts = Join-Path $PSScriptRoot "cert\dxfa-hosts.sh"
$VncDebs = Join-Path $ProjectRoot "artifacts\jetson-vnc-debs"
$VncInstaller = Join-Path $PSScriptRoot "jetson-vnc\install-vnc.sh"

$required = @($DeepStreamDeb, $JtopBundle, $AgentBinary, $EngineBuilder, $OfflineDebs, $DeepStreamPythonWheels, $RuntimeDebs, $RuntimeSource, $RemoteInstaller, $ServiceFile, $UpdateGuard, $DxfaHosts)
if (-not $SkipVnc) { $required += @($VncDebs, $VncInstaller) }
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
    Copy-Item -LiteralPath $UpdateGuard -Destination (Join-Path $Staging "edge-agent-update-guard")
    Copy-Item -LiteralPath $DxfaHosts -Destination (Join-Path $Staging "dxfa-hosts.sh")
    if (-not $SkipVnc) {
        $vncStaging = Join-Path $Staging "vnc"
        New-Item -ItemType Directory -Path $vncStaging | Out-Null
        Copy-Item -Path (Join-Path $VncDebs "*.deb") -Destination $vncStaging
        Copy-Item -LiteralPath $VncInstaller -Destination (Join-Path $vncStaging "install-vnc.sh")
    }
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

if (-not $SkipInventory) {
    # A failure here must not make a finished install look failed: the device is already
    # installed, so report it and print the manual commands instead of throwing.
    try {
        $Inventory = Join-Path $PSScriptRoot "edge_inventory.py"
        $py = (Get-Command python -ErrorAction SilentlyContinue)
        if (-not $py) { $py = Get-Command py -ErrorAction Stop }

        Write-Host ""
        Write-Host "Reading hardware info from $Remote ..." -ForegroundColor Cyan
        # The probe is sent as base64 so no quoting survives the PowerShell -> ssh -> shell hops.
        $probe = @'
printf 'hostname=%s\n' "$(hostname)"
printf 'model=%s\n' "$(tr -d '\0' </proc/device-tree/model 2>/dev/null)"
printf 'module=%s\n' "$(tr '\0' '\n' </proc/device-tree/compatible 2>/dev/null | grep -m1 -E '^nvidia,p[0-9]+-[0-9]+$' | sed 's/^nvidia,//')"
for n in /sys/class/net/e*; do [ -e "$n/address" ] && { printf 'mac=%s\n' "$(cat "$n/address")"; break; }; done
printf 'ram=%sGB\n' "$(awk '/MemTotal/{print int($2/1048576+0.999)}' /proc/meminfo)"
gpu=''
# nvidia-smi exists on Jetson but fails (printing its error to stdout), so trust it only on exit 0.
if out="$(nvidia-smi --query-gpu=name --format=csv,noheader 2>/dev/null)"; then gpu="$(printf '%s\n' "$out" | head -n1)"; fi
if [ -z "$gpu" ] && tr '\0' '\n' </proc/device-tree/compatible 2>/dev/null | grep -q tegra234; then gpu='Orin (nvgpu)'; fi
printf 'gpu=%s\n' "$gpu"
'@
        $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(($probe -replace "`r", "")))
        $info = @{}
        foreach ($line in (& ssh $Remote "echo $b64 | base64 -d | bash")) {
            if ($line -match '^([a-z]+)=(.*)$') { $info[$Matches[1]] = $Matches[2].Trim() }
        }
        if ($LASTEXITCODE -ne 0) { throw "hardware probe failed" }

        $model = if ($info.model) { $info.model } else { "Jetson (unknown)" }
        $addArgs = @($Inventory, "add", "--ip", $IpAddress, "--model", $model, "--agent-version", $EdgeVersion)
        foreach ($pair in @(@("hostname", "--hostname"), @("mac", "--mac"), @("ram", "--ram"), @("gpu", "--gpu"), @("module", "--module"))) {
            if ($info[$pair[0]]) { $addArgs += @($pair[1], $info[$pair[0]]) }
        }
        Write-Host "  model=$model hostname=$($info.hostname) module=$($info.module) mac=$($info.mac) ram=$($info.ram) gpu=$($info.gpu)"

        $addOut = (& $py.Source @addArgs) -join "`n"
        if ($LASTEXITCODE -ne 0) { throw "inventory add failed: $addOut" }
        Write-Host $addOut
        if ($addOut -notmatch 'id=(\d+)') { throw "could not read the inventory id from: $addOut" }
        $deviceId = $Matches[1]

        # Leave the row pending (asset_no empty) if the operator just presses Enter.
        while ($true) {
            $assetNo = (Read-Host "Asset no. (Enter to skip and record it later)").Trim()
            if (-not $assetNo) {
                Write-Host "Skipped. Close the job later: python deploy\edge_inventory.py set-asset $deviceId <asset_no>" -ForegroundColor Yellow
                break
            }
            $assetOut = (& $py.Source $Inventory "set-asset" $deviceId $assetNo 2>&1) -join "`n"
            if ($LASTEXITCODE -eq 0) { Write-Host $assetOut -ForegroundColor Green; break }
            Write-Host "Could not save asset no. '$assetNo' (already used?): $assetOut" -ForegroundColor Red
        }
    } catch {
        Write-Host "Inventory step failed: $($_.Exception.Message)" -ForegroundColor Yellow
        Write-Host "The install itself succeeded. Record the device by hand with deploy\edge_inventory.py (add, then set-asset)." -ForegroundColor Yellow
    }
}
