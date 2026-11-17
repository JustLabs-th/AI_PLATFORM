[CmdletBinding()]
param(
    [ValidateSet("all", "ai-service", "frontend", "ai-worker", "edge-agent")]
    [string]$Component = "all",
    [string]$Config,
    [string]$Version,
    [switch]$Execute,
    [switch]$SkipBuild,
    [switch]$SkipPush
)

$ErrorActionPreference = "Stop"
$Config = if ($Config) { $Config } else { Join-Path $PSScriptRoot "config.psd1" }
$workspace = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path

if (-not (Test-Path -LiteralPath $Config)) {
    throw "Deployment config not found: $Config. Copy deploy/config.example.psd1 to deploy/config.psd1 and edit it."
}
$settings = Import-PowerShellDataFile -LiteralPath $Config

function Get-ManifestComponentVersions([string]$Path) {
    $versions = @{}
    $insideComponents = $false
    foreach ($line in (Get-Content -LiteralPath $Path)) {
        if ($line -match '^components:\s*$') { $insideComponents = $true; continue }
        if ($insideComponents -and $line -match '^\S') { break }
        if ($insideComponents -and $line -match '^\s{2}(frontend|ai_service|ai_worker|edge_agent):\s*(\S+)\s*$') {
            $versions[$Matches[1]] = $Matches[2]
        }
    }
    foreach ($name in @('frontend', 'ai_service', 'ai_worker', 'edge_agent')) {
        if (-not $versions.ContainsKey($name)) { throw "components.$name is missing from platform-version.yaml" }
    }
    return $versions
}

$manifestVersions = Get-ManifestComponentVersions (Join-Path $workspace "platform-version.yaml")
$componentVersions = @{
    "ai-service" = $manifestVersions.ai_service
    "frontend" = $manifestVersions.frontend
    "ai-worker" = $manifestVersions.ai_worker
    "edge-agent" = $manifestVersions.edge_agent
}
if ($Version) {
    foreach ($name in @($componentVersions.Keys)) { $componentVersions[$name] = $Version }
}
foreach ($name in $componentVersions.Keys) {
    if ($componentVersions[$name] -notmatch "^[0-9]+\.[0-9]+\.[0-9]+(?:[-+][0-9A-Za-z.-]+)?$") {
        throw "Version for $name must be SemVer, got: $($componentVersions[$name])"
    }
}

$selected = if ($Component -eq "all") {
    @("ai-service", "frontend", "ai-worker", "edge-agent")
} else {
    @($Component)
}

$requiredCommands = @()
if ("edge-agent" -in $selected) {
    $requiredCommands += "go"
}
if (@("ai-service", "ai-worker", "frontend") | Where-Object { $_ -in $selected }) {
    $requiredCommands += @("docker", "ssh", "scp")
}
foreach ($command in ($requiredCommands | Select-Object -Unique)) {
    if (-not (Get-Command $command -ErrorAction SilentlyContinue)) {
        throw "Required command is not installed or not on PATH: $command"
    }
}

function Format-Command([string[]]$Parts) {
    return ($Parts | ForEach-Object {
        if ($_ -match "[\s'`"]") { "'" + ($_ -replace "'", "''") + "'" } else { $_ }
    }) -join " "
}

function Invoke-Step {
    param(
        [string]$Title,
        [string]$File,
        [string[]]$Arguments,
        [string]$WorkingDirectory = $workspace,
        [switch]$Mutates
    )
    Write-Host "[$Title] $(Format-Command (@($File) + $Arguments))" -ForegroundColor Cyan
    if ($Mutates -and -not $Execute) {
        Write-Host "  DRY-RUN: skipped (pass -Execute to run)" -ForegroundColor Yellow
        return
    }
    Push-Location $WorkingDirectory
    try {
        & $File @Arguments
        if ($LASTEXITCODE -ne 0) {
            throw "$Title failed with exit code $LASTEXITCODE"
        }
    } finally {
        Pop-Location
    }
}

function Require-Setting([object]$Value, [string]$Name) {
    if ([string]::IsNullOrWhiteSpace([string]$Value) -or [string]$Value -match "change-me|x\.x\.x\.x") {
        throw "Missing deployment setting: $Name"
    }
}

$registry = ([string]$settings.Registry).TrimEnd("/")
$namespace = ([string]$settings.Namespace).Trim("/")
Require-Setting $registry "Registry"
Require-Setting $namespace "Namespace"

$images = @{
    "ai-service" = "$registry/$namespace/ai-service:$($componentVersions['ai-service'])"
    "frontend"   = "$registry/$namespace/ai-frontend-v2:$($componentVersions['frontend'])"
    "ai-worker"  = "$registry/$namespace/ai-worker:$($componentVersions['ai-worker'])"
}

function Build-And-Push([string]$Name, [string]$Context, [string[]]$BuildArgs = @()) {
    $image = $images[$Name]
    if (-not $SkipBuild) {
        Invoke-Step -Title "build $Name" -File "docker" `
            -Arguments (@("build", "-t", $image) + $BuildArgs + @(".")) `
            -WorkingDirectory (Join-Path $workspace $Context)
    }
    if (-not $SkipPush) {
        Invoke-Step -Title "push $Name" -File "docker" -Arguments @("push", $image) -Mutates
    }
}

function Deploy-PlatformService([string]$Service) {
    $target = "$($settings.Platform.User)@$($settings.Platform.Host)"
    Require-Setting $settings.Platform.Host "Platform.Host"
    Require-Setting $settings.Platform.User "Platform.User"
    Require-Setting $settings.Platform.RemoteDir "Platform.RemoteDir"

    if ($Service -eq "ai-service") {
        $publicKeyPath = Join-Path $workspace "secrets/edge-agent-signing.pub"
        if (-not (Test-Path -LiteralPath $publicKeyPath)) { throw "Missing Edge signing public key: $publicKeyPath" }
        $publicKey = (Get-Content -LiteralPath $publicKeyPath -Raw).Trim()
        try { $publicBytes = [Convert]::FromBase64String($publicKey) } catch { throw "Invalid Edge signing public key" }
        if ($publicBytes.Length -ne 32) { throw "Invalid Edge signing public key" }
        Invoke-Step -Title "upload Edge release public key" -File "scp" -Arguments @(
            $publicKeyPath, "${target}:$($settings.Platform.RemoteDir)/.edge-update-public-key.tmp"
        ) -Mutates
        Invoke-Step -Title "upload Edge key installer" -File "scp" -Arguments @(
            (Join-Path $PSScriptRoot "set-edge-update-key.py"), "${target}:$($settings.Platform.RemoteDir)/set-edge-update-key.py"
        ) -Mutates
        $remoteKeySetup = "cd '$($settings.Platform.RemoteDir)' && python3 set-edge-update-key.py .edge-update-public-key.tmp .env && rm .edge-update-public-key.tmp set-edge-update-key.py"
        Invoke-Step -Title "configure Edge release public key" -File "ssh" -Arguments @($target, $remoteKeySetup) -Mutates
    }

    Invoke-Step -Title "prepare platform directory" -File "ssh" -Arguments @(
        $target, "mkdir -p '$($settings.Platform.RemoteDir)'"
    ) -Mutates
    Invoke-Step -Title "upload platform compose" -File "scp" -Arguments @(
        (Join-Path $workspace "ai-service/docker-compose.prod.yml"),
        "${target}:$($settings.Platform.RemoteDir)/docker-compose.prod.yml"
    ) -Mutates

    $envPrefix = "AI_SERVICE_IMAGE='$($images["ai-service"])'"
    $migrationStep = if ($Service -eq "ai-service") {
        " && docker run --rm --env-file .env --entrypoint ./migrate '$($images['ai-service'])'"
    } else { "" }
    $remoteSteps = @()
    if (-not $SkipPush) { $remoteSteps += "docker compose -f docker-compose.prod.yml pull $Service" }
    if ($Service -eq "ai-service") { $remoteSteps += "docker run --rm --env-file .env --entrypoint ./migrate '$($images['ai-service'])'" }
    $remoteSteps += "$envPrefix docker compose -f docker-compose.prod.yml up -d --no-deps $Service"
    $remote = "cd '$($settings.Platform.RemoteDir)' && " + ($remoteSteps -join " && ")
    Invoke-Step -Title "deploy $Service" -File "ssh" -Arguments @($target, $remote) -Mutates
}

function Deploy-FrontendService {
    $target = "$($settings.Frontend.User)@$($settings.Frontend.Host)"
    Require-Setting $settings.Frontend.Host "Frontend.Host"
    Require-Setting $settings.Frontend.User "Frontend.User"
    Require-Setting $settings.Frontend.RemoteDir "Frontend.RemoteDir"

    Invoke-Step -Title "upload frontend compose" -File "scp" -Arguments @(
        (Join-Path $workspace "deploy/frontend-v2/docker-compose.yml"),
        "${target}:$($settings.Frontend.RemoteDir)/docker-compose.yml"
    ) -Mutates
    $pullStep = if ($SkipPush) { "" } else { "FRONTEND_IMAGE='$($images["frontend"])' docker compose pull frontend-v2 && " }
    $remote = "cd '$($settings.Frontend.RemoteDir)' && $pullStep FRONTEND_IMAGE='$($images["frontend"])' docker compose up -d --no-deps frontend-v2"
    Invoke-Step -Title "deploy frontend" -File "ssh" -Arguments @($target, $remote) -Mutates
}

function Deploy-Worker {
    $workers = if ($settings.Workers) { @($settings.Workers) } elseif ($settings.Worker) { @($settings.Worker) } else { @() }
    if ($workers.Count -eq 0) {
        throw "Missing deployment setting: Workers"
    }

    foreach ($worker in $workers) {
        $name = if ($worker.Name) { [string]$worker.Name } else { [string]$worker.Host }
        $target = "$($worker.User)@$($worker.Host)"
        Require-Setting $worker.Host "Workers[$name].Host"
        Require-Setting $worker.User "Workers[$name].User"
        Require-Setting $worker.RemoteDir "Workers[$name].RemoteDir"

        Invoke-Step -Title "prepare worker directory ($name)" -File "ssh" -Arguments @(
            $target, "mkdir -p '$($worker.RemoteDir)'"
        ) -Mutates
        Invoke-Step -Title "upload worker compose ($name)" -File "scp" -Arguments @(
            (Join-Path $workspace "ai-worker/python-worker/docker-compose.yml"),
            "${target}:$($worker.RemoteDir)/docker-compose.yml"
        ) -Mutates
        $remote = "cd '$($worker.RemoteDir)' && WORKER_IMAGE='$($images["ai-worker"])' docker compose pull python-worker && WORKER_IMAGE='$($images["ai-worker"])' docker compose up -d --no-deps python-worker"
        Invoke-Step -Title "deploy ai-worker ($name)" -File "ssh" -Arguments @($target, $remote) -Mutates
    }
}

function Build-EdgeArtifact {
    $artifactDir = Join-Path $workspace "artifacts"
    $edgeVersion = $componentVersions["edge-agent"]
    $artifact = Join-Path $artifactDir "edge-agent-linux-arm64-$edgeVersion"
    if (-not $SkipBuild) {
        New-Item -ItemType Directory -Force -Path $artifactDir | Out-Null
        $oldCgo = $env:CGO_ENABLED
        $oldOs = $env:GOOS
        $oldArch = $env:GOARCH
        try {
            $env:CGO_ENABLED = "0"
            $env:GOOS = "linux"
            $env:GOARCH = "arm64"
            Invoke-Step -Title "build edge-agent" -File "go" `
                -Arguments @("build", "-trimpath", "-ldflags=-s -w -X main.version=$edgeVersion", "-o", $artifact, ".") `
                -WorkingDirectory (Join-Path $workspace "edge-agent")
        } finally {
            $env:CGO_ENABLED = $oldCgo
            $env:GOOS = $oldOs
            $env:GOARCH = $oldArch
        }
    }
    if (-not (Test-Path -LiteralPath $artifact)) {
        throw "Edge artifact not found: $artifact"
    }
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $artifact).Hash.ToLowerInvariant()
    Set-Content -LiteralPath "$artifact.sha256" -Value "$hash  $(Split-Path -Leaf $artifact)"
    Write-Host "Edge artifact ready for manual deployment:" -ForegroundColor Green
    Write-Host "  $artifact"
    Write-Host "  SHA256: $hash"
}

$versionSummary = ($selected | ForEach-Object { "$_=$($componentVersions[$_])" }) -join ", "
Write-Host "Component versions: $versionSummary" -ForegroundColor Green
if (-not $Execute) {
    Write-Host "DRY-RUN mode. Builds/checks run locally; push and remote mutations are skipped." -ForegroundColor Yellow
}

if ("ai-service" -in $selected) {
    Build-And-Push "ai-service" "ai-service" @("--build-arg", "APP_VERSION=$($componentVersions['ai-service'])")
    Deploy-PlatformService "ai-service"
}
if ("ai-worker" -in $selected) {
    Build-And-Push "ai-worker" "ai-worker/python-worker" @("--build-arg", "APP_VERSION=$($componentVersions['ai-worker'])")
    Deploy-Worker
}
if ("edge-agent" -in $selected) {
    Build-EdgeArtifact
}
if ("frontend" -in $selected) {
    Require-Setting $settings.Platform.ApiBaseUrl "Platform.ApiBaseUrl"
    $apiBase = $settings.Platform.ApiBaseUrl
    Build-And-Push "frontend" "frontend-v2" @("--build-arg", "NEXT_PUBLIC_AI_API_BASE_URL=$apiBase", "--build-arg", "NEXT_PUBLIC_APP_VERSION=$($componentVersions['frontend'])")
    Deploy-FrontendService
}

if ($Execute) {
    if ("ai-service" -in $selected -and $settings.Platform.HealthUrl) {
        Invoke-Step -Title "AI Service health" -File "curl.exe" -Arguments @("-k", "-f", "-sS", $settings.Platform.HealthUrl)
    }
    if ("frontend" -in $selected -and $settings.Frontend.FrontendUrl) {
        $target = "$($settings.Frontend.User)@$($settings.Frontend.Host)"
        $healthCommand = 'for attempt in $(seq 1 30); do curl -f -sS -o /dev/null http://127.0.0.1:3002/ && exit 0; sleep 1; done; exit 1'
        Invoke-Step -Title "frontend upstream health" -File "ssh" -Arguments @(
            $target, $healthCommand
        )
    }
}

Write-Host "Deployment workflow completed." -ForegroundColor Green
