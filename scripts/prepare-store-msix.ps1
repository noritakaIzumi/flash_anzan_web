$ErrorActionPreference = 'Stop'

function Get-RequiredValue([string]$Name) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrWhiteSpace($value)) {
        throw "Required MSIX setting is missing: $Name"
    }
    return $value
}

function Get-DirectElement([System.Xml.XmlElement]$Parent, [string]$Name) {
    $matches = @($Parent.SelectNodes("./*[local-name()='$Name']"))
    if ($matches.Count -ne 1) {
        throw "The MSIX conversion template must contain exactly one $Name element."
    }
    return $matches[0]
}

$workDir = Get-RequiredValue 'MSIX_WORK_DIR'
$sourceMsi = Get-RequiredValue 'MSIX_SOURCE_MSI'
$outputFile = Get-RequiredValue 'MSIX_OUTPUT_FILE'
$templateBase64 = Get-RequiredValue 'MSIX_CONVERSION_TEMPLATE_BASE64'
$packageVersion = Get-RequiredValue 'MSIX_PACKAGE_VERSION'
$expectedName = Get-RequiredValue 'MSIX_PACKAGE_NAME'
$expectedPublisher = Get-RequiredValue 'MSIX_PUBLISHER'
$expectedArchitecture = Get-RequiredValue 'MSIX_PACKAGE_ARCHITECTURE'

if (-not (Test-Path -LiteralPath $sourceMsi -PathType Leaf)) {
    throw "Release MSI was not downloaded: $sourceMsi"
}
if ($workDir -notlike 'C:\msix-work\*') {
    throw 'MSIX_WORK_DIR must be under C:\msix-work to keep packaging paths predictable.'
}
if ($packageVersion -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
    throw 'MSIX_PACKAGE_VERSION must be a four-part numeric version.'
}
if ($expectedArchitecture -notin @('x86', 'x64', 'arm64', 'neutral')) {
    throw 'MSIX_PACKAGE_ARCHITECTURE must be x86, x64, arm64, or neutral.'
}

New-Item -ItemType Directory -Path $workDir -Force | Out-Null
$templatePath = Join-Path $workDir 'conversion-template.xml'
$unpackPath = Join-Path $workDir 'unpacked'

try {
    $templateBytes = [Convert]::FromBase64String($templateBase64)
    $templateText = [System.Text.Encoding]::UTF8.GetString($templateBytes)
} catch {
    throw 'MSIX_CONVERSION_TEMPLATE_BASE64 is not valid base64-encoded UTF-8 XML.'
}

$template = [System.Xml.XmlDocument]::new()
$template.PreserveWhitespace = $false
try {
    $template.LoadXml($templateText)
} catch {
    throw 'MSIX conversion template is not valid XML.'
}
if ($template.DocumentElement.LocalName -ne 'MsixPackagingToolTemplate') {
    throw 'MSIX conversion template has an unexpected root element.'
}

$root = $template.DocumentElement
$installer = Get-DirectElement $root 'Installer'
$saveLocation = Get-DirectElement $root 'SaveLocation'
$templateOutputPath = Join-Path $workDir 'updated-conversion-template.xml'
$packageInformation = Get-DirectElement $root 'PackageInformation'
$settings = @($root.SelectNodes("./*[local-name()='Settings']"))
$virtualMachines = @($root.SelectNodes("./*[local-name()='VirtualMachine']"))
$remoteMachines = @($root.SelectNodes("./*[local-name()='RemoteMachine']"))
if ($settings.Count -gt 1 -or $virtualMachines.Count -gt 1 -or $remoteMachines.Count -gt 1 -or ($virtualMachines.Count -gt 0 -and $remoteMachines.Count -gt 0)) {
    throw 'The conversion template contains duplicate or conflicting settings or conversion machines.'
}

if ($packageInformation.GetAttribute('PackageName') -cne $expectedName) {
    throw 'Template PackageName does not match MSIX_PACKAGE_NAME.'
}
if ($packageInformation.GetAttribute('PublisherName') -cne $expectedPublisher) {
    throw 'Template PublisherName does not match MSIX_PUBLISHER.'
}

$installer.SetAttribute('Path', $sourceMsi)
$saveLocation.SetAttribute('PackagePath', $outputFile)
if ($saveLocation.HasAttribute('TemplatePath')) {
    $saveLocation.SetAttribute('TemplatePath', $templateOutputPath)
}
$packageInformation.SetAttribute('Version', $packageVersion)
if ($settings.Count -eq 1) {
    $settings[0].SetAttribute('AllowPromptForPassword', 'false')
    $settings[0].SetAttribute('EnforceMicrosoftStoreVersioningRequirements', 'true')
}
[System.IO.File]::WriteAllText($templatePath, $template.OuterXml, [System.Text.UTF8Encoding]::new($false))

$mpt = Get-Command 'MsixPackagingTool.exe' -ErrorAction Stop
$mptArguments = @('create-package', '--template', $templatePath, '-v')
if (-not [string]::IsNullOrWhiteSpace($env:MSIX_CONVERSION_MACHINE_PASSWORD)) {
    if ($virtualMachines.Count -eq 1) {
        $mptArguments += @('--virtualMachinePassword', $env:MSIX_CONVERSION_MACHINE_PASSWORD)
    } elseif ($remoteMachines.Count -eq 1) {
        $mptArguments += @('--machinePassword', $env:MSIX_CONVERSION_MACHINE_PASSWORD)
    } else {
        throw 'MSIX_CONVERSION_MACHINE_PASSWORD was set, but the template does not specify a VM or remote machine.'
    }
}
& $mpt.Source @mptArguments
if ($LASTEXITCODE -ne 0) {
    throw "MSIX Packaging Tool conversion failed with exit code $LASTEXITCODE."
}
if (-not (Test-Path -LiteralPath $outputFile -PathType Leaf)) {
    throw 'MSIX Packaging Tool completed without producing the expected MSIX file.'
}

$makeAppx = Get-Command 'MakeAppx.exe' -ErrorAction Stop
if (Test-Path -LiteralPath $unpackPath) {
    Remove-Item -LiteralPath $unpackPath -Recurse -Force
}
& $makeAppx.Source unpack /p $outputFile /d $unpackPath
if ($LASTEXITCODE -ne 0) {
    throw "Windows SDK MakeAppx could not unpack the generated MSIX (exit code $LASTEXITCODE)."
}

$manifestPath = Join-Path $unpackPath 'AppxManifest.xml'
if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) {
    throw 'Generated MSIX does not contain AppxManifest.xml.'
}
$manifest = [System.Xml.XmlDocument]::new()
$manifest.Load($manifestPath)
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

Write-Host "Validated MSIX identity and version $packageVersion ($expectedArchitecture)."