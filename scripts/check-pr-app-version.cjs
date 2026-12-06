const fs = require('node:fs')
const path = require('node:path')

const exactVersionPattern =
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

function parsePackageVersion(source, label, errors) {
    if (typeof source !== 'string') {
        errors.push(`${label}: package.json is missing`)
        return undefined
    }

    let packageJson
    try {
        packageJson = JSON.parse(source)
    } catch (error) {
        errors.push(`${label}: package.json could not be parsed (${error.message})`)
        return undefined
    }

    const version = packageJson?.version
    if (typeof version !== 'string' || !exactVersionPattern.test(version)) {
        errors.push(
            `${label}: package.json version must be an exact application version (found ${version ?? 'missing'})`
        )
        return undefined
    }
    return version
}

function validatePackageVersions(configurations) {
    const errors = []
    const baseVersion = parsePackageVersion(configurations.base, 'main', errors)
    const headVersion = parsePackageVersion(configurations.head, 'pull request', errors)

    if (baseVersion != null && headVersion != null && baseVersion === headVersion) {
        errors.push(`Application version must differ from main for a pull request (both are ${baseVersion})`)
    }
    return errors
}

function readPackageConfigurations({ baseRoot, headRoot }) {
    const errors = []
    const configurations = {}
    for (const [label, root] of [
        ['base', baseRoot],
        ['head', headRoot],
    ]) {
        try {
            configurations[label] = fs.readFileSync(path.join(root, 'package.json'), 'utf8')
        } catch (error) {
            const branch = label === 'base' ? 'main' : 'pull request'
            errors.push(`${branch}: could not read package.json (${error.message})`)
        }
    }
    return { configurations, errors }
}

function checkPullRequestAppVersion({ baseRoot, headRoot }) {
    const { configurations, errors } = readPackageConfigurations({ baseRoot, headRoot })
    return errors.length > 0 ? errors : validatePackageVersions(configurations)
}

function parseArguments(args) {
    const options = {}
    for (let index = 0; index < args.length; index += 1) {
        const argument = args[index]
        if ((argument === '--base' || argument === '--head') && args[index + 1] != null) {
            const key = argument === '--base' ? 'baseRoot' : 'headRoot'
            if (options[key] != null) {
                throw new Error(`Duplicate argument: ${argument}`)
            }
            options[key] = path.resolve(args[index + 1])
            index += 1
        } else {
            throw new Error(`Unknown or incomplete argument: ${argument}`)
        }
    }
    if (options.baseRoot == null || options.headRoot == null) {
        throw new Error('Both --base and --head directories are required')
    }
    return options
}

if (require.main === module) {
    try {
        const errors = checkPullRequestAppVersion(parseArguments(process.argv.slice(2)))
        if (errors.length > 0) {
            console.error(`Pull request application version check failed:\n- ${errors.join('\n- ')}`)
            process.exitCode = 1
        } else {
            console.log('Pull request application version differs from main.')
        }
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}

module.exports = { validatePackageVersions }
