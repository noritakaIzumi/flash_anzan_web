import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const rootPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const imageName = 'flash-anzan-sound-builder'
const zero = 0
const one = 1

/**
 * @param {string[]} args
 * @returns {void}
 */
function runDocker(args) {
    const result = spawnSync('docker', args, {
        cwd: rootPath,
        stdio: 'inherit',
        windowsHide: true,
    })

    if (result.error !== undefined) {
        throw new Error(
            `Could not run Docker. Install Docker and ensure it is available in PATH. ${result.error.message}`
        )
    }
    if (result.status !== zero) {
        throw new Error(`Docker command failed with exit code ${String(result.status)}.`)
    }
}

try {
    runDocker(['build', '--file', 'tools/Dockerfile.sound', '--tag', imageName, '.'])

    const runArgs = ['run', '--rm', '--volume', `${rootPath}:/workspace`, '--workdir', '/workspace']
    if (typeof process.getuid === 'function' && typeof process.getgid === 'function') {
        runArgs.push('--user', `${process.getuid()}:${process.getgid()}`)
    }
    runArgs.push(imageName)

    runDocker(runArgs)
} catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exitCode = one
}
