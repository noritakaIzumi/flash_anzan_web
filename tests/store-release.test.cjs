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
        assets: [{ id: 123, name: 'Aurora_Flash_0.43.1_x64_en-US.msi', size: 1024, state: 'uploaded' }],
        ...overrides,
    }
}

function validateTaggedRelease(release, baselineVersion) {
    return validateRelease(release, baselineVersion, release.tag_name?.slice(1))
}

test('accepts a stable release newer than the existing Store package', () => {
    assert.deepEqual(validateTaggedRelease(makeRelease(), '0.42.1.0'), {
        packageVersion: '0.43.1.0',
        msiAssetId: 123,
        msiAssetSize: 1024,
    })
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

test('requires exactly one uploaded, nonempty MSI asset', () => {
    assert.throws(() => validateTaggedRelease(makeRelease({ assets: [] }), '0.42.1.0'), /exactly one MSI/)
    assert.throws(
        () =>
            validateTaggedRelease(
                makeRelease({
                    assets: [
                        { id: 123, name: 'app-x64.msi', size: 1024, state: 'uploaded' },
                        { id: 124, name: 'app-x86.msi', size: 1024, state: 'uploaded' },
                    ],
                }),
                '0.42.1.0'
            ),
        /exactly one MSI/
    )
    assert.throws(
        () =>
            validateTaggedRelease(
                makeRelease({ assets: [{ id: 123, name: 'app.msi', size: 0, state: 'uploaded' }] }),
                '0.42.1.0'
            ),
        /valid ID or size/
    )
    assert.throws(
        () =>
            validateTaggedRelease(
                makeRelease({ assets: [{ id: 123, name: 'app.msi', size: 1024, state: 'new' }] }),
                '0.42.1.0'
            ),
        /finished uploading/
    )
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

test('runs Store submission only for published releases on the configured Windows packaging runner', () => {
    const workflow = YAML.parse(
        fs.readFileSync(path.join(projectRoot, '.github', 'workflows', 'store-release.yml'), 'utf8')
    )
    assert.deepEqual(workflow.on.release.types, ['published'])
    assert.equal(workflow.jobs.submit.environment, 'microsoft-store')
    assert.deepEqual(workflow.jobs.submit['runs-on'], ['self-hosted', 'Windows', 'msix-packaging-tool'])
    assert.equal(
        workflow.jobs.submit.steps.some((step) => step.name === 'Stop if a Partner Center submission is pending'),
        true
    )
    assert.equal(
        workflow.jobs.submit.steps.some((step) => step.name === 'Submit MSIX to Microsoft Store'),
        true
    )
})
