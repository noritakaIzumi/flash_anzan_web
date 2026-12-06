const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { parse } = require('yaml')

const projectRoot = path.resolve(__dirname, '..')
const checkerPath = path.join(projectRoot, 'scripts', 'check-pr-app-version.cjs')

function writePackage(directory, source) {
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'package.json'), source)
}

function runChecker(baseRoot, headRoot, args = []) {
    return spawnSync(process.execPath, [checkerPath, ...args, '--base', baseRoot, '--head', headRoot], {
        cwd: projectRoot,
        encoding: 'utf8',
    })
}

test('fails when the pull request package version matches main and passes when it differs', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.pr-app-version-test-'))
    const baseRoot = path.join(repository, 'base')
    const headRoot = path.join(repository, 'head')

    try {
        writePackage(baseRoot, JSON.stringify({ name: 'aurora-flash', version: '0.43.0' }))
        writePackage(headRoot, JSON.stringify({ name: 'aurora-flash', version: '0.43.0' }))
        const sameVersion = runChecker(baseRoot, headRoot)
        assert.notEqual(sameVersion.status, 0, 'The checker unexpectedly accepted an unchanged version')
        assert.match(sameVersion.stderr, /must differ from main/)

        writePackage(headRoot, JSON.stringify({ name: 'aurora-flash', version: '0.44.0' }))
        const differentVersion = runChecker(baseRoot, headRoot)
        assert.equal(differentVersion.status, 0, differentVersion.stderr || differentVersion.stdout)

        writePackage(headRoot, JSON.stringify({ name: 'aurora-flash', version: '0.43.0-beta.1' }))
        const differentPrerelease = runChecker(baseRoot, headRoot)
        assert.equal(differentPrerelease.status, 0, differentPrerelease.stderr || differentPrerelease.stdout)
    } finally {
        fs.rmSync(repository, { recursive: true, force: true })
    }
})

test('fails for missing, malformed, or invalid package versions and invalid arguments', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.pr-app-version-invalid-test-'))
    const baseRoot = path.join(repository, 'base')
    const headRoot = path.join(repository, 'head')

    try {
        writePackage(baseRoot, JSON.stringify({ name: 'aurora-flash', version: '0.43.0' }))
        writePackage(headRoot, '{ invalid json')
        const malformed = runChecker(baseRoot, headRoot)
        assert.notEqual(malformed.status, 0)
        assert.match(malformed.stderr, /could not be parsed/)

        writePackage(headRoot, JSON.stringify({ name: 'aurora-flash' }))
        const missingVersion = runChecker(baseRoot, headRoot)
        assert.notEqual(missingVersion.status, 0)
        assert.match(missingVersion.stderr, /version must be an exact application version/)

        writePackage(headRoot, JSON.stringify({ name: 'aurora-flash', version: '^0.44.0' }))
        const invalidVersion = runChecker(baseRoot, headRoot)
        assert.notEqual(invalidVersion.status, 0)
        assert.match(invalidVersion.stderr, /version must be an exact application version/)

        fs.rmSync(path.join(baseRoot, 'package.json'))
        const missingFile = runChecker(baseRoot, headRoot)
        assert.notEqual(missingFile.status, 0)
        assert.match(missingFile.stderr, /main: could not read package\.json/)

        const missingArgument = spawnSync(process.execPath, [checkerPath, '--base', baseRoot], {
            cwd: projectRoot,
            encoding: 'utf8',
        })
        assert.notEqual(missingArgument.status, 0)
        assert.match(missingArgument.stderr, /Both --base and --head directories are required/)
    } finally {
        fs.rmSync(repository, { recursive: true, force: true })
    }
})

test('workflow checks main-targeted pull requests using base and head SHAs', () => {
    const workflow = parse(
        fs.readFileSync(path.join(projectRoot, '.github', 'workflows', 'pr-app-version.yml'), 'utf8')
    )
    const pullRequest = workflow.on.pull_request
    const steps = workflow.jobs.check.steps
    const checkoutSteps = steps.filter((step) => step.uses === 'actions/checkout@v7')
    const baseCheckout = checkoutSteps.find((step) => step.with.path === 'base')
    const headCheckout = checkoutSteps.find((step) => step.with.path === 'head')
    const runCommands = steps.map((step) => step.run).filter((command) => typeof command === 'string')
    const packageJson = JSON.parse(fs.readFileSync(path.join(projectRoot, 'package.json'), 'utf8'))

    assert.deepEqual(pullRequest.branches, ['main'])
    assert.ok(pullRequest.types.includes('edited'))
    assert.equal(checkoutSteps.length, 2)
    assert.equal(baseCheckout.with.repository, '${{ github.event.pull_request.base.repo.full_name }}')
    assert.equal(baseCheckout.with.ref, '${{ github.event.pull_request.base.sha }}')
    assert.equal(headCheckout.with.repository, '${{ github.event.pull_request.head.repo.full_name }}')
    assert.equal(headCheckout.with.ref, '${{ github.event.pull_request.head.sha }}')
    assert.ok(runCommands.includes('npm ci'))
    assert.ok(runCommands.includes('npm run check:pr-app-version -- --base ../base --head .'))
    assert.ok(runCommands.includes('npm run test:pr-app-version'))
    assert.equal(packageJson.scripts['check:pr-app-version'], 'node scripts/check-pr-app-version.cjs')
    assert.equal(packageJson.scripts['test:pr-app-version'], 'node --test tests/pr-app-version.test.cjs')
})
