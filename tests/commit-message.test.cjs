const assert = require('node:assert/strict')
const { execFileSync, spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')

const projectRoot = path.resolve(__dirname, '..')
const commitlintCli = path.join(projectRoot, 'node_modules', '@commitlint', 'cli', 'cli.js')

function lint(message) {
    return spawnSync(process.execPath, [commitlintCli], {
        cwd: projectRoot,
        encoding: 'utf8',
        input: message,
    })
}

const validMessages = [
    'feat: add a feature',
    'fix(audio): correct playback',
    'FEAT(音声)!: 再生仕様を変更\n\nBREAKING CHANGE: 音量設定をリセットします。',
    'build: update tooling',
    'feat: 学習履歴を追加\n\n学習結果を一覧で確認できるようにします。',
]

for (const message of validMessages) {
    test(`accepts ${JSON.stringify(message)}`, () => {
        const result = lint(message)
        assert.equal(result.status, 0, result.stderr || result.stdout)
    })
}

const invalidMessages = [
    'feat add a feature',
    ': missing type',
    'feat: ',
    'feat(): empty scope',
    'feat(ui) missing colon',
    "Merge branch 'feature'",
]

for (const message of invalidMessages) {
    test(`rejects ${JSON.stringify(message)}`, () => {
        const result = lint(message)
        assert.notEqual(result.status, 0, `Unexpectedly accepted: ${message}`)
    })
}

test('enforces messages through the Husky commit-msg hook', () => {
    const repository = fs.mkdtempSync(path.join(projectRoot, '.commit-message-test-'))
    const hooksDirectory = path.join(repository, 'hooks')
    const huskyDirectory = path.join(hooksDirectory, '_')

    try {
        fs.mkdirSync(huskyDirectory, { recursive: true })
        fs.copyFileSync(path.join(projectRoot, '.husky', 'commit-msg'), path.join(hooksDirectory, 'commit-msg'))
        fs.copyFileSync(path.join(projectRoot, '.husky', '_', 'husky.sh'), path.join(huskyDirectory, 'husky.sh'))

        execFileSync('git', ['init', '--quiet', repository], { cwd: projectRoot })
        execFileSync('git', ['-C', repository, 'config', 'user.name', 'Commit Message Test'], { cwd: projectRoot })
        execFileSync('git', ['-C', repository, 'config', 'user.email', 'commit-message-test@example.com'], { cwd: projectRoot })
        execFileSync('git', ['-C', repository, 'config', 'core.filemode', 'false'], { cwd: projectRoot })
        execFileSync('git', ['-C', repository, 'config', 'core.hooksPath', hooksDirectory], { cwd: projectRoot })

        const sampleFile = path.join(repository, 'sample.txt')
        fs.writeFileSync(sampleFile, 'valid commit\n')
        execFileSync('git', ['-C', repository, 'add', 'sample.txt'], { cwd: projectRoot })

        const acceptedCommit = spawnSync('git', ['-C', repository, 'commit', '-m', 'feat: add sample'], {
            cwd: projectRoot,
            encoding: 'utf8',
        })
        assert.equal(acceptedCommit.status, 0, acceptedCommit.stderr || acceptedCommit.stdout)

        fs.writeFileSync(sampleFile, 'invalid commit\n')
        execFileSync('git', ['-C', repository, 'add', 'sample.txt'], { cwd: projectRoot })
        const rejectedCommit = spawnSync('git', ['-C', repository, 'commit', '-m', 'not conventional'], {
            cwd: projectRoot,
            encoding: 'utf8',
        })
        assert.notEqual(rejectedCommit.status, 0, 'The hook unexpectedly accepted an invalid commit message')
    } finally {
        fs.rmSync(repository, { recursive: true, force: true })
    }
})