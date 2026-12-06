const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const YAML = require('yaml')

const projectRoot = path.resolve(__dirname, '..')
const { validateRelease } = require('../scripts/check-store-release.cjs')
const { validateSubmissionStatus } = require('../scripts/check-store-submission-status.cjs')

function makeRelease(overrides = {}) {
    return {
        draft: false,
        prerelease: false,
        tag_name: 'v0.43.1',
        ...overrides,
    }
}

function validateTaggedRelease(release, baselineVersion) {
    return validateRelease(release, baselineVersion, release.tag_name?.slice(1))
}

test('accepts a stable release newer than the existing Store package', () => {
    assert.deepEqual(validateTaggedRelease(makeRelease(), '0.42.1.0'), { packageVersion: '0.43.1.0' })
})

test('rejects drafts and prereleases', () => {
    assert.throws(() => validateTaggedRelease(makeRelease({ draft: true }), '0.42.1.0'), /published, stable/)
    assert.throws(() => validateTaggedRelease(makeRelease({ prerelease: true }), '0.42.1.0'), /published, stable/)
})

test('rejects tags that are not exact stable three-part versions', () => {
    for (const tag of ['0.43.1', 'v0.43', 'v0.43.1-rc.1', 'v01.43.1', 'v0.43.1+build']) {
        assert.throws(() => validateTaggedRelease(makeRelease({ tag_name: tag }), '0.42.1.0'), /tag must use/)
    }
})

test('rejects a release tag that differs from the tagged application source version', () => {
    assert.throws(() => validateRelease(makeRelease(), '0.42.1.0', '0.43.0'), /must match the application version/)
})

test('rejects a package version that is not greater than the Store baseline', () => {
    assert.throws(
        () => validateTaggedRelease(makeRelease({ tag_name: 'v0.42.1' }), '0.42.1.0'),
        /must be greater than/
    )
    assert.throws(
        () => validateTaggedRelease(makeRelease({ tag_name: 'v0.42.0' }), '0.42.1.0'),
        /must be greater than/
    )
})

test('rejects invalid Store baselines and components outside the MSIX version range', () => {
    assert.throws(() => validateTaggedRelease(makeRelease(), '0.42.1'), /4-part numeric version/)
    assert.throws(
        () => validateTaggedRelease(makeRelease({ tag_name: 'v0.65536.1' }), '0.42.1.0'),
        /components from 0 to 65535/
    )
})

test('does not require a release MSI because the Store package is built from the tagged source', () => {
    assert.deepEqual(validateTaggedRelease(makeRelease({ assets: [] }), '0.42.1.0'), {
        packageVersion: '0.43.1.0',
    })
})

test('allows submission only when Partner Center confirms a published state without a pending draft', () => {
    assert.equal(
        validateSubmissionStatus(
            'Could not find a Pending Submission, but found the Last Published Submission: Published',
            0
        ),
        true
    )
    assert.throws(
        () => validateSubmissionStatus('Found Pending Submission. Current status: Published', 0),
        /may be pending/
    )
    assert.throws(() => validateSubmissionStatus('Current status: Certification', 0), /may be pending/)
    assert.throws(() => validateSubmissionStatus('Submission status unavailable', 0), /did not confirm/)
    assert.throws(() => validateSubmissionStatus('Published', 1), /Could not read/)
})

test('builds the Store MSIX on GitHub-hosted Windows and submits it in an isolated approved job', () => {
    const workflow = YAML.parse(
        fs.readFileSync(path.join(projectRoot, '.github', 'workflows', 'store-release.yml'), 'utf8')
    )
    assert.deepEqual(workflow.on.release.types, ['published'])
    const buildJob = workflow.jobs['build-msix']
    const submitJob = workflow.jobs.submit
    assert.equal(buildJob.environment, 'microsoft-store-build')
    assert.equal(buildJob['runs-on'], 'windows-latest')
    assert.equal(buildJob.env.MSIX_WORK_DIR, undefined)
    const packageStep = buildJob.steps.find((step) => step.name === 'Create and validate the MSIX package')
    assert.equal(
        packageStep.env.MSIX_WORK_DIR,
        '${{ runner.temp }}\\store-msix-${{ github.run_id }}-${{ github.run_attempt }}'
    )
    const uploadStep = buildJob.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'))
    assert.equal(
        uploadStep.with.path,
        '${{ runner.temp }}\\store-msix-${{ github.run_id }}-${{ github.run_attempt }}\\AuroraFlash.msix'
    )
    assert.equal(
        buildJob.steps.some((step) => step.name === 'Build Tauri x64 executable'),
        true
    )
    assert.equal(
        buildJob.steps.some((step) => step.name === 'Create and validate the MSIX package'),
        true
    )
    assert.equal(
        buildJob.steps.some((step) => step.uses?.startsWith('actions/upload-artifact@')),
        true
    )
    assert.equal(submitJob.environment, 'microsoft-store')
    assert.equal(submitJob.needs, 'build-msix')
    assert.equal(submitJob['runs-on'], 'windows-latest')
    assert.match(submitJob.if, /MSSTORE_SUBMISSION_ENABLED == 'true'/)
    assert.equal(
        submitJob.steps.some((step) => step.uses?.startsWith('actions/checkout@')),
        false
    )
    assert.equal(
        submitJob.steps.some((step) => step.uses?.startsWith('actions/download-artifact@')),
        true
    )
    const statusCheck = submitJob.steps.find((step) => step.name === 'Stop if a Partner Center submission is pending')
    assert.ok(statusCheck)
    assert.match(statusCheck.run, /Could not verify the Partner Center submission status/)
    assert.match(statusCheck.run, /pending submission/)
    assert.match(statusCheck.run, /\bpublished\b/)
    assert.equal(
        submitJob.steps.some((step) => step.name === 'Submit MSIX to Microsoft Store'),
        true
    )
})

test('declares internetClient in the package capability namespace', () => {
    const packageScript = fs.readFileSync(path.join(projectRoot, 'scripts', 'prepare-store-msix.ps1'), 'utf8')
    assert.match(packageScript, /<Capability Name="internetClient" \/>/)
    assert.doesNotMatch(packageScript, /<uap:Capability Name="internetClient" \/>/)
})
