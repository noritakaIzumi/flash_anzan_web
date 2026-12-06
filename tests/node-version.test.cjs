const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { stringify } = require('yaml')

const projectRoot = path.resolve(__dirname, '..')
const checkerPath = path.join(projectRoot, 'scripts', 'check-node-version.cjs')
const configurationPaths = [
    'package.json',
    'npm-shrinkwrap.json',
    'amplify.yml',
    '.github/workflows/e2e.yml',
    '.github/workflows/release.yml',
    '.github/workflows/store-release.yml',
    '.github/workflows/node-version.yml',
    'src-tauri/Cargo.toml',
    'src-tauri/Cargo.lock',
]

function makeValidConfigurations(expectedVersion = '24.11.1') {
    return {
        'package.json': JSON.stringify({
            version: '0.43.0',
            engines: { node: expectedVersion },
            volta: { node: expectedVersion },
        }),
        'npm-shrinkwrap.json': JSON.stringify({
            version: '0.43.0',
            packages: { '': { version: '0.43.0', engines: { node: expectedVersion } } },
        }),
        'amplify.yml': stringify({
            version: 1,
            frontend: {
                phases: {
                    build: {
                        commands: [`nvm install ${expectedVersion}`, `nvm use ${expectedVersion}`],
                    },
                },
            },
        }),
        '.github/workflows/e2e.yml': stringify({
            jobs: {
                e2e: {
                    steps: [{ uses: 'actions/setup-node@v6', with: { 'node-version-file': 'package.json' } }],
                },
            },
        }),
        '.github/workflows/release.yml': stringify({
            jobs: { release: { steps: [{ uses: 'volta-cli/action@v4' }] } },
        }),
        '.github/workflows/store-release.yml': stringify({
            jobs: {
                'build-msix': {
                    steps: [{ uses: 'actions/setup-node@v6', with: { 'node-version-file': 'package.json' } }],
                },
            },
        }),
        '.github/workflows/node-version.yml': stringify({
            on: { pull_request: {} },
            jobs: {
                check: {
                    steps: [
                        { uses: 'actions/setup-node@v6', with: { 'node-version-file': 'package.json' } },
                        { run: 'npm run check:node-version' },
                        { run: 'npm run test:node-version' },
                    ],
                },
            },
        }),
        'src-tauri/Cargo.toml': `[package]\nname = "aurora-flash"\nversion = "0.43.0"\n\n[dependencies]\nserde = "1.0"\n`,
        'src-tauri/Cargo.lock': `[[package]]\nname = "aurora-flash"\nversion = "0.43.0"\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n`,
    }
}

function parseJsonConfiguration(configurations, fileName) {
    return JSON.parse(configurations[fileName])
}

function parseYamlConfiguration(configurations, fileName) {
    return require('yaml').parse(configurations[fileName])
}

function assertRejected(configurations, expectedMessage) {
    const { validateConfigurations } = require('../scripts/check-node-version.cjs')
    const errors = validateConfigurations(configurations)
    assert.notEqual(errors.length, 0, 'Expected inconsistent Node.js configuration to be rejected')
    if (expectedMessage != null) {
        assert.match(errors.join('\n'), expectedMessage)
    }
}

test('accepts consistent Node.js version settings', () => {
    const { validateConfigurations } = require('../scripts/check-node-version.cjs')
    assert.deepEqual(validateConfigurations(makeValidConfigurations()), [])
    assert.deepEqual(validateConfigurations(makeValidConfigurations('26.1.0')), [])
})

test('rejects missing or inconsistent package and shrinkwrap versions', () => {
    const missingEngine = makeValidConfigurations()
    const packageJson = parseJsonConfiguration(missingEngine, 'package.json')
    delete packageJson.engines
    missingEngine['package.json'] = JSON.stringify(packageJson)
    assertRejected(missingEngine, /engines\.node/)

    const rangedEngine = makeValidConfigurations()
    const packageWithRange = parseJsonConfiguration(rangedEngine, 'package.json')
    packageWithRange.engines.node = '^24.11.1'
    rangedEngine['package.json'] = JSON.stringify(packageWithRange)
    assertRejected(rangedEngine, /engines\.node/)

    const mismatchedVolta = makeValidConfigurations()
    const packageWithMismatchedVolta = parseJsonConfiguration(mismatchedVolta, 'package.json')
    packageWithMismatchedVolta.volta.node = '24.11.0'
    mismatchedVolta['package.json'] = JSON.stringify(packageWithMismatchedVolta)
    assertRejected(mismatchedVolta, /volta\.node/)

    const mismatchedShrinkwrap = makeValidConfigurations()
    const shrinkwrap = parseJsonConfiguration(mismatchedShrinkwrap, 'npm-shrinkwrap.json')
    shrinkwrap.packages[''].engines.node = '24.11.0'
    mismatchedShrinkwrap['npm-shrinkwrap.json'] = JSON.stringify(shrinkwrap)
    assertRejected(mismatchedShrinkwrap, /npm-shrinkwrap\.json/)
})

test('rejects missing or inconsistent Amplify and GitHub workflow settings', () => {
    const mismatchedAmplify = makeValidConfigurations()
    const amplify = parseYamlConfiguration(mismatchedAmplify, 'amplify.yml')
    amplify.frontend.phases.build.commands[0] = 'nvm install 24.11.0'
    mismatchedAmplify['amplify.yml'] = stringify(amplify)
    assertRejected(mismatchedAmplify, /amplify\.yml/)

    const mismatchedAmplifyUse = makeValidConfigurations()
    const amplifyUse = parseYamlConfiguration(mismatchedAmplifyUse, 'amplify.yml')
    amplifyUse.frontend.phases.build.commands[1] = 'nvm use 24.11.0'
    mismatchedAmplifyUse['amplify.yml'] = stringify(amplifyUse)
    assertRejected(mismatchedAmplifyUse, /amplify\.yml/)

    const mismatchedE2e = makeValidConfigurations()
    const e2e = parseYamlConfiguration(mismatchedE2e, '.github/workflows/e2e.yml')
    e2e.jobs.e2e.steps[0].with['node-version-file'] = 'package.json.incorrect'
    mismatchedE2e['.github/workflows/e2e.yml'] = stringify(e2e)
    assertRejected(mismatchedE2e, /e2e\.yml/)

    const overriddenE2e = makeValidConfigurations()
    const e2eWithOverride = parseYamlConfiguration(overriddenE2e, '.github/workflows/e2e.yml')
    e2eWithOverride.jobs.e2e.steps[0].with['node-version'] = '24.11.0'
    overriddenE2e['.github/workflows/e2e.yml'] = stringify(e2eWithOverride)
    assertRejected(overriddenE2e, /e2e\.yml/)

    const missingVolta = makeValidConfigurations()
    const release = parseYamlConfiguration(missingVolta, '.github/workflows/release.yml')
    release.jobs.release.steps[0].uses = 'actions/setup-node@v6'
    missingVolta['.github/workflows/release.yml'] = stringify(release)
    assertRejected(missingVolta, /release\.yml/)

    const overriddenRelease = makeValidConfigurations()
    const releaseWithOverride = parseYamlConfiguration(overriddenRelease, '.github/workflows/release.yml')
    releaseWithOverride.jobs.release.steps.push({ uses: 'actions/setup-node@v6', with: { 'node-version': '20' } })
    overriddenRelease['.github/workflows/release.yml'] = stringify(releaseWithOverride)
    assertRejected(overriddenRelease, /release\.yml/)

    const missingStoreNodeVersionFile = makeValidConfigurations()
    const storeRelease = parseYamlConfiguration(missingStoreNodeVersionFile, '.github/workflows/store-release.yml')
    storeRelease.jobs['build-msix'].steps[0].with['node-version-file'] = 'package.json'
    storeRelease.jobs['build-msix'].steps[0].with['node-version'] = '20'
    missingStoreNodeVersionFile['.github/workflows/store-release.yml'] = stringify(storeRelease)
    assertRejected(missingStoreNodeVersionFile, /store-release\.yml/)

    const missingPullRequestTrigger = makeValidConfigurations()
    const nodeVersionWorkflow = parseYamlConfiguration(missingPullRequestTrigger, '.github/workflows/node-version.yml')
    delete nodeVersionWorkflow.on.pull_request
    nodeVersionWorkflow.on.push = {}
    missingPullRequestTrigger['.github/workflows/node-version.yml'] = stringify(nodeVersionWorkflow)
    assertRejected(missingPullRequestTrigger, /pull_request/)
})

test('checks staged configuration instead of unstaged working-tree changes', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.node-version-test-'))

    try {
        const configurations = makeValidConfigurations()
        for (const [fileName, content] of Object.entries(configurations)) {
            const filePath = path.join(repository, fileName)
            fs.mkdirSync(path.dirname(filePath), { recursive: true })
            fs.writeFileSync(filePath, content)
        }

        execFileSync('git', ['init', '--quiet'], { cwd: repository })
        execFileSync('git', ['add', '--', ...configurationPaths], { cwd: repository })

        const packagePath = path.join(repository, 'package.json')
        const unstagedPackage = JSON.parse(fs.readFileSync(packagePath, 'utf8'))
        unstagedPackage.engines.node = '24.11.0'
        fs.writeFileSync(packagePath, JSON.stringify(unstagedPackage))

        const stagedCheck = spawnSync(process.execPath, [checkerPath, '--staged', '--root', repository], {
            cwd: projectRoot,
            encoding: 'utf8',
        })
        assert.equal(stagedCheck.status, 0, stagedCheck.stderr || stagedCheck.stdout)

        execFileSync('git', ['add', '--', 'package.json'], { cwd: repository })
        fs.writeFileSync(packagePath, configurations['package.json'])
        const stagedMismatch = spawnSync(process.execPath, [checkerPath, '--staged', '--root', repository], {
            cwd: projectRoot,
            encoding: 'utf8',
        })
        assert.notEqual(stagedMismatch.status, 0, 'The checker unexpectedly accepted an inconsistent staged version')
    } finally {
        fs.rmSync(repository, { recursive: true, force: true })
    }
})

test('pre-commit rejects a staged mismatch and accepts matching settings', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.node-version-hook-test-'))
    const git = (...args) => execFileSync('git', args, { cwd: repository })

    try {
        const configurations = makeValidConfigurations()
        const packageJson = parseJsonConfiguration(configurations, 'package.json')
        packageJson.scripts = {
            'check:node-version': 'node scripts/check-node-version.cjs',
            'check:app-version': 'node scripts/check-app-version.cjs',
        }
        packageJson['lint-staged'] = { '*.txt': 'prettier --write' }
        configurations['package.json'] = JSON.stringify(packageJson)
        for (const [fileName, content] of Object.entries(configurations)) {
            const filePath = path.join(repository, fileName)
            fs.mkdirSync(path.dirname(filePath), { recursive: true })
            fs.writeFileSync(filePath, content)
        }
        fs.mkdirSync(path.join(repository, 'scripts'))
        fs.copyFileSync(checkerPath, path.join(repository, 'scripts', 'check-node-version.cjs'))
        fs.copyFileSync(
            path.join(projectRoot, 'scripts', 'check-app-version.cjs'),
            path.join(repository, 'scripts', 'check-app-version.cjs')
        )
        fs.mkdirSync(path.join(repository, '.husky', '_'), { recursive: true })
        fs.copyFileSync(path.join(projectRoot, '.husky', 'pre-commit'), path.join(repository, '.husky', 'pre-commit'))
        fs.copyFileSync(
            path.join(projectRoot, '.husky', '_', 'husky.sh'),
            path.join(repository, '.husky', '_', 'husky.sh')
        )

        git('init', '--quiet')
        git('config', 'user.name', 'Node Version Test')
        git('config', 'user.email', 'node-version-test@example.com')
        git('config', 'core.hooksPath', '.husky')
        git(
            'add',
            '--',
            ...configurationPaths,
            'scripts/check-node-version.cjs',
            'scripts/check-app-version.cjs',
            '.husky/pre-commit'
        )

        const amplifyPath = path.join(repository, 'amplify.yml')
        fs.writeFileSync(amplifyPath, configurations['amplify.yml'].replace('nvm use 24.11.1', 'nvm use 24.11.0'))
        git('add', '--', 'amplify.yml')
        const rejected = spawnSync('git', ['commit', '-m', 'test: inconsistent version'], {
            cwd: repository,
            encoding: 'utf8',
        })
        assert.notEqual(rejected.status, 0, 'The hook unexpectedly accepted inconsistent Node.js settings')
        assert.match(rejected.stderr + rejected.stdout, /amplify\.yml/)

        fs.writeFileSync(amplifyPath, configurations['amplify.yml'])
        git('add', '--', 'amplify.yml')
        const accepted = spawnSync('git', ['commit', '-m', 'test: consistent version'], {
            cwd: repository,
            encoding: 'utf8',
        })
        assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout)
    } finally {
        fs.rmSync(repository, { recursive: true, force: true })
    }
})
