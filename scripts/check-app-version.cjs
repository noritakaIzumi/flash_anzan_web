const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const configurationFiles = ['package.json', 'npm-shrinkwrap.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']
const projectRoot = path.resolve(__dirname, '..')
const exactVersionPattern =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function parseJsonConfiguration(configurations, fileName, errors) {
    const source = configurations[fileName]
    if (typeof source !== 'string') {
        errors.push(`${fileName}: configuration is missing`)
        return undefined
    }

    try {
        return JSON.parse(source)
    } catch (error) {
        errors.push(`${fileName}: could not be parsed (${error.message})`)
        return undefined
    }
}

function parseTomlSections(source, fileName, errors) {
    if (typeof source !== 'string') {
        errors.push(`${fileName}: configuration is missing`)
        return []
    }

    const sections = []
    let currentSection
    for (const [index, line] of source.split(/\r?\n/).entries()) {
        const header = line.match(/^\s*(\[\[([^\]]+)\]\]|\[([^\]]+)\])\s*(?:#.*)?$/)
        if (header != null) {
            if (currentSection != null) {
                sections.push(currentSection)
            }
            currentSection = {
                name: (header[2] ?? header[3]).trim(),
                array: header[2] != null,
                lines: [],
            }
        } else if (/^\s*\[/.test(line)) {
            errors.push(`${fileName}:${index + 1}: invalid TOML section header`)
            return []
        } else if (currentSection != null) {
            currentSection.lines.push(line)
        }
    }
    if (currentSection != null) {
        sections.push(currentSection)
    }
    return sections
}

function getTomlStringAssignment(section, key) {
    const assignmentPattern = new RegExp(`^\\s*${key}\\s*=`)
    const assignments = section.lines.filter((line) => assignmentPattern.test(line))
    if (assignments.length !== 1) {
        return { count: assignments.length, value: undefined }
    }

    const value = assignments[0].replace(assignmentPattern, '').trim()
    const match = value.match(/^(["'])([^"']*)\1\s*(?:#.*)?$/)
    return { count: 1, value: match?.[2] }
}

function getCargoManifestVersion(source, errors) {
    const sections = parseTomlSections(source, 'src-tauri/Cargo.toml', errors)
    const packageSections = sections.filter((section) => section.name === 'package' && !section.array)
    if (packageSections.length !== 1) {
        errors.push(`src-tauri/Cargo.toml: expected exactly one [package] section (found ${packageSections.length})`)
        return undefined
    }

    const version = getTomlStringAssignment(packageSections[0], 'version')
    if (version.count !== 1 || typeof version.value !== 'string') {
        errors.push('src-tauri/Cargo.toml: [package] must contain exactly one valid version string')
        return undefined
    }
    return version.value
}

function getCargoLockVersion(source, errors) {
    const sections = parseTomlSections(source, 'src-tauri/Cargo.lock', errors)
    const packageSections = sections.filter((section) => section.name === 'package' && section.array)
    const auroraFlashPackages = packageSections.filter(
        (section) => getTomlStringAssignment(section, 'name').value === 'aurora-flash'
    )
    if (auroraFlashPackages.length !== 1) {
        errors.push(
            `src-tauri/Cargo.lock: expected exactly one aurora-flash package entry (found ${auroraFlashPackages.length})`
        )
        return undefined
    }

    const version = getTomlStringAssignment(auroraFlashPackages[0], 'version')
    if (version.count !== 1 || typeof version.value !== 'string') {
        errors.push('src-tauri/Cargo.lock: aurora-flash package must contain exactly one valid version string')
        return undefined
    }
    return version.value
}

function validateConfigurations(configurations) {
    const errors = []
    const packageJson = parseJsonConfiguration(configurations, 'package.json', errors)
    const shrinkwrap = parseJsonConfiguration(configurations, 'npm-shrinkwrap.json', errors)
    const packageVersion = packageJson?.version
    const hasExactVersion = typeof packageVersion === 'string' && exactVersionPattern.test(packageVersion)
    if (!hasExactVersion) {
        errors.push(
            `package.json: version must be an exact application version (found ${packageVersion ?? 'missing'})`
        )
    }

    const versions = [
        ['npm-shrinkwrap.json: version', shrinkwrap?.version],
        ['npm-shrinkwrap.json: packages[""].version', shrinkwrap?.packages?.['']?.version],
        [
            'src-tauri/Cargo.toml: [package].version',
            getCargoManifestVersion(configurations['src-tauri/Cargo.toml'], errors),
        ],
        [
            'src-tauri/Cargo.lock: aurora-flash package version',
            getCargoLockVersion(configurations['src-tauri/Cargo.lock'], errors),
        ],
    ]
    if (hasExactVersion) {
        for (const [location, version] of versions) {
            if (version !== packageVersion) {
                errors.push(`${location} must match package.json (${packageVersion}; found ${version ?? 'missing'})`)
            }
        }
    }
    return errors
}

function readConfigurations(root, staged) {
    const errors = []
    const configurations = {}
    for (const fileName of configurationFiles) {
        try {
            configurations[fileName] = staged
                ? execFileSync('git', ['show', `:${fileName}`], { cwd: root, encoding: 'utf8' })
                : fs.readFileSync(path.join(root, fileName), 'utf8')
        } catch (error) {
            const source = staged ? 'Git index' : 'working tree'
            errors.push(`${fileName}: could not read from ${source} (${error.message})`)
        }
    }
    return { configurations, errors }
}

function checkAppVersion({ root = projectRoot, staged = false } = {}) {
    const { configurations, errors } = readConfigurations(root, staged)
    return errors.length > 0 ? errors : validateConfigurations(configurations)
}

function parseArguments(args) {
    let root = projectRoot
    let staged = false
    for (let index = 0; index < args.length; index += 1) {
        if (args[index] === '--staged') {
            staged = true
        } else if (args[index] === '--root' && args[index + 1] != null) {
            root = path.resolve(args[index + 1])
            index += 1
        } else {
            throw new Error(`Unknown or incomplete argument: ${args[index]}`)
        }
    }
    return { root, staged }
}

if (require.main === module) {
    try {
        const errors = checkAppVersion(parseArguments(process.argv.slice(2)))
        if (errors.length > 0) {
            console.error(`Application version settings are inconsistent:\n- ${errors.join('\n- ')}`)
            process.exitCode = 1
        } else {
            console.log('Application version settings are consistent.')
        }
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}

module.exports = { validateConfigurations }
