$ErrorActionPreference = 'Stop'

function Get-RequiredValue([string]$Name) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($value)) {
        throw "Required MSIX setting is missing: $Name"
    }
    return $value
}

function Escape-Xml([string]$Value) {
    return [System.Security.SecurityElement]::Escape($Value)
}

function Get-MakeAppxPath {
    $command = Get-Command 'MakeAppx.exe' -ErrorAction SilentlyContinue
    if ($null -ne $command) {
        return $command.Source
    }

    $programFilesX86 = [Environment]::GetEnvironmentVariable('ProgramFiles(x86)')
    $sdkRoot = Join-Path $programFilesX86 'Windows Kits\10\bin'
    $sdkVersions = @(Get-ChildItem -LiteralPath $sdkRoot -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '^\d+\.\d+\.\d+\.\d+$' } |
        Sort-Object { [version]$_.Name } -Descending)
    foreach ($sdkVersion in $sdkVersions) {
        $candidate = Join-Path $sdkVersion.FullName 'x64\MakeAppx.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return $candidate
        }
    }
    throw 'Windows SDK MakeAppx.exe was not found on the GitHub-hosted runner.'
}

$workspace = Get-RequiredValue 'GITHUB_WORKSPACE'
$runnerTemp = [IO.Path]::GetFullPath((Get-RequiredValue 'RUNNER_TEMP')).TrimEnd('\') + '\'
$workDir = [IO.Path]::GetFullPath((Get-RequiredValue 'MSIX_WORK_DIR'))
if (-not $workDir.StartsWith($runnerTemp, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'MSIX_WORK_DIR must be inside RUNNER_TEMP.'
}

$binaryDirectory = Get-RequiredValue 'MSIX_BINARY_DIR'
$packageVersion = Get-RequiredValue 'MSIX_PACKAGE_VERSION'
$expectedName = Get-RequiredValue 'MSIX_PACKAGE_NAME'
$expectedPublisher = Get-RequiredValue 'MSIX_PUBLISHER'
$publisherDisplayName = Get-RequiredValue 'MSIX_PUBLISHER_DISPLAY_NAME'
$applicationId = Get-RequiredValue 'MSIX_APPLICATION_ID'
$expectedArchitecture = Get-RequiredValue 'MSIX_PACKAGE_ARCHITECTURE'

if ($packageVersion -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
    throw 'MSIX_PACKAGE_VERSION must be a four-part numeric version.'
}
if ($expectedArchitecture -cne 'x64') {
    throw 'This workflow currently supports only the x64 Store package architecture.'
}
if ($applicationId -notmatch '^[A-Za-z0-9._-]{1,64}$') {
    throw 'MSIX_APPLICATION_ID must match the existing package Application Id and use only letters, digits, dot, underscore, or hyphen.'
}
if (-not (Test-Path -LiteralPath $binaryDirectory -PathType Container)) {
    throw "Tauri release binary directory does not exist: $binaryDirectory"
}

$tauriConfigPath = Join-Path $workspace 'src-tauri\tauri.conf.json'
$tauriConfig = [IO.File]::ReadAllText($tauriConfigPath) | ConvertFrom-Json
$binaryName = $tauriConfig.mainBinaryName
if ([string]::IsNullOrWhiteSpace($binaryName)) {
    $binaryName = $tauriConfig.productName
}
if ([string]::IsNullOrWhiteSpace($binaryName) -or $binaryName -match '[\\/:*?"<>|]') {
    throw 'Tauri mainBinaryName must be a valid Windows file name.'
}
$executableName = if ($binaryName.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) {
    $binaryName
} else {
    "$binaryName.exe"
}

$executables = @(Get-ChildItem -LiteralPath $binaryDirectory -File -Filter '*.exe')
if ($executables.Count -ne 1) {
    throw "Expected exactly one Tauri release executable in $binaryDirectory (found $($executables.Count))."
}

$packageRoot = Join-Path $workDir 'package'
$outputFile = Join-Path $workDir 'AuroraFlash.msix'
$unpackPath = Join-Path $workDir 'unpacked'
New-Item -ItemType Directory -Path $packageRoot -Force | Out-Null
Copy-Item -LiteralPath $executables[0].FullName -Destination (Join-Path $packageRoot $executableName)

$assetSource = Join-Path $workspace 'src-tauri\icons'
$assetsPath = Join-Path $packageRoot 'Assets'
New-Item -ItemType Directory -Path $assetsPath -Force | Out-Null
foreach ($assetName in @('Square150x150Logo.png', 'Square44x44Logo.png', 'StoreLogo.png')) {
    $sourceAsset = Join-Path $assetSource $assetName
    if (-not (Test-Path -LiteralPath $sourceAsset -PathType Leaf)) {
        throw "Required MSIX logo is missing: $sourceAsset"
    }
    Copy-Item -LiteralPath $sourceAsset -Destination (Join-Path $assetsPath $assetName)
}

$manifestText = @"
<?xml version="1.0" encoding="utf-8"?>
<Package xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10" xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10" xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities" IgnorableNamespaces="uap rescap">
  <Identity Name="$(Escape-Xml $expectedName)" Publisher="$(Escape-Xml $expectedPublisher)" Version="$(Escape-Xml $packageVersion)" ProcessorArchitecture="x64" />
  <Properties>
    <DisplayName>Aurora Flash</DisplayName>
    <PublisherDisplayName>$(Escape-Xml $publisherDisplayName)</PublisherDisplayName>
    <Logo>Assets\StoreLogo.png</Logo>
  </Properties>
  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.26100.0" />
  </Dependencies>
  <Resources>
    <Resource Language="ja-JP" />
  </Resources>
  <Applications>
    <Application Id="$(Escape-Xml $applicationId)" Executable="$(Escape-Xml $executableName)" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements DisplayName="Aurora Flash" Description="フラッシュ暗算。連続で表示される数字を計算するゲームです。" BackgroundColor="transparent" Square150x150Logo="Assets\Square150x150Logo.png" Square44x44Logo="Assets\Square44x44Logo.png" />
    </Application>
  </Applications>
  <Capabilities>
    <uap:Capability Name="internetClient" />
    <rescap:Capability Name="runFullTrust" />
  </Capabilities>
</Package>
"@
$manifestPath = Join-Path $packageRoot 'AppxManifest.xml'
[IO.File]::WriteAllText($manifestPath, $manifestText, [Text.UTF8Encoding]::new($false))

$makeAppxPath = Get-MakeAppxPath
& $makeAppxPath pack /d $packageRoot /p $outputFile /o
if ($LASTEXITCODE -ne 0) {
    throw "Windows SDK MakeAppx failed to package the MSIX (exit code $LASTEXITCODE)."
}
if (-not (Test-Path -LiteralPath $outputFile -PathType Leaf)) {
    throw 'MakeAppx completed without producing the expected MSIX file.'
}

if (Test-Path -LiteralPath $unpackPath) {
    Remove-Item -LiteralPath $unpackPath -Recurse -Force
}
& $makeAppxPath unpack /p $outputFile /d $unpackPath
if ($LASTEXITCODE -ne 0) {
    throw "Windows SDK MakeAppx could not validate the generated MSIX (exit code $LASTEXITCODE)."
}

$verifiedManifestPath = Join-Path $unpackPath 'AppxManifest.xml'
if (-not (Test-Path -LiteralPath $verifiedManifestPath -PathType Leaf)) {
    throw 'Generated MSIX does not contain AppxManifest.xml.'
}
$manifest = [System.Xml.XmlDocument]::new()
$manifest.Load($verifiedManifestPath)
$identity = $manifest.SelectSingleNode("/*[local-name()='Package']/*[local-name()='Identity']")
if ($null -eq $identity) {
    throw 'Generated MSIX manifest does not contain a Package Identity.'
}
if ($identity.GetAttribute('Name') -cne $expectedName) {
    throw 'Generated MSIX identity name does not match MSIX_PACKAGE_NAME.'
}
if ($identity.GetAttribute('Publisher') -cne $expectedPublisher) {
    throw 'Generated MSIX publisher does not match MSIX_PUBLISHER.'
}
if ($identity.GetAttribute('Version') -cne $packageVersion) {
    throw 'Generated MSIX version does not match the GitHub Release version.'
}
if ($identity.GetAttribute('ProcessorArchitecture') -cne $expectedArchitecture) {
    throw 'Generated MSIX architecture does not match MSIX_PACKAGE_ARCHITECTURE.'
}
$application = $manifest.SelectSingleNode("/*[local-name()='Package']/*[local-name()='Applications']/*[local-name()='Application']")
if ($null -eq $application -or $application.GetAttribute('Id') -cne $applicationId) {
    throw 'Generated MSIX application ID does not match MSIX_APPLICATION_ID.'
}
if ($application.GetAttribute('Executable') -cne $executableName) {
    throw 'Generated MSIX executable does not match the staged Tauri executable.'
}
if (-not (Test-Path -LiteralPath (Join-Path $unpackPath $executableName) -PathType Leaf)) {
    throw 'Generated MSIX does not contain the executable referenced by its manifest.'
}
foreach ($assetName in @('Square150x150Logo.png', 'Square44x44Logo.png', 'StoreLogo.png')) {
    if (-not (Test-Path -LiteralPath (Join-Path $unpackPath "Assets\$assetName") -PathType Leaf)) {
        throw "Generated MSIX does not contain the required logo: $assetName"
    }
}

$outputPath = Get-RequiredValue 'GITHUB_OUTPUT'
[IO.File]::AppendAllText($outputPath, "package_version=$packageVersion`n", [Text.UTF8Encoding]::new($false))
Write-Host "Validated MSIX identity, application ID, and version $packageVersion (x64)."