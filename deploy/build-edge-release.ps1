param(
    [Parameter(Mandatory=$true)][string]$NativeBinary,
    [Parameter(Mandatory=$true)][string]$RuntimeFingerprint,
    [Parameter(Mandatory=$true)][string]$PublicKeyFile,
    [Parameter(Mandatory=$true)][string]$PrivateKeyFile,
    [Parameter(Mandatory=$true)][string]$OutputDirectory
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$manifest = Get-Content (Join-Path $root 'platform-version.yaml') -Raw
$releaseVersion = [regex]::Match($manifest, '(?m)^  edge_agent: ([0-9]+\.[0-9]+\.[0-9]+)\s*$').Groups[1].Value
if (!$releaseVersion) { throw 'Missing Edge release version' }
$publicKey = (Get-Content -LiteralPath $PublicKeyFile -Raw).Trim()
if ([Convert]::FromBase64String($publicKey).Length -ne 32) { throw 'Invalid Ed25519 public key' }
$privatePath = (Resolve-Path -LiteralPath $PrivateKeyFile).Path
$nativePath = (Resolve-Path -LiteralPath $NativeBinary).Path
$publicPath = (Resolve-Path -LiteralPath $PublicKeyFile).Path
$out = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $out) { throw 'Use a fresh output directory; releases are immutable' }
New-Item -ItemType Directory -Path $out | Out-Null
$candidate = Join-Path $out 'edge-agent'
$bundle = Join-Path $out "edge-bundle-$releaseVersion.tar.gz"
$priorGoos, $priorGoarch, $priorCgo = $env:GOOS, $env:GOARCH, $env:CGO_ENABLED
try {
    $env:GOOS='linux'; $env:GOARCH='arm64'; $env:CGO_ENABLED='0'
    Push-Location (Join-Path $root 'edge-agent')
    try {
        & go build -trimpath -ldflags "-s -w -X main.version=$releaseVersion -X main.updatePublicKey=$publicKey" -o $candidate .
        if ($LASTEXITCODE -ne 0) { throw 'Agent build failed' }
    } finally { Pop-Location }
} finally { $env:GOOS=$priorGoos; $env:GOARCH=$priorGoarch; $env:CGO_ENABLED=$priorCgo }
Push-Location (Join-Path $root 'ai-service')
try {
    & go run ./cmd/edge-release pack --agent $candidate --native $nativePath --version $releaseVersion --fingerprint $RuntimeFingerprint --private-key $privatePath --out $bundle
    if ($LASTEXITCODE -ne 0) { throw 'Bundle signing failed' }
    & go run ./cmd/edge-release verify --public-key $publicPath --bundle $bundle --signature "$bundle.sig"
    if ($LASTEXITCODE -ne 0) { throw 'Signing key does not match the supplied public key' }
} finally { Pop-Location }
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'bootstrap-edge-updates.sh') -Destination $out
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'edge-agent-update-guard.sh') -Destination $out
Write-Output "Signed release prepared in $out. Bootstrap verifier must be delivered over a trusted channel."
