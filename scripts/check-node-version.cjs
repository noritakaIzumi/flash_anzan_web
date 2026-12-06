const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const YAML = require('yaml')

const configurationFiles = [
    'package.json',
    'npm-shrinkwrap.json',
    'amplify.yml',
    '.github/workflows/e2e.yml',
    '.github/workflows/release.yml',
    '.github/workflows/store-release.yml',
    '.github/workflows/node-version.yml',
]
const projectRoot = path.resolve(__dirname, '..')

function parseConfiguration(configurations, fileName, parser, errors) {
    const source = configurations[fileName]
    if (typeof source !== 'string') {
        errors.push(`${fileName}: configuration is missing`)
        return undefined
    }

    try {
        return parser(source)
    } catch (error) {
        errors.push(`${fileName}: could not be parsed (${error.message})`)
        return undefined
    }
}

function getSteps(workflow, jobName) {
    const steps = workflow?.jobs?.[jobName]?.steps
    return Array.isArray(steps) ? steps : []
}

function validateConfigurations(configurations) {
    const errors = []
    const packageJson = parseConfiguration(configurations, 'package.json', JSON.parse, errors)
    const shrinkwrap = parseConfiguration(configurations, 'npm-shrinkwrap.json', JSON.parse, errors)
    const amplify = parseConfiguration(configurations, 'amplify.yml', YAML.parse, errors)
    const e2eWorkflow = parseConfiguration(configurations, '.github/workflows/e2e.yml', YAML.parse, errors)
    const releaseWorkflow = parseConfiguration(configurations, '.github/workflows/release.yml', YAML.parse, errors)
    const storeReleaseWorkflow = parseConfiguration(
        configurations,
        '.github/workflows/store-release.yml',
        YAML.parse,
        errors
    )
    const nodeVersionWorkflow = parseConfiguration(
        configurations,
        '.github/workflows/node-version.yml',
        YAML.parse,
        errors
    )

    const enginesVersion = packageJson?.engines?.node
    const hasExactVersion =
        typeof enginesVersion === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(enginesVersion)
    if (!hasExactVersion) {
        errors.push(
            `package.json: engines.node must specify an exact Node.js version (found ${enginesVersion ?? 'missing'})`
        )
    }

    const voltaVersion = packageJson?.volta?.node
    if (hasExactVersion && voltaVersion !== enginesVersion) {
        errors.push(
            `package.json: volta.node must match engines.node (${enginesVersion}; found ${voltaVersion ?? 'missing'})`
        )
    }

    const shrinkwrapVersion = shrinkwrap?.packages?.['']?.engines?.node
    if (hasExactVersion && shrinkwrapVersion !== enginesVersion) {
        errors.push(
            `npm-shrinkwrap.json: packages[""].engines.node must match package.json (${enginesVersion}; ` +
                `found ${shrinkwrapVersion ?? 'missing'})`
        )
    }

    const amplifyCommands = amplify?.frontend?.phases?.build?.commands
    const nvmVersionCommands = Array.isArray(amplifyCommands)
        ? amplifyCommands
              .filter((command) => typeof command === 'string' && /^nvm (?:install|use)\b/.test(command.trim()))
              .map((command) => command.trim())
        : []
    const expectedNvmCommands = [`nvm install ${enginesVersion}`, `nvm use ${enginesVersion}`]
    if (hasExactVersion && JSON.stringify(nvmVersionCommands) !== JSON.stringify(expectedNvmCommands)) {
        errors.push(`amplify.yml: build must run ${expectedNvmCommands.join(' then ')}`)
    }

    const e2eSetupNodes = getSteps(e2eWorkflow, 'e2e').filter(
        (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@')
    )
    if (
        e2eSetupNodes.length !== 1 ||
        e2eSetupNodes[0]?.with?.['node-version-file'] !== 'package.json' ||
        e2eSetupNodes[0]?.with?.['node-version'] != null
    ) {
        errors.push('.github/workflows/e2e.yml: setup-node must use only node-version-file: package.json')
    }

    const releaseSteps = getSteps(releaseWorkflow, 'release')
    const releaseUsesVolta = releaseSteps.some(
        (step) => typeof step.uses === 'string' && step.uses.startsWith('volta-cli/action@')
    )
    const releaseUsesSetupNode = releaseSteps.some(
        (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@')
    )
    if (!releaseUsesVolta || releaseUsesSetupNode) {
        errors.push('.github/workflows/release.yml: release job must set up Node.js with Volta, without setup-node')
    }

    const storeReleaseSetupNodes = getSteps(storeReleaseWorkflow, 'build-msix').filter(
        (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@')
    )
    if (
        storeReleaseSetupNodes.length !== 1 ||
        storeReleaseSetupNodes[0]?.with?.['node-version-file'] !== 'package.json' ||
        storeReleaseSetupNodes[0]?.with?.['node-version'] != null
    ) {
        errors.push(
            '.github/workflows/store-release.yml: build-msix setup-node must use only node-version-file: package.json'
        )
    }

    const nodeVersionSteps = getSteps(nodeVersionWorkflow, 'check')
    if (!Object.hasOwn(nodeVersionWorkflow?.on ?? {}, 'pull_request')) {
        errors.push('.github/workflows/node-version.yml: workflow must run on pull_request')
    }
    const nodeVersionSetupNodes = nodeVersionSteps.filter(
        (step) => typeof step.uses === 'string' && step.uses.startsWith('actions/setup-node@')
    )
    if (
        nodeVersionSetupNodes.length !== 1 ||
        nodeVersionSetupNodes[0]?.with?.['node-version-file'] !== 'package.json' ||
        nodeVersionSetupNodes[0]?.with?.['node-version'] != null
    ) {
        errors.push('.github/workflows/node-version.yml: setup-node must use only node-version-file: package.json')
    }
    const runCommands = nodeVersionSteps.map((step) => step.run).filter((command) => typeof command === 'string')
    for (const requiredCommand of ['npm run check:node-version', 'npm run test:node-version']) {
        if (!runCommands.includes(requiredCommand)) {
            errors.push(`.github/workflows/node-version.yml: workflow must run ${requiredCommand}`)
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

function checkNodeVersion({ root = projectRoot, staged = false } = {}) {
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
        const errors = checkNodeVersion(parseArguments(process.argv.slice(2)))
        if (errors.length > 0) {
            console.error(`Node.js version settings are inconsistent:\n- ${errors.join('\n- ')}`)
            process.exitCode = 1
        } else {
            console.log('Node.js version settings are consistent.')
        }
    } catch (error) {
        console.error(error.message)
        process.exitCode = 1
    }
}

module.exports = { validateConfigurations }
