const fs = require('node:fs')

const versionPartPattern = /^(0|[1-9]\d*)$/

function parsePackageVersion(value, partCount, label) {
    if (typeof value !== 'string') {
        throw new Error(`${label} must be a ${partCount}-part numeric version`)
    }

    const parts = value.split('.')
    if (parts.length !== partCount || parts.some((part) => !versionPartPattern.test(part) || Number(part) > 65535)) {
        throw new Error(`${label} must be a ${partCount}-part numeric version with components from 0 to 65535`)
    }
    return parts.map(Number)
}

function compareVersions(left, right) {
    for (let index = 0; index < left.length; index += 1) {
        if (left[index] !== right[index]) {
            return left[index] - right[index]
        }
    }
    return 0
}

function validateRelease(release, baselineVersion, applicationVersion) {
    if (release == null || typeof release !== 'object') {
        throw new Error('GitHub release payload is missing')
    }
    if (release.draft !== false || release.prerelease !== false) {
        throw new Error('Only published, stable GitHub Releases can be submitted to Microsoft Store')
    }
    if (
        typeof release.tag_name !== 'string' ||
        !/^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(release.tag_name)
    ) {
        throw new Error('Release tag must use the exact stable format vMAJOR.MINOR.PATCH')
    }
    if (applicationVersion !== release.tag_name.slice(1)) {
        throw new Error('Release tag version must match the application version in the tagged source')
    }

    const releaseVersion = parsePackageVersion(release.tag_name.slice(1) + '.0', 4, 'Release tag version')
    const baseline = parsePackageVersion(baselineVersion, 4, 'MSIX_BASE_VERSION')
    if (compareVersions(releaseVersion, baseline) <= 0) {
        throw new Error(`Store package version ${releaseVersion.join('.')} must be greater than ${baseline.join('.')}`)
    }

    const msiAssets = Array.isArray(release.assets)
        ? release.assets.filter(
              (asset) => typeof asset?.name === 'string' && asset.name.toLowerCase().endsWith('.msi')
          )
        : []
    if (msiAssets.length !== 1) {
        throw new Error(`Expected exactly one MSI asset in the published release (found ${msiAssets.length})`)
    }

    const [msiAsset] = msiAssets
    if (
        !Number.isSafeInteger(msiAsset.id) ||
        msiAsset.id <= 0 ||
        !Number.isSafeInteger(msiAsset.size) ||
        msiAsset.size <= 0
    ) {
        throw new Error('The release MSI asset is missing a valid ID or size')
    }
    if (msiAsset.state !== 'uploaded') {
        throw new Error('The release MSI asset has not finished uploading')
    }

    return {
        packageVersion: releaseVersion.join('.'),
        msiAssetId: msiAsset.id,
        msiAssetSize: msiAsset.size,
    }
}

function main() {
    const eventPath = process.env.GITHUB_EVENT_PATH
    const outputPath = process.env.GITHUB_OUTPUT
    if (typeof eventPath !== 'string' || typeof outputPath !== 'string') {
        throw new Error('GITHUB_EVENT_PATH and GITHUB_OUTPUT are required')
    }

    const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'))
    const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'))
    const result = validateRelease(event.release, process.env.MSIX_BASE_VERSION, packageJson.version)
    fs.appendFileSync(
        outputPath,
        `package_version=${result.packageVersion}\nmsi_asset_id=${result.msiAssetId}\nmsi_asset_size=${result.msiAssetSize}\n`
    )
    console.log(`Validated release ${event.release.tag_name}; MSIX package version ${result.packageVersion}.`)
}

if (require.main === module) {
    try {
        main()
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}

module.exports = { validateRelease }
