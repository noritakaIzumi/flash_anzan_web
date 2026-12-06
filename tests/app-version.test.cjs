const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { parse, stringify } = require('yaml')

const projectRoot = path.resolve(__dirname, '..')
const checkerPath = path.join(projectRoot, 'scripts', 'check-app-version.cjs')
const configurationPaths = ['package.json', 'npm-shrinkwrap.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']

function makeValidConfigurations(expectedVersion = '0.43.0') {
    return {
        'package.json': JSON.stringify({ name: 'aurora-flash', version: expectedVersion }),
        'npm-shrinkwrap.json': JSON.stringify({
            name: 'aurora-flash',
            version: expectedVersion,
            packages: { '': { name: 'aurora-flash', version: expectedVersion } },
        }),
        'src-tauri/Cargo.toml': `[package]\nname = "aurora-flash"\nversion = "${expectedVersion}"\n\n[dependencies]\nserde = "1.0"\n`,
        'src-tauri/Cargo.lock': `[[package]]\nname = "aurora-flash"\nversion = "${expectedVersion}"\ndependencies = [\n "serde",\n]\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n`,
    }
}

function parseJsonConfiguration(configurations, fileName) {
    return JSON.parse(configurations[fileName])
}

function assertRejected(configurations, expectedMessage) {
    const { validateConfigurations } = require('../scripts/check-app-version.cjs')
    const errors = validateConfigurations(configurations)
    assert.notEqual(errors.length, 0, 'Expected inconsistent application version settings to be rejected')
    if (expectedMessage != null) {
        assert.match(errors.join('\n'), expectedMessage)
    }
}

test('accepts consistent application version settings and ignores dependency versions', () => {
    const { validateConfigurations } = require('../scripts/check-app-version.cjs')
    assert.deepEqual(validateConfigurations(makeValidConfigurations()), [])
    assert.deepEqual(validateConfigurations(makeValidConfigurations('1.2.3-beta+build.1')), [])
})

test('rejects mismatched versions in every managed location', () => {
    const shrinkwrapRootMismatch = makeValidConfigurations()
    const rootShrinkwrap = parseJsonConfiguration(shrinkwrapRootMismatch, 'npm-shrinkwrap.json')
    rootShrinkwrap.version = '0.42.0'
    shrinkwrapRootMismatch['npm-shrinkwrap.json'] = JSON.stringify(rootShrinkwrap)
    assertRejected(shrinkwrapRootMismatch, /npm-shrinkwrap\.json: version/)

    const shrinkwrapPackageMismatch = makeValidConfigurations()
    const packageShrinkwrap = parseJsonConfiguration(shrinkwrapPackageMismatch, 'npm-shrinkwrap.json')
    packageShrinkwrap.packages[''].version = '0.42.0'
    shrinkwrapPackageMismatch['npm-shrinkwrap.json'] = JSON.stringify(packageShrinkwrap)
    assertRejected(shrinkwrapPackageMismatch, /packages\[""\]\.version/)

    const cargoManifestMismatch = makeValidConfigurations()
    cargoManifestMismatch['src-tauri/Cargo.toml'] = cargoManifestMismatch['src-tauri/Cargo.toml'].replace(
        'version = "0.43.0"',
        'version = "0.42.0"'
    )
    assertRejected(cargoManifestMismatch, /Cargo\.toml: \[package\]\.version/)

    const cargoLockMismatch = makeValidConfigurations()
    cargoLockMismatch['src-tauri/Cargo.lock'] = cargoLockMismatch['src-tauri/Cargo.lock'].replace(
        'name = "aurora-flash"\nversion = "0.43.0"',
        'name = "aurora-flash"\nversion = "0.42.0"'
    )
    assertRejected(cargoLockMismatch, /Cargo\.lock: aurora-flash package version/)
})

test('rejects missing values, invalid input, and ambiguous Cargo entries', () => {
    const missingVersion = makeValidConfigurations()
    const packageJson = parseJsonConfiguration(missingVersion, 'package.json')
    delete packageJson.version
    missingVersion['package.json'] = JSON.stringify(packageJson)
    assertRejected(missingVersion, /package\.json: version/)

    const invalidVersion = makeValidConfigurations()
    const rangedPackage = parseJsonConfiguration(invalidVersion, 'package.json')
    rangedPackage.version = '^0.43.0'
    invalidVersion['package.json'] = JSON.stringify(rangedPackage)
    assertRejected(invalidVersion, /exact application version/)

    const invalidJson = makeValidConfigurations()
    invalidJson['npm-shrinkwrap.json'] = '{ invalid'
    assertRejected(invalidJson, /npm-shrinkwrap\.json: could not be parsed/)

    const missingShrinkwrapValue = makeValidConfigurations()
    const shrinkwrap = parseJsonConfiguration(missingShrinkwrapValue, 'npm-shrinkwrap.json')
    delete shrinkwrap.packages[''].version
    missingShrinkwrapValue['npm-shrinkwrap.json'] = JSON.stringify(shrinkwrap)
    assertRejected(missingShrinkwrapValue, /packages\[""\]\.version/)

    const missingCargoPackage = makeValidConfigurations()
    missingCargoPackage['src-tauri/Cargo.toml'] = '[dependencies]\nserde = "1.0"\n'
    assertRejected(missingCargoPackage, /expected exactly one \[package\] section/)

    const ambiguousCargoVersion = makeValidConfigurations()
    ambiguousCargoVersion['src-tauri/Cargo.toml'] = ambiguousCargoVersion['src-tauri/Cargo.toml'].replace(
        'version = "0.43.0"',
        'version = "0.43.0"\nversion = "0.43.0"'
    )
    assertRejected(ambiguousCargoVersion, /exactly one valid version string/)

    const missingCargoLockPackage = makeValidConfigurations()
    missingCargoLockPackage['src-tauri/Cargo.lock'] = '[[package]]\nname = "serde"\nversion = "1.0.0"\n'
    assertRejected(missingCargoLockPackage, /expected exactly one aurora-flash package entry/)

    const duplicateCargoLockPackage = makeValidConfigurations()
    duplicateCargoLockPackage['src-tauri/Cargo.lock'] += '\n[[package]]\nname = "aurora-flash"\nversion = "0.43.0"\n'
    assertRejected(duplicateCargoLockPackage, /expected exactly one aurora-flash package entry/)

    const missingFile = makeValidConfigurations()
    delete missingFile['src-tauri/Cargo.lock']
    assertRejected(missingFile, /Cargo\.lock: configuration is missing/)
})

test('checks staged files instead of unstaged working-tree changes', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.app-version-test-'))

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
        unstagedPackage.version = '0.44.0'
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

test('pre-commit rejects a staged application mismatch and accepts matching settings', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.app-version-hook-test-'))
    const git = (...args) => execFileSync('git', args, { cwd: repository })
    const nodeVersion = '24.11.1'
    const appVersion = '0.43.0'
    const nodeWorkflow = stringify({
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
    })
    const configurations = {
        'package.json': JSON.stringify({
            name: 'aurora-flash',
            version: appVersion,
            engines: { node: nodeVersion },
            volta: { node: nodeVersion },
            scripts: {
                'check:node-version': 'node scripts/check-node-version.cjs',
                'check:app-version': 'node scripts/check-app-version.cjs',
            },
            'lint-staged': { '*.unused': 'prettier --write' },
        }),
        'npm-shrinkwrap.json': JSON.stringify({
            version: appVersion,
            packages: { '': { version: appVersion, engines: { node: nodeVersion } } },
        }),
        'amplify.yml': stringify({
            frontend: { phases: { build: { commands: [`nvm install ${nodeVersion}`, `nvm use ${nodeVersion}`] } } },
        }),
        '.github/workflows/e2e.yml': stringify({
            jobs: {
                e2e: { steps: [{ uses: 'actions/setup-node@v6', with: { 'node-version-file': 'package.json' } }] },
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
        '.github/workflows/node-version.yml': nodeWorkflow,
        'src-tauri/Cargo.toml': `[package]\nname = "aurora-flash"\nversion = "${appVersion}"\n`,
        'src-tauri/Cargo.lock': `[[package]]\nname = "aurora-flash"\nversion = "${appVersion}"\n`,
    }

    try {
        for (const [fileName, content] of Object.entries(configurations)) {
            const filePath = path.join(repository, fileName)
            fs.mkdirSync(path.dirname(filePath), { recursive: true })
            fs.writeFileSync(filePath, content)
        }
        fs.mkdirSync(path.join(repository, 'scripts'))
        fs.copyFileSync(
            path.join(projectRoot, 'scripts', 'check-node-version.cjs'),
            path.join(repository, 'scripts', 'check-node-version.cjs')
        )
        fs.copyFileSync(checkerPath, path.join(repository, 'scripts', 'check-app-version.cjs'))
        fs.mkdirSync(path.join(repository, '.husky', '_'), { recursive: true })
        fs.copyFileSync(path.join(projectRoot, '.husky', 'pre-commit'), path.join(repository, '.husky', 'pre-commit'))
        fs.copyFileSync(
            path.join(projectRoot, '.husky', '_', 'husky.sh'),
            path.join(repository, '.husky', '_', 'husky.sh')
        )

        git('init', '--quiet')
        git('config', 'user.name', 'Application Version Test')
        git('config', 'user.email', 'app-version-test@example.com')
        git('config', 'core.hooksPath', '.husky')
        git(
            'add',
            '--',
            ...Object.keys(configurations),
            'scripts/check-node-version.cjs',
            'scripts/check-app-version.cjs',
            '.husky/pre-commit'
        )

        const cargoManifestPath = path.join(repository, 'src-tauri', 'Cargo.toml')
        fs.writeFileSync(cargoManifestPath, configurations['src-tauri/Cargo.toml'].replace(appVersion, '0.42.0'))
        git('add', '--', 'src-tauri/Cargo.toml')
        const rejected = spawnSync('git', ['commit', '-m', 'test: inconsistent app version'], {
            cwd: repository,
            encoding: 'utf8',
        })
        assert.notEqual(rejected.status, 0, 'The hook unexpectedly accepted inconsistent application versions')
        assert.match(rejected.stderr + rejected.stdout, /Cargo\.toml/)

        fs.writeFileSync(cargoManifestPath, configurations['src-tauri/Cargo.toml'])
        git('add', '--', 'src-tauri/Cargo.toml')
        const accepted = spawnSync('git', ['commit', '-m', 'test: consistent app version'], {
            cwd: repository,
            encoding: 'utf8',
        })
        assert.equal(accepted.status, 0, accepted.stderr || accepted.stdout)
    } finally {
        fs.rmSync(repository, { recursive: true, force: true })
    }
})

test('pull request workflow runs the application version check and its tests', () => {
    const workflow = parse(fs.readFileSync(path.join(projectRoot, '.github', 'workflows', 'app-version.yml'), 'utf8'))
    const workflowSteps = workflow.jobs.check.steps
    const workflowCommands = workflowSteps.map((step) => step.run).filter((command) => typeof command === 'string')
    const preCommit = fs.readFileSync(path.join(projectRoot, '.husky', 'pre-commit'), 'utf8')

    assert.ok(Object.hasOwn(workflow.on, 'pull_request'))
    assert.ok(workflowCommands.includes('npm run check:app-version'))
    assert.ok(workflowCommands.includes('npm run test:app-version'))
    assert.match(preCommit, /npm run check:app-version -- --staged/)
})
